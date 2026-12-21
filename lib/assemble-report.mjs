// Turns finder output (pipeline v5) + judge verdicts into the report the SCORM Studio demo shows.
// Severity: claims the judge confirmed get the judge's level and reason; other claims are capped at minor.
// A suggested fix is offered for one-click accept only when it is full replacement text for its field;
// advice like 'replace with «X»' becomes full text when the quoted wrong text is in the field; other advice stays a recommendation.
// i18n: optional { "<original explanation>": { en, ru } } — explanation is shown in English, explanation_ru in Russian.
import { runRules } from '../scorm-demo/rules.mjs';

export const RANK = { critical: 4, major: 3, minor: 2, nit: 1 };
const ADVICE = /^\s*(Заменить|Замените|Исправить|Исправьте|Привести|Приведите|Использовать|Используйте|Убрать|Уберите|Добавить|Добавьте|Перевести|Переведите|Унифицировать|Согласовать|Выровнять|Вернуть|Сделать|Указать|Оставить|Проверить|Проверьте|Рекомендуется|Лучше|Следует|Можно|Нужно)/i;
const fieldText = (side, field) => field === 'question' ? side.question : field === 'instructions' ? side.instructions
  : /^feedback/.test(field || '') ? (side[field] || side.feedback_correct || side.feedback) : side.options.find(o => 'option_' + o.id === field)?.text;
// The claims a judge sees for an item: its findings at minor or above, in order.
export const judgeClaims = item => item.findings.filter(f => (RANK[f.severity] || 0) >= 2);

export function assembleReport({ ex, finder, judge = {}, i18n = {}, pipeline = 'v5 + judge', model = '', extra = {} }) {
  // Rule findings are recomputed with the current rules; old rule findings the current rules no longer produce are dropped.
  const nowRules = runRules(ex.pairs).item;
  const ruleStill = (n, f) => nowRules.some(r => r.item === n && r.rule === f.rule && r.field === f.field);
  const tr = (f, text) => { f.explanation_orig = text; f.explanation = i18n[text]?.en ?? text; f.explanation_ru = i18n[text]?.ru ?? text; return f; };
  const items = finder.items.map(it => {
    const v = judge[it.n];
    const claims = judgeClaims(it);
    const kept = it.findings.filter(f => !(f.rule && f.sources?.length === 1 && f.sources[0] === 'rule' && !ruleStill(it.n, f)));
    const findings = kept.map(f => {
      const ci = claims.indexOf(f);
      const jc = v && ci >= 0 ? v.claims?.find(c => c.i === ci) : null;
      let severity = f.severity, explanation = f.explanation || f.llm_explanation || '';
      if (jc?.serious) { severity = jc.level; explanation = jc.reason_ru || explanation; }
      else if (v && RANK[severity] > RANK.minor) severity = 'minor';
      const field = f.suggested_fix_field ?? f.field;
      const cur = String(fieldText(it.target, field) ?? '');
      const fix = String(f.suggested_fix ?? '').replace(/^«(.*)»\.?$/s, '$1').trim();
      let applicable = fix && !ADVICE.test(fix) && cur && fix.length >= 0.5 * cur.length && fix !== cur;
      let fixText = applicable ? fix : null;
      if (!applicable && fix && f.quote && cur.includes(f.quote)) {
        const alt = [...fix.matchAll(/«([^»]{1,120})»/g)].map(m => m[1]).find(x => x !== f.quote && !cur.includes(x));
        if (alt) { fixText = cur.replace(f.quote, f.quote[0] === f.quote[0].toUpperCase() ? alt[0].toUpperCase() + alt.slice(1) : alt); applicable = true; }
      }
      if (fix && (!applicable || fixText !== fix)) explanation += (explanation ? ' ' : '') + 'Рекомендация: ' + fix;
      return tr({ ...f, severity, judge_category: jc?.category, source_problem: jc?.source_problem,
        suggested_fix: applicable ? fixText : null, suggested_fix_field: applicable ? field : null }, explanation);
    });
    const max = findings.reduce((m, f) => Math.max(m, RANK[f.severity] || 0), 0);
    return { ...it, findings, flagged: findings.length > 0, max_severity: Object.keys(RANK).find(k => RANK[k] === max) ?? null };
  });
  const course = (finder.course_findings || []).map(f => tr({ ...f }, f.explanation || ''));
  const sev = { critical: 0, major: 0, minor: 0, nit: 0 };
  for (const it of items) if (it.max_severity) sev[it.max_severity]++;
  const all = [...items.flatMap(i => i.findings), ...course];
  const bySev = { critical: 0, major: 0, minor: 0, nit: 0 }; for (const f of all) if (f.severity in bySev) bySev[f.severity]++;
  return {
    generated_at: new Date().toISOString(), course_title: ex.course_title, source_language: ex.source_language, target_language: ex.target_language,
    pipeline, model, ...extra,
    summary: { [ex.target_language]: { total_items: items.length, items_flagged: items.filter(i => i.flagged).length, items_by_max_severity: sev,
      findings_by_severity: bySev, item_findings: items.reduce((s, i) => s + i.findings.length, 0), course_findings: course.length,
      llm_failures: items.filter(i => String(i.llm_status || '').startsWith('unchecked')).map(i => i.n) } },
    glossary: finder.glossary || {}, course_findings: course, findings: all, items,
  };
}
