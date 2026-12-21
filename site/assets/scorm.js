// SCORM Studio concept: project overview with a "Quiz check" stage, and the stage report.
// Data: GET /api/scorm/report (backend), else the hand-labeled fixture. normalizeReport() adapts either shape.
'use strict';

const LANG_NAMES = { ru: 'Russian', en: 'English', de: 'German', es: 'Spanish', fr: 'French', it: 'Italian', pt: 'Portuguese', ja: 'Japanese', zh: 'Chinese',
  pl: 'Polish', uk: 'Ukrainian', ka: 'Georgian', nl: 'Dutch', tr: 'Turkish', ko: 'Korean', ar: 'Arabic', cs: 'Czech', sv: 'Swedish', fi: 'Finnish', he: 'Hebrew' };
const langName = c => LANG_NAMES[String(c ?? '').toLowerCase().split(/[-_]/)[0]] ?? (c ? String(c).toUpperCase() : '');
const SEV = ['critical', 'major', 'minor', 'nit'];

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = (d, size = 20, sw = 1.6) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 3v4M17 5h4"/>',
  folder: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
  lib: '<path d="M5 4v16M9 4v16M13 5l4 15"/><path d="M19 4v16" opacity="0"/>',
  send: '<path d="M4 12L20 4l-6 16-3-7z"/><path d="M11 13l9-9"/>',
  puzzle: '<path d="M10 4a2 2 0 114 0v1h4v4h-1a2 2 0 100 4h1v4h-4v-1a2 2 0 10-4 0v1H6v-4h1a2 2 0 100-4H6V5h4z"/>',
  tools: '<path d="M14.7 6.3a4 4 0 00-5.4 5.2L4 16.8V20h3.2l5.3-5.3a4 4 0 005.2-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  chat: '<path d="M4 12a8 8 0 118 8H4l2-2.5A8 8 0 014 12z"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  tasks: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  file: '<path d="M7 3h7l5 5v11a2 2 0 01-2 2H7a2 2 0 01-2-2V5a2 2 0 012-2z"/><path d="M9 13h6M9 17h6"/>',
  pie: '<path d="M12 3a9 9 0 109 9h-9z"/><path d="M15 3.5A9 9 0 0120.5 9H15z"/>',
  qa: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c.5-3.5 3-5.5 6-5.5s5.5 2 6 5.5"/><path d="M16 4.5a3.5 3.5 0 010 7M18 14.8c1.7.8 2.8 2.6 3 5.2"/>',
  aa: '<path d="M3 18l4.5-12L12 18M4.7 14h5.6"/><path d="M14 13.5a3 3 0 016 0V18M20 15.5c-3 0-6 0-6 1.3S15.5 18 17 18s3-1 3-2.5"/>',
  translate: '<path d="M4 6h9M8.5 4v2c0 4-2 7-4.5 8.5M6 9.5c1 2 3 3.8 5.5 4.5"/><path d="M13 20l3.5-8 3.5 8M14.2 17.3h4.6"/>',
  collapse: '<path d="M11 7l-5 5 5 5M18 7l-5 5 5 5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  invite: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c.5-3.5 3-5.5 6-5.5s5.5 2 6 5.5M18 8v6M15 11h6"/>',
  dots: '<circle cx="12" cy="5" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="19" r="1" fill="currentColor"/>',
  arrowL: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  chev: '<path d="M6 9l6 6 6-6"/>',
  bell: '<path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 004 0"/>',
  aichat: '<path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z"/><path d="M5 15l.8 2.2L8 18l-2.2.8L5 21l-.8-2.2L2 18l2.2-.8z"/>',
  export: '<path d="M12 4v11M7 9l5-5 5 5M5 20h14"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  upload: '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>',
  zip: '<path d="M7 3h7l5 5v11a2 2 0 01-2 2H7a2 2 0 01-2-2V5a2 2 0 012-2z"/><path d="M11 5h2M11 8h2M11 11h2M10.5 14h3v3h-3z"/>',
  sheet: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M4 15h16M10 4v16"/>',
};
// Neutral placeholder mark (no Smartcat logo, by design of the concept).
const MARK = `<svg width="26" height="26" viewBox="0 0 26 26" aria-label="Placeholder mark"><rect x="1" y="1" width="24" height="24" rx="7" fill="none" stroke="#141414" stroke-width="2"/><circle cx="13" cy="13" r="4.5" fill="#141414"/></svg>`;
const COWORKER = `<span class="ava cw" title="Quiz Check Coworker">${ico('<path d="M9 9.5a3 3 0 115 2.2c-1 .7-2 1.3-2 2.8M12 17.5h.01"/>', 14, 2.2)}</span>`;

