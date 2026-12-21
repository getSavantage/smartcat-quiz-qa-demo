// Course-level consistency checks (no model). Written from general principles only:
// the same source text should get the same translation everywhere in a course.
// Severity 'nit' = "недочет": meaning is preserved, wording is inconsistent.

const normEn = s => String(s ?? '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
const normRu = s => String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[«»"“”„]/g, '"').replace(/[.!?:;,\s]+$/g, '').replace(/\s+/g, ' ').trim();
const words = s => (normEn(s).match(/[a-z0-9']+/g) || []).length;

function segments(p) {
  const s = p.source, t = p.target, out = [];
  const add = (field, en, ru) => { if (en && ru) out.push({ n: p.n, id: p.id, field, en, ru }); };
  add('question', s.question || s.full_text, t.question || t.full_text);
  s.options.forEach((o, i) => add('option_' + o.id, o.text, t.options[i]?.text));
  add('feedback_correct', s.feedback_correct, t.feedback_correct);
  add('feedback_incorrect', s.feedback_incorrect, t.feedback_incorrect);
  add('feedback', s.feedback, t.feedback);
  return out;
}

// Split feedback into a leading label ("Correct!", "Incorrect.") and the body.
const LEAD = /^\s*([A-Za-z]+(?:\s+[A-Za-z]+)?)\s*[!.:](?:\s+|$)/;
const LEAD_RU = /^\s*([А-Яа-яЁё]+(?:\s+[А-Яа-яЁё]+)?)\s*[!.:](?:\s+|$)/;
function splitLead(en, ru) {
  const a = LEAD.exec(en), b = LEAD_RU.exec(ru);
  if (!a || !b || a[1].split(' ').length > 2) return null;
  return { enLead: normEn(a[1]), ruLead: normRu(b[1]), enBody: en.slice(a[0].length), ruBody: ru.slice(b[0].length) };
}

// 1. Same source text -> different translations (whole segments and feedback bodies).
export function checkSameSourceDiffTarget(pairs, { minWords = 4 } = {}) {
  const groups = new Map();
  for (const p of pairs) for (const g of segments(p)) {
    let en = g.en, ru = g.ru;
    if (g.field.startsWith('feedback')) { const l = splitLead(en, ru); if (l) { en = l.enBody; ru = l.ruBody; } }
    if (words(en) < minWords) continue;
    const k = normEn(en);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ ...g, ruN: normRu(ru), ruRaw: ru });
  }
  const out = [];
  for (const [en, uses] of groups) {
    const variants = new Map();
    for (const u of uses) { if (!variants.has(u.ruN)) variants.set(u.ruN, []); variants.get(u.ruN).push(u); }
    if (variants.size < 2) continue;
    const items = [...new Set(uses.map(u => u.n))];
    const sameCard = items.length === 1;
    out.push({
      item: sameCard ? items[0] : null, items, scope: sameCard ? 'item' : 'course', source: 'rule', rule: 'same_source_diff_target',
      category: 'inconsistent_translation', severity: 'nit',
      explanation: `The same original text is translated ${variants.size} different ways${sameCard ? ' within one question' : ' across the course'}: ` +
        [...variants.values()].map(v => `"${v[0].ruRaw.slice(0, 120)}" (${v.map(u => `item ${u.n} ${u.field}`).join(', ')})`).join(' vs ') + '.',
      quote: [...variants.values()][1][0].ruRaw.slice(0, 80), suggested_fix: 'Use one translation for identical source text.',
      details: { en: en.slice(0, 200), variants: [...variants.values()].map(v => ({ ru: v[0].ruRaw, at: v.map(u => [u.n, u.field]) })) },
    });
  }
  return out;
}

// 2. Feedback labels: one source label ("Correct!") rendered with several labels ("Верно!" / "Правильно!").
export function checkFeedbackLabels(pairs) {
  const by = new Map();
  for (const p of pairs) for (const g of segments(p)) {
    if (!g.field.startsWith('feedback')) continue;
    const l = splitLead(g.en, g.ru); if (!l) continue;
    if (!by.has(l.enLead)) by.set(l.enLead, new Map());
    const m = by.get(l.enLead); if (!m.has(l.ruLead)) m.set(l.ruLead, []); m.get(l.ruLead).push(g.n);
  }
  const out = [];
  for (const [en, m] of by) {
    if (m.size < 2) continue;
    const parts = [...m].sort((a, b) => b[1].length - a[1].length);
    out.push({ item: null, items: [...new Set(parts.flatMap(x => x[1]))], scope: 'course', source: 'rule', rule: 'feedback_label_consistency',
      category: 'inconsistent_translation', severity: 'nit',
      explanation: `Feedback label "${en}" is translated ${m.size} ways: ` + parts.map(([ru, ns]) => `"${ru}" (${ns.length}: items ${ns.slice(0, 8).join(', ')}${ns.length > 8 ? '…' : ''})`).join(', ') + '.',
      quote: parts[1][0], suggested_fix: `Use "${parts[0][0]}" everywhere.`, details: Object.fromEntries(parts) });
  }
  return out;
}

export function runConsistency(pairs) {
  return [...checkFeedbackLabels(pairs), ...checkSameSourceDiffTarget(pairs)];
}
