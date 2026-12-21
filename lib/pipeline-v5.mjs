// Quiz check v5 (built after the v4 test run; results on that test are labeled "after seeing the test").
// Changes from v4: card review may run on a separate, stronger model (cardModel/cardPost); the card prompt separates
// term_mistranslation (major+) from inconsistent_translation (nit); a blind-solve "key broken" signal counts as major+
// only when the card review reports a problem with the key or meaning of the same item.
//   1. deterministic rules (scorm-demo/rules.mjs) and course consistency (scorm-demo/consistency.mjs), no model;
//   2. narrow giveaway check + verification of suspected giveaways (lib/scorm-narrow.mjs);
//   3. whole-card review with thinking (lib/card-check.mjs), quotes verified against the item;
//   4. expert blind solve of the original and of the translation, compared to the key (lib/blind-solve.mjs).
// An item whose model stages failed is reported as "unchecked", never as clean.
// Prompts are written from general principles; no evaluation data is used in them.
import { runRules } from '../scorm-demo/rules.mjs';
import { runConsistency } from '../scorm-demo/consistency.mjs';
import { checkWithLlm } from '../scorm-demo/llm.mjs';
import { mergeFindings } from '../scorm-demo/check.mjs';
import { narrowMessages, VERIFY_GIVEAWAY } from './scorm-narrow.mjs';
import { cardMessages, parseCard, verifyQuotes } from './card-check.mjs';
import { solveMessages, parseSolve, blindFindings } from './blind-solve.mjs';
import { GEMINI_URL, content } from './gemini-io.mjs';

export const V5_VERSION = 'v5';
export const RANK = { critical: 4, major: 3, minor: 2, nit: 1 };
// Card and blind categories mapped onto the shared ones so that the same problem found twice is merged.
const CAT = { negation_lost: 'negation_change', key_changed: 'key_invalid', term_wrong_concept: 'term_mistranslation', term_imprecise: 'term_mistranslation' };
// v5.1: severity caps that follow the learner-impact scale.
const MINOR_CAP = new Set(['term_imprecise', 'grammar_error']);
const capSeverity = f => {
  let sev = NIT_ONLY.has(f.category) ? 'nit' : f.severity;
  if (MINOR_CAP.has(f.category) && RANK[sev] > RANK.minor) sev = 'minor';
  // A problem only in the feedback is at most minor unless the feedback contradicts the key.
  if (/^feedback/.test(f.field || '') && f.category !== 'feedback_contradicts_key' && RANK[sev] > RANK.minor) sev = 'minor';
  return sev;
};

