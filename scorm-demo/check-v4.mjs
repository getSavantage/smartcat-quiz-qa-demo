// Demo entry for the v4 pipeline: extraction -> lib/pipeline-v4.mjs on free Gemini keys -> report in the shape the UI reads.
import os from 'node:os';
import path from 'node:path';
import { extractPair } from './extract.mjs';
import { runRules } from './rules.mjs';
import { runConsistency } from './consistency.mjs';
import { makeGemini } from '../lib/gemini-io.mjs';
import { runV4 } from '../lib/pipeline-v4.mjs';

export const V4_MODEL = process.env.V4_MODEL || 'gemini-3.5-flash-lite';
const LANG_NAME = { en: 'English', ru: 'Russian', de: 'German', fr: 'French', es: 'Spanish', it: 'Italian', pt: 'Portuguese', pl: 'Polish', uk: 'Ukrainian', ka: 'Georgian' };
const langName = c => LANG_NAME[c] ?? c;
export const geminiKeys = env => Object.keys(env).filter(k => /^GEMINI_API_KEY_\d+$/.test(k)).sort().map(k => env[k]).filter(Boolean);

export async function runCheckV4({ srcDir, tgtDir, useLlm = true, env = {}, log = () => {}, cacheDir = path.join(os.tmpdir(), 'quiz-check-cache') }) {
  const t0 = Date.now();
  const ex = extractPair(srcDir, tgtDir);
  let rep;
  if (useLlm) {
    const keys = geminiKeys(env);
    if (!keys.length) throw new Error('No GEMINI_API_KEY_* found; run with --no-llm');
    const g = makeGemini({ keys, cacheDirs: [cacheDir], log });
    rep = await runV4(ex.pairs, { model: V4_MODEL, post: g.post, ctx: { source_language: langName(ex.source_language), target_language: langName(ex.target_language), course_title: ex.course_title }, log });
    rep.llm = { ...g.stats, wall_ms: rep.wall_ms, cost_usd: 0, ok: rep.items.filter(i => i.llm_status === 'ok').length, calls: g.stats.sent + g.stats.cached, input_tokens: 0, output_tokens: 0, max_latency_ms: 0 };
  } else {
    const rules = runRules(ex.pairs);
    const items = ex.pairs.map(p => {
      const findings = rules.item.filter(f => f.item === p.n).map(f => ({ ...f, source: 'rule', sources: ['rule'] }));
      const order = ['critical', 'major', 'minor', 'nit'];
      return { n: p.n, id: p.id, rise_id: p.rise_id, lesson: p.lesson, lesson_target: p.lesson_target, flagged: findings.length > 0,
        max_severity: order.find(s => findings.some(f => f.severity === s)) ?? null, llm_status: 'skipped', source: p.source, target: p.target, back_translation: null, findings };
    });
    rep = { items, glossary: rules.glossary, course_findings: [...rules.course, ...runConsistency(ex.pairs)], llm: null };
  }
  const sev = { critical: 0, major: 0, minor: 0, nit: 0 };
  for (const it of rep.items) if (it.max_severity) sev[it.max_severity]++;
  const findings = [...rep.items.flatMap(i => i.findings), ...rep.course_findings];
  const bySev = { critical: 0, major: 0, minor: 0, nit: 0 };
  for (const f of findings) if (f.severity in bySev) bySev[f.severity]++;
  return {
    generated_at: new Date().toISOString(),
    course_title: ex.course_title, source_language: ex.source_language, target_language: ex.target_language,
    model: useLlm ? V4_MODEL : null, pipeline: 'v4',
    timing_ms: { total: Date.now() - t0, llm: rep.llm?.wall_ms ?? 0 },
    llm: rep.llm,
    summary: {
      [ex.target_language]: {
        total_items: rep.items.length,
        items_flagged: rep.items.filter(i => i.flagged).length,
        items_by_max_severity: sev, findings_by_severity: bySev,
        item_findings: findings.filter(f => f.scope === 'item' || f.item).length,
        course_findings: rep.course_findings.length,
        llm_failures: rep.items.filter(i => i.llm_status.startsWith('unchecked')).map(i => i.n),
      },
    },
    glossary: rep.glossary, course_findings: rep.course_findings, findings, items: rep.items,
  };
}