// ---------- data ----------
// Internal model (one card per flagged question):
//  { key, item, lesson, questionInLesson, severity, findings:[{severity,category,explanation,source,field}],
//    en:{question, options:[{id,text,correct}]}, ru:{question, questionBT, options:[{id,text,correct,bt}]},
//    backTranslation (free text, fixture only), fixes:[{field,text}], segmentScore, whyMissed }
// Optional Smartcat TQS scores, only when the report carries them (items[].tqs | segment_scores | findings[].tqs). Never invented.
function tqsOf(it) {
  const out = [], seen = new Set();
  const val = v => (v && typeof v === 'object') ? pick(v, 'score', 'value', 'tqs') : v;
  const add = (label, v) => { const n = val(v); if (n === undefined || n === null || n === '' || typeof n === 'object' || seen.has(label)) return; seen.add(label); out.push({ label, value: n }); };
  const t = pick(it, 'tqs', 'segment_scores', 'segmentScores', 'segment_score', 'segmentScore');
  if (Array.isArray(t)) t.forEach(x => add(fieldLabel(pick(x, 'field', 'segment')) || 'Segment', x));
  else if (t && typeof t === 'object' && val(t) === undefined) Object.entries(t).forEach(([k, v]) => add(fieldLabel(k), v));
  else if (t !== undefined) add('', t);
  for (const f of it.findings ?? []) add(fieldLabel(f.field), pick(f, 'tqs', 'segment_score', 'segmentScore'));
  return out;
}
const pick = (o, ...keys) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };
const SEV_RANK = { critical: 3, major: 2, minor: 1, nit: 0, clean: -1 };
function normSeverity(s) {
  const v = String(s ?? '').toLowerCase();
  if (['critical', 'blocker', 'high', 'severe', 'serious'].includes(v)) return 'critical';
  if (['major', 'medium', 'moderate', 'warning'].includes(v)) return 'major';
  if (v === 'nit') return 'nit';
  return 'minor';
}
const CATEGORY_LABELS = {
  key_invalid: 'Answer key broken', giveaway: 'Answer giveaway', negation_change: 'Negation changed', number_change: 'Number changed',
  duplicate_options: 'Duplicate options', instruction_mismatch: 'Instruction vs. question type', feedback_contradicts_key: 'Feedback contradicts key',
  distractor_meaning_changed: 'Distractor changed', term_inconsistency: 'Inconsistent term', term_mistranslation: 'Term mistranslated',
  translator_alternative: 'Translator note left in', source_error: 'Error in the original', other: 'Other',
  second_correct: 'Second correct answer', meaning_changed: 'Meaning changed', inconsistent_translation: 'Inconsistent translation',
  unnatural: 'Unnatural wording', unchecked: 'Not checked',
};
const catLabel = c => CATEGORY_LABELS[c] ?? String(c ?? 'Other').replace(/_/g, ' ').replace(/^./, m => m.toUpperCase());
function fieldLabel(f) {
  if (!f) return '';
  const m = /^option_([A-Z])$/.exec(f); if (m) return `Option ${m[1]}`;
  return { question: 'Question', instructions: 'Instructions', feedback: 'Feedback', feedback_correct: 'Feedback (correct)', feedback_incorrect: 'Feedback (incorrect)', stem: 'Question' }[f] ?? f.replace(/_/g, ' ');
}
const sourceLabel = s => ({ rule: 'Rule', llm: 'AI', 'rule+llm': 'Rule + AI' }[s] ?? s ?? '');
function normSide(s, bt) {
  if (!s) return { question: '', options: [] };
  const opts = pick(s, 'options', 'answers') ?? [];
  return {
    question: pick(s, 'full_text', 'question', 'stem', 'text') ?? '',
    raw: { question: s.question ?? '', instructions: s.instructions ?? '' },
    feedback: [['Feedback', s.feedback], ['Correct', s.feedback_correct], ['Incorrect', s.feedback_incorrect]].filter(([, t]) => t && String(t).trim()),
    questionBT: bt ? [bt.instructions, bt.question].filter(Boolean).join(' ') : '',
    options: opts.map((o, i) => {
      const id = o.id ?? String.fromCharCode(65 + i);
      return typeof o === 'string' ? { id, text: o, correct: false } : { id, text: pick(o, 'text', 'title') ?? '', correct: Boolean(o.correct), bt: bt?.options?.[id] };
    }),
  };
}
const LESSON_SIZES = [['IS-0293 Knowledge Review', 18], ['IS-0317A Knowledge Review', 10], ['IS-0130A Final Quiz', 10]];
function lessonPosition(item) { // fallback when only the course-wide item number is known
  let start = 0;
  for (const [name, n] of LESSON_SIZES) { if (item <= start + n) return [name, item - start]; start += n; }
  return ['', item];
}
function normFinding(f) {
  return { severity: normSeverity(pick(f, 'severity', 'level')), category: pick(f, 'category', 'type', 'issue_type') ?? 'other',
    explanation: pick(f, 'explanation', 'reason', 'issue', 'message') ?? '', explanationRu: pick(f, 'explanation_ru'), source: pick(f, 'source'), field: pick(f, 'field'),
    items: f.items };
}
function fixesOf(findings) {
  const by = new Map();
  for (const f of [...findings].sort((a, b) => SEV_RANK[normSeverity(b.severity)] - SEV_RANK[normSeverity(a.severity)])) {
    const text = pick(f, 'suggested_fix', 'suggestedFix', 'fix');
    if (!text) continue;
    const field = pick(f, 'suggested_fix_field', 'field') ?? '';
    if (!by.has(field)) by.set(field, { field, text });
  }
  return [...by.values()];
}
// Live backend shape (scorm-demo/out/report.json): items[] with source/target/back_translation/findings[].
function fromLive(raw) {
  const lang = String(raw.target_language ?? 'ru').toLowerCase();
  const sum = raw.summary?.[lang] ?? {};
  const seen = {};
  const position = it => { const l = it.lesson ?? ''; seen[l] = (seen[l] ?? 0) + 1; return seen[l]; };
  const cards = [], clean = [];
  for (const it of raw.items ?? []) {
    const q = position(it);
    if (!it.flagged || !(it.findings ?? []).length) { clean.push({ key: 'c' + it.n, item: it.n, lesson: it.lesson ?? lessonPosition(it.n)[0], questionInLesson: q, severity: 'clean', findings: [], en: normSide(it.source), ru: normSide(it.target), fixes: [], scores: [] }); continue; }
    const findings = it.findings.map(normFinding);
    cards.push({
      key: String(it.n), item: it.n, lesson: it.lesson ?? lessonPosition(it.n)[0], questionInLesson: q,
      severity: normSeverity(it.max_severity ?? findings.reduce((m, f) => SEV_RANK[f.severity] > SEV_RANK[m] ? f.severity : m, 'minor')),
      findings, en: normSide(it.source), ru: normSide(it.target, it.back_translation), backTranslation: '',
      fixes: fixesOf(it.findings), scores: tqsOf(it), whyMissed: pick(it, 'why_missed', 'whyMissed'),
    });
  }
  const course = (raw.course_findings ?? []).map(normFinding).map((f, i) => ({ ...f, fix: raw.course_findings[i].suggested_fix }));
  const unchecked = (raw.items ?? []).filter(it => String(it.llm_status ?? '').startsWith('unchecked')).map(it => it.n);
  if (unchecked.length) course.unshift({ severity: 'major', category: 'unchecked', explanation: `The AI check did not finish for ${unchecked.length} question(s): ${unchecked.map(n => '#' + n).join(', ')}. They are not confirmed clean; run the check again or review them by hand.` });
  return { title: raw.course_title ?? raw.course?.title, languages: [langObj(lang, Number(sum.total_items) || (raw.items ?? []).length || null, cards, course, clean)] };
}
// Fixture / simple shape: {course:{title}, languages:[{lang,total,findings:[{item,lesson,category,severity,explanation,backTranslation,suggestedFix,en,ru}]}]}
function fromSimple(raw) {
  return { title: raw.course?.title ?? raw.course_title, languages: (raw.languages ?? []).map(l => {
    const code = String(l.lang ?? 'ru').toLowerCase();
    const cards = (l.findings ?? []).map((f, i) => {
      const item = Number(pick(f, 'item', 'n')) || i + 1; const [ln, lq] = lessonPosition(item);
      return { key: `${code}-${item}-${i}`, item, lesson: f.lesson ?? ln, questionInLesson: Number(f.questionInLesson) || lq,
        severity: normSeverity(f.severity), findings: [normFinding(f)], en: normSide(f.en), ru: normSide(f.ru),
        backTranslation: pick(f, 'backTranslation', 'back_translation') ?? '', fixes: f.suggestedFix ? [{ field: f.fixField ?? '', text: f.suggestedFix }] : [],
        scores: tqsOf(f), whyMissed: f.whyMissed };
    });
    return langObj(code, Number(l.total) || null, cards, []);
  }) };
}
function langObj(code, total, cards, course, cleanCards = []) {
  const by = {}; for (const s of SEV) by[s] = cards.filter(c => c.severity === s).length; // counted from the cards shown
  return { lang: code, name: LANG_NAMES[code] ?? code.toUpperCase(), total, flagged: cards.length, bySeverity: by, cards, course, cleanCards };
}
function normalizeReport(raw, source) {
  const r = Array.isArray(raw?.items) ? fromLive(raw) : fromSimple(raw);
  return { ...r, title: r.title ?? 'Course', source, id: raw.report_id ?? null, files: raw.files ?? null, sourceLang: String(raw.source_language ?? 'en').toLowerCase(),
    generatedAt: raw.generated_at, model: raw.model, timing: raw.timing_ms?.total };
}
// ---------- server API ----------
const LS_CURRENT = 'scormStudio.report', lsDecisions = id => 'scormStudio.decisions.' + id;
async function api(path, opts = {}) {
  const r = await fetch(path, { cache: 'no-store', ...opts });
  const isJson = (r.headers.get('content-type') || '').includes('json');
  if (!r.ok) {
    const j = isJson ? await r.json().catch(() => ({})) : {};
    const err = new Error(j.message || j.error || `Request failed (${r.status})`); err.status = r.status; err.code = j.error; throw err;
  }
  return isJson ? r.json() : r;
}
async function fetchReport(id) {
  return normalizeReport(await api('/api/scorm/report?id=' + encodeURIComponent(id)), 'live');
}
async function loadReport() {
  const want = new URLSearchParams(location.search).get('r') || localStorage.getItem(LS_CURRENT) || 'sample';
  if (want === 'new') return { title: 'New SCORM project', empty: true, id: null, files: null, sourceLang: 'en', source: 'empty', languages: [langObj('ru', null, [], [])] };
  try { return await fetchReport(want); } catch (e) {
    if (want !== 'sample' && e.status) { try { return await fetchReport('sample'); } catch { /* below */ } }
    if (e.status === 404) { // no saved sample report yet: build one with rules only (free, ~1 s)
      try { return normalizeReport(await api('/api/scorm/check', { method: 'POST', body: JSON.stringify({ llm: false }) }), 'live'); } catch { /* fixture */ }
    }
  }
  const r = await fetch('/fixtures/report.sample.json', { cache: 'no-store' });
  return normalizeReport(await r.json(), 'fixture');
}
// Decisions: server JSON per report (source of truth) + localStorage copy.
async function loadDecisions(id) {
  if (!id) return {};
  try { const j = await api('/api/scorm/decisions?id=' + encodeURIComponent(id)); return j.decisions ?? {}; }
  catch { try { return JSON.parse(localStorage.getItem(lsDecisions(id)) || '{}'); } catch { return {}; } }
}
let saving = Promise.resolve();
function saveDecisions() {
  const id = state.report?.id; if (!id) return saving;
  const body = JSON.stringify({ decisions: state.decisions });
  try { localStorage.setItem(lsDecisions(id), JSON.stringify(state.decisions)); } catch { /* storage full or blocked */ }
  saving = saving.then(() => api('/api/scorm/decisions?id=' + encodeURIComponent(id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }))
    .catch(() => toast('Could not save your decision on the server. It is kept in this browser.'));
  return saving;
}
async function openReport(r, hash = '#/report') {
  state.report = r; state.lang = 0; state.sev = 'all'; state.cat = 'all'; state.q = ''; state.edits = {}; state.exportOpen = false;
  state.decisions = await loadDecisions(r.id);
  if (r.id) {
    localStorage.setItem(LS_CURRENT, r.id);
    const u = new URL(location.href); if (r.id === 'sample') u.searchParams.delete('r'); else u.searchParams.set('r', r.id); u.hash = hash;
    history.replaceState(null, '', u);
  }
  window.scrollTo(0, 0); render();
}

