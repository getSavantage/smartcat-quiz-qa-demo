// Quiz check for a translated Rise SCORM course: extraction -> deterministic rules -> Haiku per item -> report.
import { extractPair } from './extract.mjs';
import { runRules } from './rules.mjs';
import { checkWithLlm, MODEL_ID } from './llm.mjs';

const LANG_NAME = { en: 'English', ru: 'Russian', de: 'German', fr: 'French', es: 'Spanish', it: 'Italian', pt: 'Portuguese', pl: 'Polish', uk: 'Ukrainian', ka: 'Georgian' };
const langName = c => LANG_NAME[c] ?? c;
const RANK = { critical: 3, major: 2, minor: 1 };
// Rule and LLM findings about the same problem are merged by this group key.
const GROUP = { duplicate_options: 'second_correct', translator_alternative: 'giveaway' };
// For these categories one item has one underlying problem, whatever field each detector points at.
const ANY_FIELD = new Set(['giveaway', 'negation_change', 'source_error', 'instruction_mismatch', 'feedback_contradicts_key', 'number_change', 'second_correct', 'key_invalid']);
const group = c => GROUP[c] ?? c;

function btString(bt, pair) {
  if (!bt) return null;
  const opts = pair.target.options.map(o => `${o.id}${o.correct ? '*' : ''}) ${bt.options?.[o.id] ?? ''}`).join(' | ');
  return `${bt.instructions ? '[' + bt.instructions + '] ' : ''}${bt.question} || ${opts}${bt.feedback ? ' || Feedback: ' + bt.feedback : ''}`;
}

const targetText = (pair, field) => field === 'question' ? pair.target.question : field === 'instructions' ? pair.target.instructions
  : field === 'feedback' ? (pair.target.feedback_correct || pair.target.feedback) : pair.target.options.find(o => 'option_' + o.id === field)?.text;
// A suggested fix that equals the current translation of its field is a no-op; drop it.
const useful = (f, pair) => Boolean(f.suggested_fix) && f.suggested_fix.trim() !== String(targetText(pair, f.field) ?? '').trim();

export function mergeFindings(pair, ruleFindings, llm) {
  // v2: heuristic rules are hints; on their own they are at most minor. They keep their severity only when the LLM
  // reports the same problem (merged below, which raises severity to the LLM's).
  const HINT_RULES = new Set(['negation_count', 'acronym_replaced']);
  const out = ruleFindings.map(f => ({ ...f, ...(HINT_RULES.has(f.rule) ? { severity: 'minor', rule_severity: f.severity } : {}), sources: ['rule'] }));
  for (const f of llm?.findings ?? []) {
    const same = out.find(x => group(x.category) === group(f.category) && (x.field === f.field || ANY_FIELD.has(group(f.category))));
    if (same) {
      if (!same.sources.includes('llm')) same.sources.push('llm');
      same.llm_explanation = same.llm_explanation ? same.llm_explanation + ' ' + f.explanation : f.explanation;
      if (RANK[f.severity] > RANK[same.severity]) same.severity = f.severity;
      if (!same.suggested_fix && useful(f, pair)) { same.suggested_fix = f.suggested_fix; same.suggested_fix_field = f.field; }
      continue;
    }
    out.push({ item: pair.n, scope: 'item', source: 'llm', sources: ['llm'], rule: null, ...f });
  }
  const bt = btString(llm?.back_translation, pair);
  return out.map(f => {
    const fixField = f.suggested_fix_field ?? f.field;
    const keep = f.suggested_fix && f.suggested_fix.trim() !== String(targetText(pair, fixField) ?? '').trim();
    return { ...f, source: f.sources.join('+'), suggested_fix: keep ? f.suggested_fix : null, suggested_fix_field: keep ? fixField : null, back_translation: bt };
  });
}

export async function runCheck({ srcDir, tgtDir, useLlm = true, key = null, io, log = () => {}, llmOpts = {} }) {
  const t0 = Date.now();
  const ex = extractPair(srcDir, tgtDir);
  const rules = runRules(ex.pairs);
  const tRules = Date.now() - t0;
  let llm = { results: new Map(), usage: null };
  if (useLlm) llm = await checkWithLlm(ex.pairs, { source_language: langName(ex.source_language), target_language: langName(ex.target_language), glossary: rules.glossary, course_title: ex.course_title, variant: process.env.PROMPT_VARIANT || 'A' }, { key, io, log, ...llmOpts });

  const items = ex.pairs.map(pair => {
    const r = llm.results.get(pair.id);
    const findings = mergeFindings(pair, rules.item.filter(f => f.item === pair.n), r?.error ? null : r);
    const max = findings.reduce((m, f) => Math.max(m, RANK[f.severity]), 0);
    return {
      n: pair.n, id: pair.id, rise_id: pair.rise_id, lesson: pair.lesson, lesson_target: pair.lesson_target,
      flagged: findings.length > 0, max_severity: Object.keys(RANK).find(k => RANK[k] === max) ?? null,
      llm_status: !useLlm ? 'skipped' : r?.error ? 'error: ' + r.error : 'ok',
      source: pair.source, target: pair.target,
      back_translation: r && !r.error ? r.back_translation : null,
      findings,
    };
  });
  const sev = { critical: 0, major: 0, minor: 0 };
  for (const it of items) if (it.max_severity) sev[it.max_severity]++;
  const findings = [...items.flatMap(i => i.findings), ...rules.course];
  const findingsBySeverity = { critical: 0, major: 0, minor: 0 };
  for (const f of findings) findingsBySeverity[f.severity]++;
  return {
    generated_at: new Date().toISOString(),
    course_title: ex.course_title,
    source_language: ex.source_language,
    target_language: ex.target_language,
    model: useLlm ? (llmOpts.model ?? MODEL_ID) : null,
    timing_ms: { rules: tRules, llm: llm.usage?.wall_ms ?? 0, total: Date.now() - t0 },
    llm: llm.usage,
    summary: {
      [ex.target_language]: {
        total_items: items.length,
        items_flagged: items.filter(i => i.flagged).length,
        items_by_max_severity: sev,
        findings_by_severity: findingsBySeverity,
        item_findings: findings.filter(f => f.scope === 'item').length,
        course_findings: rules.course.length,
        llm_failures: items.filter(i => i.llm_status.startsWith('error')).map(i => i.n),
      },
    },
    glossary: rules.glossary,
    course_findings: rules.course,
    findings,
    items,
  };
}