// A narrow-check answer is usable only if it parses as an object with a findings array.
const looksLikeFindings = c => { try { const s = c.replace(/```(?:json)?/gi, ''); const j = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); return Array.isArray(j.findings); } catch { return false; } };
// Severity policy (the agreed scale): wording inconsistency or unnatural phrasing with meaning preserved is at most a nit;
// a single blind-solve signal that a second option is defensible is a hint (minor) unless another stage reports the same problem.
const NIT_ONLY = new Set(['inconsistent_translation', 'unnatural']);

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const x = items[i++]; await fn(x); } }));
}

// post: from lib/gemini-io.mjs makeGemini(). ctx: {source_language, target_language, course_title}.
export async function runV5(pairs, { model, post, ctx, effort = 'medium', concurrency = 3, stages = ['giveaway', 'card', 'blind'], cardModel = model, cardPost = post, cardExtra = null, cardConcurrency = concurrency, log = () => {} }) {
  const t0 = Date.now();
  const rules = runRules(pairs);
  const consistency = runConsistency(pairs);
  const st = new Map(pairs.map(p => [p.id, { failed: [], giveaway: [], card: [], blind: [], solve: null, understanding: '' }]));

  // 2. narrow giveaway check (same request bodies as the v3.1 runner)
  if (stages.includes('giveaway')) {
    const io = async (url, opts) => { const r = await post(opts.body, looksLikeFindings); return { ok: r.ok, status: r.ok ? 200 : 503, text: async () => JSON.stringify(r.json), json: async () => r.json }; };
    const g = await checkWithLlm(pairs, { ...ctx, glossary: rules.glossary, narrow: 'giveaway', messagesFn: narrowMessages },
      { key: ['via-post'], io, model, url: GEMINI_URL, concurrency, deadlineMs: 4 * 3600000, perRequestMs: 180000, attempts: 3, log });
    const side = s => ({ question: s.question, options: s.options.map(o => ({ id: o.id, text: o.text, correct: o.correct })) });
    await pool(pairs, concurrency, async p => {
      const r = g.results.get(p.id), s = st.get(p.id);
      if (!r || r.error) { s.failed.push('giveaway'); return; }
      const sus = r.findings.filter(f => f.category === 'giveaway');
      if (!sus.length) return;
      const msgs = [{ role: 'system', content: VERIFY_GIVEAWAY }, { role: 'user', content: JSON.stringify({ id: p.id, source: side(p.source), target: side(p.target), suspected: sus.map(f => ({ field: f.field, quote: f.quote, explanation: f.explanation })) }) }];
      const parse = c => { try { const v = JSON.parse(c.slice(c.indexOf('{'), c.lastIndexOf('}') + 1)); return typeof v.confirmed === 'boolean' ? v : null; } catch { return null; } };
      const res = await post(JSON.stringify({ model, messages: msgs, max_tokens: 1024 }), parse);
      const v = res.ok ? parse(content(res)) : null;
      if (!v) s.failed.push('giveaway_verify');
      if (!v || v.confirmed) s.giveaway = sus.map(f => ({ ...f, stage: 'giveaway', verified: Boolean(v) }));
    });
  }

  await pool(pairs, Math.min(concurrency, cardConcurrency), async p => {
    const s = st.get(p.id);
    const jobs = [];
    // 3. whole-card review
    if (stages.includes('card')) jobs.push((async () => {
      const body = cardExtra ? { model: cardModel, messages: cardMessages(p, { glossary: rules.glossary, lesson: p.lesson }), ...cardExtra }
        : { model: cardModel, messages: cardMessages(p, { glossary: rules.glossary, lesson: p.lesson }), max_tokens: 6000, temperature: 0, reasoning_effort: effort };
      const res = await cardPost(JSON.stringify(body), c => parseCard(c));
      const c = res.ok ? parseCard(content(res)) : null;
      if (!c) { s.failed.push('card'); return; }
      s.understanding = c.understanding;
      s.card = verifyQuotes(p, c.findings).filter(f => RANK[f.severity]).map(f => ({ ...f, severity: capSeverity(f), stage: 'card', stage_category: f.category, category: CAT[f.category] ?? f.category }));
    })());
    // 4. expert blind solve, original and translation
    if (stages.includes('blind')) jobs.push((async () => {
      const ask = side => post(JSON.stringify({ model, messages: solveMessages('expert', side, { lesson: p.lesson }), max_tokens: 3000, temperature: 0, reasoning_effort: effort }), c => parseSolve(c));
      const [en, ru] = await Promise.all([ask(p.source), ask(p.target)]);
      const expertEn = en.ok ? parseSolve(content(en)) : null, expertRu = ru.ok ? parseSolve(content(ru)) : null;
      if (!expertEn || !expertRu) s.failed.push('blind');
      s.solve = { expertEn, expertRu };
      s.blind = blindFindings(p, { expertEn, expertRu }).map(f => ({ ...f, stage: 'blind', stage_category: f.category, category: CAT[f.category] ?? f.category }));
    })());
    await Promise.all(jobs);
    log(`item ${p.n} done`);
  });

  const items = pairs.map(p => {
    const s = st.get(p.id);
    for (const f of s.blind) if (f.stage_category === 'second_correct' && !s.card.some(c => c.category === 'second_correct')) f.severity = 'minor';
    const KEY_CARD = new Set(['key_invalid', 'second_correct', 'meaning_changed', 'feedback_contradicts_key', 'negation_change', 'term_mistranslation']);
    for (const f of s.blind) if (f.stage_category === 'key_changed' && !s.card.some(c => KEY_CARD.has(c.category) && RANK[c.severity] >= RANK.major)) f.severity = 'minor';
    const findings = mergeFindings(p, rules.item.filter(f => f.item === p.n), { findings: [...s.giveaway, ...s.card, ...s.blind] });
    const max = findings.reduce((m, f) => Math.max(m, RANK[f.severity] || 0), 0);
    return {
      n: p.n, id: p.id, rise_id: p.rise_id, lesson: p.lesson, lesson_target: p.lesson_target,
      flagged: findings.length > 0, max_severity: Object.keys(RANK).find(k => RANK[k] === max) ?? null,
      llm_status: s.failed.length ? 'unchecked: ' + s.failed.join(',') : 'ok',
      understanding: s.understanding, blind: s.solve,
      source: p.source, target: p.target, back_translation: null, findings,
    };
  });
  return { version: V5_VERSION, model, card_model: cardModel, effort, items, glossary: rules.glossary, course_findings: [...rules.course, ...consistency], wall_ms: Date.now() - t0 };
}