// ---------- state ----------
const state = { revLang: 'en', view: 'flagged', edits: {}, report: null, lang: 0, sev: 'all', cat: 'all', q: '', decisions: {}, langOpen: false, exportOpen: false, imp: null };
const curLang = () => state.report.languages[state.lang];

// ---------- shared chrome ----------
function rail(active) {
  const items = [['spark'], ['folder', 'projects'], ['lib'], ['send'], ['puzzle', 'apps'], ['tools']];
  return `<nav class="rail" aria-label="Main">
    <div class="mark">${MARK}</div>
    ${items.map(([i, id]) => `<a class="${id === active ? 'on' : ''}" href="#/" aria-label="${i}">${ico(I[i])}</a>`).join('')}
    <a href="#/" aria-label="chat" style="margin-top:14px">${ico(I.chat)}</a>
    <div class="gap"></div>
    <a class="bell" href="#/" aria-label="tasks">${ico(I.tasks)}<i>5</i></a>
    <div class="me">${ico('<path d="M5 20V6l7-3 7 3v14M9 20v-5h6v5"/>', 16)}</div>
  </nav>`;
}
function switcher() {
  return `<div class="concept-switch">
    <nav><a href="/">Documents</a><a class="on" href="/scorm">SCORM Studio</a></nav></div>`;
}

