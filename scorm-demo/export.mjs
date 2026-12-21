// Exports for a checked course:
//   reportCsv(report, decisions)        -> Excel-friendly CSV (UTF-8 BOM), one row per finding
//   acceptedFixes(report, decisions)    -> [{item, rise_id, target_n, field, text}] from the reviewer's accepted fixes
//   patchRuntimeJs(js, fixes)           -> runtime-data.js with the fixed texts; the __jsonp wrapper is kept byte for byte
// Decisions: { "<item n>": { kind: 'accepted' | 'dismissed', fixes?: [{field, text}] } }
import { decodeRuntimeData, extractItems, htmlText, lessonQuestions, splitInstructions } from './extract.mjs';

// ---------- CSV ----------
const cell = v => {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  return /[",;\n]/.test(s) || /^[=+\-@]/.test(s) ? '"' + (/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"' : s;
};
const DECISION = { accepted: 'Fix accepted', dismissed: 'Dismissed' };

export function reportCsv(report, decisions = {}) {
  const tl = String(report.target_language ?? 'target').toUpperCase(), sl = String(report.source_language ?? 'source').toUpperCase();
  const head = ['Item', 'Lesson', `Question ${sl}`, `Question ${tl}`, 'Severity', 'Category', 'Explanation', 'Back-translation', 'Suggested fix', 'Decision'];
  const rows = [head];
  for (const it of report.items ?? []) {
    const d = decisions[it.n];
    for (const f of it.findings ?? []) {
      const field = f.suggested_fix_field ?? f.field;
      const edited = d?.kind === 'accepted' ? d.fixes?.find(x => x.field === field)?.text : undefined;
      const fix = f.suggested_fix ? (edited ?? f.suggested_fix) : '';
      const expl = [f.explanation, f.llm_explanation].filter(Boolean).join(' ');
      rows.push([it.n, it.lesson, it.source?.full_text, it.target?.full_text, f.severity, f.category, expl, f.back_translation ?? '', fix,
        d ? DECISION[d.kind] ?? d.kind : 'Open']);
    }
  }
  for (const f of report.course_findings ?? []) {
    rows.push([f.items?.length ? 'Course: ' + f.items.join(' ') : 'Course', '', '', '', f.severity, f.category, f.explanation, '', f.suggested_fix ?? '', '']);
  }
  return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// ---------- accepted fixes ----------
export function acceptedFixes(report, decisions = {}) {
  const out = [];
  for (const it of report.items ?? []) {
    const d = decisions[it.n];
    if (d?.kind !== 'accepted') continue;
    const byField = new Map(); // one text per field; the last one wins
    for (const fx of d.fixes ?? []) {
      if (!fx?.field || typeof fx.text !== 'string' || !fx.text.trim()) continue;
      byField.set(fx.field, { item: it.n, rise_id: it.target?.rise_id ?? it.rise_id, target_n: it.target?.n, field: fx.field, text: fx.text.trim() });
    }
    out.push(...byField.values());
  }
  return out;
}

// ---------- patching the Rise data ----------
const escHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const squash = s => String(s ?? '').replace(/[\u00a0\s]+/g, ' ').trim();

// Put `newFull` (plain text of the whole HTML field) into `html`. First try to swap only the changed text in place
// (keeps formatting); otherwise rewrite the text inside the existing <div><p> wrapper.
function setHtmlText(html, oldPart, newPart, newFull) {
  const src = String(html ?? '');
  if (oldPart) {
    for (const cand of new Set([oldPart, escHtml(oldPart), escHtml(oldPart).replace(/"/g, '&quot;')])) {
      const i = src.indexOf(cand);
      if (i >= 0 && src.indexOf(cand, i + 1) < 0) {
        const out = src.slice(0, i) + escHtml(newPart) + src.slice(i + cand.length);
        if (squash(htmlText(out)) === squash(newFull)) return out;
      }
    }
  }
  const m = /^\s*(<div\b[^>]*>)?\s*(<p\b[^>]*>)?/i.exec(src);
  const div = m?.[1] ?? '', p = m?.[2] ?? '<p>';
  return div + p + escHtml(newFull) + '</p>' + (div ? '</div>' : '');
}

function rawQuestions(data) {
  return (data.course?.lessons ?? []).flatMap(l => lessonQuestions(l));
}

// Returns {applied: [...], skipped: [{...fix, reason}]}; mutates `data`.
export function applyFixes(data, fixes) {
  const qs = rawQuestions(data);
  const applied = [], skipped = [];
  for (const fx of fixes) {
    const q = qs.find(x => x.id === fx.rise_id) ?? (fx.target_n ? qs[fx.target_n - 1] : undefined);
    if (!q) { skipped.push({ ...fx, reason: 'question not found in the translated package' }); continue; }
    const text = squash(fx.text);
    const opt = /^option_([A-Z])$/.exec(fx.field);
    if (opt) {
      const a = q.answers?.[opt[1].charCodeAt(0) - 65];
      if (!a) { skipped.push({ ...fx, reason: 'option not found' }); continue; }
      const old = squash(htmlText(a.title));
      a.title = setHtmlText(a.title, old, text, text);
    } else if (fx.field === 'question' || fx.field === 'instructions') {
      const full = squash(htmlText(q.title));
      const parts = splitInstructions(full);
      const old = parts[fx.field];
      let next;
      if (!old) next = fx.field === 'question' ? text : full; // no instructions to replace: leave unchanged below
      else { const i = fx.field === 'question' ? full.lastIndexOf(old) : full.indexOf(old); next = full.slice(0, i) + text + full.slice(i + old.length); }
      if (fx.field === 'instructions' && !old) { skipped.push({ ...fx, reason: 'the translated question has no separate instructions' }); continue; }
      q.title = setHtmlText(q.title, old, text, next);
    } else if (['feedback', 'feedback_correct', 'feedback_incorrect'].includes(fx.field)) {
      const key = fx.field === 'feedback_incorrect' ? 'feedbackIncorrect' : fx.field === 'feedback_correct' ? 'feedbackCorrect'
        : htmlText(q.feedbackCorrect) ? 'feedbackCorrect' : 'feedback';
      const old = squash(htmlText(q[key]));
      q[key] = setHtmlText(q[key], old, text, text);
    } else { skipped.push({ ...fx, reason: 'unsupported field ' + fx.field }); continue; }
    applied.push(fx);
  }
  return { applied, skipped };
}

const keyOf = items => items.map(i => i.rise_id + ':' + i.options.map(o => (o.correct ? 1 : 0)).join('')).join('|');
const fieldText = (item, field) => field === 'question' ? item.question : field === 'instructions' ? item.instructions
  : field === 'feedback' ? (item.feedback_correct || item.feedback) : field === 'feedback_correct' ? item.feedback_correct
  : field === 'feedback_incorrect' ? item.feedback_incorrect : item.options.find(o => 'option_' + o.id === field)?.text;

export function patchRuntimeJs(js, fixes) {
  const m = /(__jsonp\(\s*"runtime-data\.js"\s*,\s*")([A-Za-z0-9+/=\s]+)("\s*\))/.exec(js);
  if (!m) throw new Error('runtime-data.js: __jsonp payload not found');
  const data = decodeRuntimeData(js);
  const before = extractItems(data);
  const { applied, skipped } = applyFixes(data, fixes);
  const after = extractItems(data);
  if (keyOf(before) !== keyOf(after)) throw new Error('answer keys changed while applying fixes; export aborted');
  const verified = applied.filter(fx => {
    const it = after.find(x => x.rise_id === fx.rise_id) ?? after[fx.target_n - 1];
    const ok = it && squash(fieldText(it, fx.field)) === squash(fx.text);
    if (!ok) skipped.push({ ...fx, reason: 'text did not round-trip' });
    return ok;
  });
  const b64 = Buffer.from(JSON.stringify(data), 'utf8').toString('base64');
  const start = m.index + m[1].length;
  return { js: js.slice(0, start) + b64 + js.slice(start + m[2].length), applied: verified, skipped };
}