// ---------- screen A: project overview ----------
function overview() {
  const L = curLang(), sev = L.bySeverity, E = !!state.report.empty;
  const badge = `${L.flagged} flagged${sev.critical ? ` · ${sev.critical} critical` : ''}`; // counts flagged questions, not findings
  const done = `<span style="color:var(--green)">${ico('<circle cx="12" cy="12" r="9" fill="currentColor" stroke="none"/><path d="M8 12.2l2.7 2.6L16 9.5" stroke="#fff" stroke-width="2.2"/>', 18)}</span>`;
  const todo = `<span style="color:#9a9a9a">${ico('<circle cx="12" cy="12" r="8" stroke-dasharray="2.6 2.6"/>', 18, 1.6)}</span>`;
  const prog = p => `<div class="prog"><div class="bar"><b style="width:${p}%"></b></div><span class="pct ${p === 100 ? 'done' : ''}">${p}%</span></div>`;
  const act = (on, label) => `<td class="act"><button class="sq ${on ? '' : 'off'}" aria-label="${label}" ${on ? 'data-go="report"' : ''}>${ico(I.edit, 16)}</button><button class="kebab" aria-label="More">${ico(I.dots, 18)}</button></td>`;
  const totalLine = L.total ? `${L.total} questions checked · ${L.flagged} need attention` : `${L.flagged} questions need attention`;
  return `<div class="app">${rail('projects')}
  <nav class="side mini" aria-label="Project">
    <span class="exp" title="Expand">${ico('<path d="M6 7l5 5-5 5M13 7l5 5-5 5"/>', 18)}</span>
    ${[['grid', 'Overview', 1], ['tasks', 'Tasks'], ['settings', 'Settings'], ['file', 'Files'], ['pie', 'Statistics'], ['qa', 'QA Report'], ['team', 'Team'], ['aa', 'Linguistic assets'], ['translate', 'Translation rules']]
      .map(([i, t, on]) => `<a class="${on ? 'on' : ''}" href="#/" title="${t}" aria-label="${t}">${ico(I[i])}</a>`).join('')}
  </nav>
  <main class="main">
    <div class="phead">
      <div class="ring"><svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="none" stroke="#ececec" stroke-width="3"/><circle cx="24" cy="24" r="22" fill="none" stroke="#1aa37a" stroke-width="3" stroke-dasharray="${0.6 * 138.2} 138.2" transform="rotate(-90 24 24)" stroke-linecap="round"/></svg>60%</div>
      <h1>${esc(state.report.title)}</h1>
      <div class="btns">
        ${E ? '' : `<a class="btn dark" href="#/report">${ico(I.edit, 16)}Open in Editor</a>`}
        <button class="btn${E ? ' dark' : ''}" data-import>${ico(I.upload, 16)}Import SCORM</button>
        ${E ? '' : exportControl('btn')}
        <button class="btn dark">${ico(I.invite, 16)}Invite in Tasks</button>
        <button class="kebab" aria-label="More">${ico(I.dots, 18)}</button>
      </div>
    </div>
    ${E ? '' : `    <div class="banner">
      <b>Quiz check flagged ${L.flagged} question${L.flagged === 1 ? '' : 's'} in ${esc(L.name)}${sev.critical ? ` · ${sev.critical} critical` : ''}</b>
      <p>${esc(totalLine)}. Review the flagged questions before the course goes to Translation review.</p>
      <div class="btns"><a class="btn dark" href="#/report">Review issues</a><button class="btn" data-import>${ico(I.upload, 16)}Check another course</button></div>
    </div>`}
    <div class="tabs"><span>Languages <i>${state.report.languages.length}</i></span><span class="on">Workflow stages <i>5</i></span></div>
    <table class="stages">
      <thead><tr><th style="width:30%">Workflow stage</th><th>Progress</th><th>Deadline ${ico(I.info, 13)}</th><th>Suppliers</th><th class="act"></th></tr></thead>
      <tbody>
        <tr><td><div class="name">${done}Course source review</div></td><td>${prog(100)}</td><td class="muted">Not set</td><td class="muted">Not invited</td>${act(false, 'Open')}</tr>
        <tr><td><div class="name">${done}AI translation</div></td><td>${prog(100)}</td><td></td><td><div class="sup"><span class="ava ai">${ico(I.spark, 13, 2)}</span>Smartcat AI</div></td>${act(false, 'Open')}</tr>
        <tr class="qc" ${E ? '' : 'data-go="report" title="Open the Quiz check report"'}>
          <td><div class="name">${E ? todo : done}Quiz check <span class="newtag">New</span></div></td>
          <td><div class="prog">${prog(E ? 0 : 100)}${E ? '' : `<span class="issues">${esc(badge)}</span>`}</div></td>
          <td></td>
          <td><div class="sup">${COWORKER}<div>Quiz Check Coworker<small>${state.report.model || E ? 'AI coworker' : 'Rule checks'}</small></div></div></td>
          ${act(!E, 'Open Quiz check report')}
        </tr>
        <tr><td><div class="name">${todo}Layout QA <span class="opt">Optional</span></div></td><td>${prog(0)}</td><td class="muted">Not set</td><td class="muted">Not invited</td>${act(false, 'Open')}</tr>
        <tr><td><div class="name">${todo}Translation review</div></td><td>${prog(0)}</td><td class="muted">Not set</td><td class="muted">Not invited</td>${act(false, 'Open')}</tr>
      </tbody>
    </table>
  </main>
  <aside class="aside">
    <section>
      <h3>Quiz check</h3>
      <div class="qcbox"><div class="head">${COWORKER}Quiz Check Coworker</div>
        Reads each question together with its options and the answer key, in the original and the translation. Runs automatically after AI translation.
      </div>
    </section>
    <section><h3>Details</h3>
      <dl class="dl">
        <dt>Source files</dt><dd>${state.report.files ? `${esc(state.report.files.source)}<br>${esc(state.report.files.target)}` : E ? '—' : '<u>2 files</u>'}${E ? '' : ' · SCORM (Articulate Rise)'}</dd>
        <dt>Source language</dt><dd>${esc(langName(state.report.sourceLang))}</dd>
        <dt>Target languages</dt><dd>${state.report.languages.map(l => esc(l.name)).join(', ')}</dd>
        <dt>Quiz questions</dt><dd>${L.total ?? '—'}</dd>
        ${state.report.generatedAt ? `<dt>Checked</dt><dd>${esc(new Date(state.report.generatedAt).toLocaleString())} · ${state.report.model ? 'rules + AI' : 'rules only'}</dd>` : ''}
      </dl>
    </section>
  </aside>
  ${switcher()}</div>`;
}

// ---------- screen B: stage report (SCORM Studio editor style) ----------
const WHY_DEFAULT = 'Checks run per segment. The question, each option and the answer key are separate segments; this issue only shows when they are read together.';
const WHY_BY_CAT = {
  number_change: 'A per-segment number check may flag the changed number, but it does not know this option is the answer key, so it cannot tell that the question now has no correct answer.',
  source_error: 'The translation matches the original, so translation checks pass. The error is in the source course itself.',
};
const whyFor = c => c.whyMissed ?? c.findings.map(f => WHY_BY_CAT[f.category]).find(Boolean) ?? WHY_DEFAULT;
function applyFixes(side, fixes) {
  if (!fixes?.length) return side;
  const out = { ...side, options: side.options.map(o => ({ ...o })), feedback: (side.feedback ?? []).map(x => [...x]), fixed: true };
  for (const fx of fixes) {
    const f = fx.field ?? '', t = fx.text ?? '';
    if (!t) continue;
    const m = f.match(/^option_([A-Z])$/);
    if (m) { const o = out.options.find(o => o.id === m[1]); if (o) { o.text = t; o.changed = true; o.bt = ''; } continue; }
    const fbKey = { feedback: 'Feedback', feedback_correct: 'Correct', feedback_incorrect: 'Incorrect' }[f];
    if (fbKey) { const row = out.feedback.find(r => r[0] === fbKey); if (row) { row[1] = t; row[2] = true; } else out.feedback.push([fbKey, t, true]); continue; }
    if (f === 'question' || f === 'instructions') {
      const old = side.raw?.[f];
      out.question = old && out.question.includes(old) ? out.question.replace(old, t) : (f === 'question' ? t : out.question);
      out.qChanged = true; out.questionBT = '';
    }
  }
  return out;
}
const fbList = side => side.feedback?.length ? `<div class="fbk"><div class="fbh">Feedback</div>${side.feedback.map(([k, t, ch]) => `<p class="${ch ? 'chg' : ''}"><span class="fbl">${esc(k)}</span>${esc(t)}</p>`).join('')}</div>` : '';
function optList(side, showBT) {
  return `<ul class="opts">${side.options.map(o => `<li class="${o.correct ? 'correct' : ''}${o.changed ? ' chg' : ''}"><span class="k">${o.correct ? ico(I.check, 12, 3) : ''}</span><span class="ot"><span class="oid">${esc(o.id)}</span> ${esc(o.text)}${showBT && o.bt ? `<span class="obt">${esc(o.bt)}</span>` : ''}</span>${o.changed ? '<span class="fixedtag">Fixed</span>' : ''}${o.correct ? '<span class="key">Key</span>' : ''}</li>`).join('')}</ul>`;
}
function issueList(c) {
  return `<ul class="issues-list">${c.findings.map(f => `<li><span class="sevdot ${f.severity}" title="${f.severity}"></span><div>
    <div class="ihead"><b>${esc(catLabel(f.category))}</b>${f.field ? `<span class="muted">· ${esc(fieldLabel(f.field))}</span>` : ''}${f.source ? `<span class="src">${esc(sourceLabel(f.source))}</span>` : ''}</div>
    <p>${esc(state.revLang === 'ru' && f.explanationRu ? f.explanationRu : f.explanation)}</p></div></li>`).join('')}</ul>`;
}
function card(c, idx) {
  if (c.severity === 'clean') return `<div class="row"><div class="num">${idx + 1}</div><article class="card" data-key="${esc(c.key)}">
    <div class="chead"><span class="where">${esc(c.lesson)} · Question ${esc(c.questionInLesson)}</span><span class="chip ok">No issues found</span></div>
    <div class="pair"><div><div class="lang"><span>${esc(langName(state.report.sourceLang) || 'Source')} · original</span></div><p class="q">${esc(c.en.question)}</p>${optList(c.en, false)}${fbList(c.en)}</div>
      <div><div class="lang"><span>${esc(curLang().name)} · translation</span></div><p class="q">${esc(c.ru.question)}</p>${optList(c.ru, true)}${fbList(c.ru)}</div></div></article></div>`;
  const d = state.decisions[c.key];
  const L = curLang();
  const status = d ? (d.kind === 'accepted' ? '<span class="chip ok">Fix accepted</span>' : '<span class="chip gray">Dismissed</span>') : '';
  const cats = [...new Set(c.findings.map(f => f.category))];
  const SRC = langName(state.report.sourceLang) || 'Source';
  const sourceErr = cats.includes('source_error');
  const fixes = d?.fixes ?? c.fixes.map((fx, i) => ({ ...fx, text: state.edits[c.key]?.[i] ?? fx.text }));
  const ru = d?.kind === 'accepted' ? applyFixes(c.ru, d.fixes) : c.ru;
  return `<div class="row"><div class="num">${idx + 1}</div><article class="card ${d ? 'resolved' : ''}" data-key="${esc(c.key)}">
    <div class="chead"><span class="where">${esc(c.lesson)} · Question ${esc(c.questionInLesson)}</span>
      <span class="chip ${c.severity}">${c.severity}</span>${cats.map(k => `<span class="chip cat ${k === 'source_error' ? 'src-err' : ''}">${esc(catLabel(k))}</span>`).join('')}<span class="sp"></span>${status}</div>
    <div class="pair">
      <div><div class="lang"><span>${esc(SRC)} · original</span>${sourceErr ? '<span class="warnlbl">issue is in the original</span>' : ''}</div><p class="q">${esc(c.en.question)}</p>${optList(c.en, false)}${fbList(c.en)}</div>
      <div><div class="lang"><span>${esc(L.name)} · translation</span><span>back-translation in grey</span></div><p class="q${ru.qChanged ? ' chg' : ''}">${esc(ru.question)}${ru.questionBT ? `<span class="obt">${esc(ru.questionBT)}</span>` : ''}</p>${optList(ru, true)}${fbList(ru)}</div>
    </div>
    <div class="cbody one">
      <div>
        <p class="label">What's wrong</p>${issueList(c)}
        ${c.backTranslation ? `<p class="label">Back-translation of the ${esc(L.name)} text</p><p class="bt">${esc(c.backTranslation)}</p>` : ''}
        ${fixes.length ? fixes.map((fx, i) => `<p class="label">Suggested ${esc(L.name)} fix${fx.field ? ` · ${esc(fieldLabel(fx.field))}` : ''}</p>
          <textarea class="fix" data-fix="${i}" rows="2" ${d ? 'disabled' : ''}>${esc(fx.text)}</textarea>`).join('')
          : `<p class="label">Suggested fix</p><p class="nofix">${sourceErr ? `The problem is in the ${esc(SRC)} original. Report it to the course author; the translation cannot fix it.` : 'No automatic fix. Edit the segment in the CAT editor.'}</p>`}
        <div class="cact">${d
          ? `<button class="pill sm" data-undo="${esc(c.key)}">${ico(I.undo, 15)}Undo</button>`
          : `${fixes.length ? `<button class="pill sm dark" data-accept="${esc(c.key)}">${ico(I.check, 15, 2)}Accept fix</button>` : ''}<button class="pill sm" data-dismiss="${esc(c.key)}">Dismiss</button>`}</div>
      </div>
    </div></article></div>`;
}
function courseBlock(list) {
  if (!list.length) return '';
  return `<div class="row"><div class="num"></div><section class="card course"><div class="chead"><span class="where">Course-wide issues</span><span class="muted">affect several questions · fix once in the glossary / TM</span></div>
    <ul class="issues-list cw">${list.map(f => `<li><span class="sevdot ${f.severity}" title="${f.severity}"></span><div>
      <div class="ihead"><b>${esc(catLabel(f.category))}</b>${f.items?.length ? `<span class="muted">· items ${f.items.join(', ')}</span>` : ''}</div>
      <p>${esc(f.explanation)}</p>${f.fix ? `<p class="cwfix"><span class="muted">Fix:</span> ${esc(f.fix)}</p>` : ''}</div></li>`).join('')}</ul></section></div>`;
}
function filtered() {
  const q = state.q.trim().toLowerCase();
  const L0 = curLang();
  return (state.view === 'all' ? [...L0.cards, ...(L0.cleanCards ?? [])] : L0.cards).filter(c => (state.sev === 'all' || c.severity === state.sev) && (state.cat === 'all' || c.findings.some(f => f.category === state.cat))
    && (!q || [c.en.question, c.ru.question, c.lesson, ...c.findings.map(f => f.explanation + ' ' + catLabel(f.category))].join(' ').toLowerCase().includes(q)))
    .sort((x, y) => SEV_RANK[y.severity] - SEV_RANK[x.severity] || x.item - y.item); // most severe first
}
function report() {
  const L = curLang(), by = L.bySeverity;
  const cats = [...new Set(L.cards.flatMap(c => c.findings.map(f => f.category)))].sort((a, b) => catLabel(a).localeCompare(catLabel(b)));
  const resolved = L.cards.filter(c => state.decisions[c.key]).length;
  const items = filtered();
  const dot = { critical: 'var(--crit)', major: 'var(--major)', minor: 'var(--minor)', nit: 'var(--nit)' };
  return `<div class="app">${rail('apps')}
  <div class="ed">
    <header class="etop">
      <a class="back" href="#/">${ico(I.arrowL, 16)}Back to project</a>
      <span class="etitle" title="${esc(state.report.title)}">${esc(state.report.title)}</span>
      <div class="dd"><button data-lang-toggle aria-haspopup="listbox">${esc(L.name)} ${ico(I.chev, 16)}</button>
        ${state.langOpen ? `<ul role="listbox">${state.report.languages.map((l, i) => `<li data-lang="${i}"><span>${esc(l.name)}</span><span class="muted">${l.flagged} flagged</span></li>`).join('')}</ul>` : ''}</div>
      <span class="sp"></span>
      <span class="stage">Quiz check · ${resolved} of ${L.flagged} resolved</span>
      <button class="pill dark">Complete stage</button>
      <button class="icon-btn" aria-label="Notifications">${ico(I.bell)}</button>
      <button class="pill">${ico(I.aichat, 16)}AI chat</button>
      <button class="pill" data-import>${ico(I.upload, 16)}Import</button>
      ${exportControl('pill')}
    </header>
    <div class="etool">
      <span class="ic on" title="Flagged questions">${ico(I.list)}</span><span class="ic">${ico(I.translate)}</span><span class="ic">${ico(I.chat)}</span>
      <span class="sp"></span>
      <span class="seg revlang" role="group" aria-label="Reviewer language" title="Reviewer language"><button class="${state.revLang === 'en' ? 'on' : ''}" data-revlang="en">EN</button><button class="${state.revLang === 'ru' ? 'on' : ''}" data-revlang="ru">RU</button></span>
      <span class="status">${COWORKER}Checked by Quiz Check Coworker${L.total ? ` · ${L.total} questions` : ''} · only flagged questions are shown</span>
    </div>
    <div class="efilter">
      <div class="seg" role="tablist" aria-label="Severity">
        <button class="${state.sev === 'all' ? 'on' : ''}" data-sev="all">All ${L.flagged}</button>
        ${SEV.map(s => `<button class="${state.sev === s ? 'on' : ''}" data-sev="${s}"><span class="dot" style="background:${dot[s]}"></span>${s[0].toUpperCase() + s.slice(1)} ${by[s]}</button>`).join('')}
      </div>
      <label class="selectbox">${ico(I.filter, 16)}<select data-cat aria-label="Category"><option value="all">All categories</option>${cats.map(c => `<option ${state.cat === c ? 'selected' : ''} value="${esc(c)}">${esc(catLabel(c))}</option>`).join('')}</select>${ico(I.chev, 16)}</label>
      <span class="sp"></span>
      <span class="counts"><span role="button" tabindex="0" data-view="all" class="${state.view === 'all' ? 'on' : ''}" style="cursor:pointer">Questions checked <b>${L.total ?? '—'}</b></span><span role="button" tabindex="0" data-view="flagged" class="${state.view === 'flagged' ? 'on' : ''}" style="cursor:pointer">Flagged <b>${L.flagged}</b></span></span>
      <label class="search">${ico(I.search, 18)}<input data-q placeholder="Search questions" value="${esc(state.q)}"></label>
    </div>
    <div class="list">${state.sev === 'all' && state.cat === 'all' && !state.q ? courseBlock(L.course) : ''}${items.length ? items.map(card).join('') : '<div class="empty">No flagged questions match these filters.</div>'}</div>
  </div>
  ${switcher()}</div>`;
}

// ---------- export menu ----------
function acceptedCount() { return Object.values(state.decisions).filter(d => d.kind === 'accepted' && d.fixes?.length).length; }
function exportControl(cls) {
  const live = Boolean(state.report?.id), n = acceptedCount(), L = curLang();
  const menu = state.exportOpen === cls ? `<ul class="menu" role="menu">
    <li role="menuitem" class="${live ? '' : 'off'}" data-export="csv">${ico(I.sheet, 18)}<div><b>Report (CSV for Excel)</b><small>Every finding with explanation, back-translation, suggested fix and your decision</small></div></li>
    <li role="menuitem" class="${live && n ? '' : 'off'}" data-export="zip">${ico(I.zip, 18)}<div><b>Fixed ${esc(L.name)} SCORM package (.zip)</b><small>${!live ? 'Available after a check' : n ? `${n} accepted fix${n === 1 ? '' : 'es'} applied to the translated package; answer keys unchanged` : 'Accept at least one suggested fix first'}</small></div></li>
  </ul>` : '';
  return `<div class="dd exp"><button class="${cls}" data-export-toggle="${cls}" aria-haspopup="menu">${ico(I.download, 16)}Export</button>${menu}</div>`;
}
async function download(path, fallbackName) {
  await saveDecisions();
  const r = await fetch(path, { cache: 'no-store' });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.message || `Export failed (${r.status})`); }
  const name = /filename\*=UTF-8''([^;]+)/.exec(r.headers.get('content-disposition') || '')?.[1];
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name ? decodeURIComponent(name) : (/filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] ?? fallbackName);
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return r;
}
async function doExport(kind) {
  const id = encodeURIComponent(state.report.id);
  state.exportOpen = false; render();
  try {
    if (kind === 'csv') { await download(`/api/scorm/export.csv?id=${id}`, 'quiz-check.csv'); toast('Report downloaded (CSV).'); }
    else {
      toast('Building the fixed package…', 0);
      const r = await download(`/api/scorm/export.zip?id=${id}`, 'course-fixed.zip');
      const ok = r.headers.get('x-fixes-applied'), skipped = Number(r.headers.get('x-fixes-skipped') || 0);
      toast(`Fixed package downloaded: ${ok} fix${ok === '1' ? '' : 'es'} applied${skipped ? `, ${skipped} could not be applied` : ''}. Upload it to your LMS as usual.`);
    }
  } catch (e) { toast(e.message); }
}

// ---------- toast ----------
let toastTimer = null;
function toast(msg, ms = 5000) {
  let el = document.querySelector('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); if (ms) toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ---------- import (two SCORM zips -> check) ----------
const MAX_MB = 50;
const emptySlot = () => ({ status: 'empty' });
function openImport() { state.imp = { source: emptySlot(), target: emptySlot(), llm: true, phase: 'idle', error: null }; state.exportOpen = false; render(); }
function slotView(role) {
  const sl = state.imp[role];
  const title = role === 'source' ? 'Original course' : 'Translated course';
  const hint = role === 'source' ? 'Original SCORM .zip' : 'SCORM .zip translated by Smartcat';
  let body;
  if (sl.status === 'uploading') body = `<div class="fname">${esc(sl.name)}</div><div class="bar wide"><b style="width:${sl.pct ?? 0}%"></b></div><small>${sl.pct >= 100 ? 'Unpacking and reading the course…' : `Uploading… ${sl.pct ?? 0}%`}</small>`;
  else if (sl.status === 'ok') body = `<div class="fname ok">${ico(I.check, 15, 2.4)}${esc(sl.name)}</div><small>${esc(sl.meta.course_title)} · ${esc(langName(sl.meta.language) || 'language not set')} · ${sl.meta.questions} question${sl.meta.questions === 1 ? '' : 's'}</small><span class="link" data-pick="${role}">Replace</span>`;
  else body = `${ico(I.upload, 22)}<div><b>Drop the .zip here</b> or <span class="link">choose a file</span></div><small>${hint} · up to ${MAX_MB} MB</small>${sl.status === 'error' ? `<p class="err">${esc(sl.error)}</p>` : ''}`;
  return `<div class="slot"><div class="slabel">${title}</div>
    <label class="drop ${sl.status}" data-drop="${role}" ${sl.status === 'ok' || sl.status === 'uploading' ? '' : `data-pick="${role}"`}>${body}</label>
    <input type="file" accept=".zip,application/zip" hidden data-file="${role}"></div>`;
}
function importModal() {
  const m = state.imp; if (!m) return '';
  const s = m.source, t = m.target, ready = s.status === 'ok' && t.status === 'ok', busy = m.phase === 'checking';
  const n = ready ? Math.max(s.meta.questions, t.meta.questions) : 0;
  const sameLang = ready && s.meta.language && s.meta.language === t.meta.language;
  const warn = sameLang ? `<p class="warn">Both files are marked as ${esc(langName(s.meta.language))}. Make sure the first file is the original course and the second is its translation.</p>`
    : ready && s.meta.questions !== t.meta.questions ? `<p class="warn">The files have a different number of questions (${s.meta.questions} vs ${t.meta.questions}). They may not be the same course.</p>` : '';
  const prog = busy ? `<div class="checking"><div class="bar wide indet"><b></b></div>
      <p><b>Checking ${n} questions</b> · <span data-elapsed>0 s</span></p>
      </div>` : '';
  return `<div class="overlay" data-overlay><div class="modal" role="dialog" aria-modal="true" aria-label="Import SCORM course">
    <div class="mhead"><h2>Check a translated SCORM course</h2><button class="icon-btn" data-close aria-label="Close" ${busy ? 'disabled' : ''}>${ico(I.x, 18)}</button></div>
    <div class="slots">${slotView('source')}${slotView('target')}</div>
    ${warn}
    ${m.error ? `<p class="err block">${esc(m.error)}${m.offerRules ? ' <span class="link" data-rules-only>Run with rules only</span>' : ''}</p>` : ''}
    ${prog}
    <div class="mfoot">
      <button class="pill" data-sample ${busy ? 'disabled' : ''}>Open sample course</button>
      <span class="sp"></span>
      <button class="pill dark" data-run ${ready && !busy ? '' : 'disabled'}>${busy ? 'Checking…' : 'Run quiz check'}</button>
    </div>
  </div></div>`;
}
function uploadFile(role, file) {
  const m = state.imp; if (!m || m.phase === 'checking') return;
  m.error = null;
  if (!file) return;
  if (file.size > MAX_MB * 1024 * 1024) { m[role] = { status: 'error', error: `${file.name} is ${(file.size / 1048576).toFixed(0)} MB; the limit is ${MAX_MB} MB.` }; return render(); }
  if (!/\.zip$/i.test(file.name)) { m[role] = { status: 'error', error: `${file.name} is not a .zip file. Upload the SCORM package exactly as exported.` }; return render(); }
  const slot = m[role] = { status: 'uploading', name: file.name, pct: 0 };
  render();
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/scorm/upload?name=' + encodeURIComponent(file.name));
  xhr.setRequestHeader('Content-Type', 'application/zip');
  xhr.upload.onprogress = e => { if (e.lengthComputable && state.imp?.[role] === slot) { slot.pct = Math.round(e.loaded / e.total * 100); render(); } };
  xhr.onload = () => {
    if (state.imp?.[role] !== slot) return;
    let j = {}; try { j = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
    state.imp[role] = xhr.status === 200 ? { status: 'ok', name: file.name, meta: j } : { status: 'error', error: j.message || `Upload failed (${xhr.status}).` };
    render();
  };
  xhr.onerror = () => { if (state.imp?.[role] === slot) { state.imp[role] = { status: 'error', error: 'Upload failed: the connection was interrupted.' }; render(); } };
  xhr.send(file);
}
let tick = null;
async function runCheck(llm) {
  const m = state.imp; if (!m || m.source.status !== 'ok' || m.target.status !== 'ok') return;
  m.llm = llm; m.phase = 'checking'; m.error = null; m.offerRules = false;
  const t0 = Date.now(); render();
  tick = setInterval(() => { const el = root.querySelector('[data-elapsed]'); if (el) el.textContent = Math.round((Date.now() - t0) / 1000) + ' s'; }, 500);
  try {
    const raw = await api('/api/scorm/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: m.source.meta.upload_id, target: m.target.meta.upload_id, llm }) });
    state.imp = null;
    await openReport(normalizeReport(raw, 'live'));
    const L = curLang();
    const secs = (Date.now() - t0) / 1000;
    toast(`Checked ${L.total} questions in ${secs < 1 ? 'under a second' : secs.toFixed(0) + ' s'}: ${L.flagged} need attention.`);
  } catch (e) {
    m.phase = 'idle'; m.error = e.message; m.offerRules = llm && ['budget_reached', 'too_many_for_ai', 'check_failed'].includes(e.code);
    if (e.code === 'upload_expired') { m.source = emptySlot(); m.target = emptySlot(); }
    render();
  } finally { clearInterval(tick); }
}
async function openSample() {
  try { state.imp = null; await openReport(await fetchReport('sample')); }
  catch (e) { toast('Could not open the sample course: ' + e.message); }
}

// ---------- routing & events ----------
const root = document.getElementById('root');
function render() {
  if (!state.report) return;
  const focusQ = document.activeElement?.matches?.('[data-q]');
  root.innerHTML = (location.hash.startsWith('#/report') && !state.report.empty ? report() : overview()) + importModal();
  if (focusQ) { const el = root.querySelector('[data-q]'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
}
root.addEventListener('click', e => {
  const t = e.target.closest('[data-go],[data-sev],[data-accept],[data-dismiss],[data-undo],[data-lang-toggle],[data-lang],[data-import],[data-export-toggle],[data-export],[data-close],[data-overlay],[data-pick],[data-run],[data-sample],[data-rules-only],[data-view],[data-revlang]');
  if (!t) { if (state.langOpen || state.exportOpen) { state.langOpen = false; state.exportOpen = false; render(); } return; }
  if (t.hasAttribute('data-overlay')) { if (e.target === t && state.imp?.phase !== 'checking') { state.imp = null; render(); } return; }
  if (t.hasAttribute('data-pick')) { e.preventDefault(); root.querySelector(`[data-file="${t.dataset.pick}"]`)?.click(); return; }
  if (t.hasAttribute('data-close')) { state.imp = null; render(); return; }
  if (t.hasAttribute('data-run')) { runCheck(state.imp.llm); return; }
  if (t.hasAttribute('data-rules-only')) { runCheck(false); return; }
  if (t.hasAttribute('data-sample')) { openSample(); return; }
  if (t.hasAttribute('data-import')) { openImport(); return; }
  if (t.dataset.exportToggle) { state.exportOpen = state.exportOpen === t.dataset.exportToggle ? false : t.dataset.exportToggle; state.langOpen = false; render(); return; }
  if (t.dataset.export) { if (!t.classList.contains('off')) doExport(t.dataset.export); return; }
  if (t.dataset.go) { location.hash = '#/report'; return; }
  if (t.dataset.revlang) state.revLang = t.dataset.revlang;
  if (t.dataset.view) { state.view = t.dataset.view; if (t.dataset.view === 'all') state.sev = 'all'; }
  if (t.dataset.sev) state.sev = t.dataset.sev;
  if (t.dataset.accept) { state.decisions[t.dataset.accept] = { kind: 'accepted', fixes: curLang().cards.find(c => c.key === t.dataset.accept).fixes.map((fx, i) => ({ ...fx, text: t.closest('.card').querySelector(`[data-fix="${i}"]`).value })) }; saveDecisions(); }
  if (t.dataset.dismiss) { state.decisions[t.dataset.dismiss] = { kind: 'dismissed' }; saveDecisions(); }
  if (t.dataset.undo) { delete state.decisions[t.dataset.undo]; saveDecisions(); }
  if (t.hasAttribute('data-lang-toggle')) state.langOpen = !state.langOpen;
  if (t.dataset.lang) { state.lang = Number(t.dataset.lang); state.langOpen = false; state.cat = 'all'; }
  render();
});
root.addEventListener('change', e => {
  if (e.target.matches('[data-cat]')) { state.cat = e.target.value; render(); }
  if (e.target.matches('[data-file]')) uploadFile(e.target.dataset.file, e.target.files[0]);
  if (e.target.matches('input[name="mode"]') && state.imp) { state.imp.llm = e.target.value === 'ai'; render(); }
});
root.addEventListener('dragover', e => { const d = e.target.closest('[data-drop]'); if (d) { e.preventDefault(); d.classList.add('over'); } });
root.addEventListener('dragleave', e => { e.target.closest('[data-drop]')?.classList.remove('over'); });
root.addEventListener('drop', e => { const d = e.target.closest('[data-drop]'); if (d) { e.preventDefault(); uploadFile(d.dataset.drop, e.dataTransfer.files[0]); } });
window.addEventListener('dragover', e => e.preventDefault()); // a file dropped outside a slot must not navigate away
window.addEventListener('drop', e => e.preventDefault());
document.addEventListener('keydown', e => { if (e.key === 'Escape' && state.imp && state.imp.phase !== 'checking') { state.imp = null; render(); } });
root.addEventListener('input', e => {
  if (e.target.matches('[data-q]')) { state.q = e.target.value; render(); }
  if (e.target.matches('[data-fix]')) { const k = e.target.closest('.card').dataset.key; (state.edits[k] ??= {})[e.target.dataset.fix] = e.target.value; }
});
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });

loadReport().then(r => openReport(r, location.hash || '#/')).catch(err => {
  root.innerHTML = `<div class="loading">Could not load the quiz check report: ${esc(err.message)}</div>`;
});
