// CLI: node scorm-demo/run.mjs [--no-llm] [--src <pkg>] [--tgt <pkg>] [--out <file>] [--force]
// Writes scorm-demo/out/report.json and appends cost to scorm-demo/out/cost-log.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheckV4 } from './check-v4.mjs';
import { runCheckV5 } from './check-v5.mjs';
import { loadKeys } from './llm.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const OUT_DIR = path.join(here, 'out');
export const DEFAULTS = { src: process.env.SCORM_SAMPLE_SRC || path.join(here, 'data/fema_en'), tgt: process.env.SCORM_SAMPLE_TGT || path.join(here, 'data/fema_ru'), out: process.env.SCORM_SAMPLE_REPORT || path.join(OUT_DIR, 'report.json') };
export const BUDGET_USD = Number(process.env.SCORM_BUDGET_USD || 0.45); // hard stop for cumulative LLM spend
const COST_LOG = path.join(OUT_DIR, 'cost-log.jsonl');

export function spentSoFar() {
  if (!fs.existsSync(COST_LOG)) return 0;
  return fs.readFileSync(COST_LOG, 'utf8').split('\n').filter(Boolean).reduce((a, l) => a + (JSON.parse(l).cost_usd || 0), 0);
}

export async function runAndSave({ src = DEFAULTS.src, tgt = DEFAULTS.tgt, out = DEFAULTS.out, useLlm = true, env = null, force = false, log = () => {}, meta = {} } = {}) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (useLlm && !force && spentSoFar() >= BUDGET_USD) throw new Error(`LLM budget reached: $${spentSoFar().toFixed(4)} of $${BUDGET_USD} logged in ${COST_LOG}`);
  const run = process.env.SCORM_PIPELINE === 'v4' ? runCheckV4 : runCheckV5;
  const report = { ...meta, ...await run({ srcDir: src, tgtDir: tgt, useLlm, env: env ?? { ...loadKeys(), ...process.env }, log }) };
  fs.writeFileSync(out, JSON.stringify(report, null, 1));
  if (useLlm && report.llm) fs.appendFileSync(COST_LOG, JSON.stringify({ at: report.generated_at, model: report.model, items: report.items.length, ...report.llm }) + '\n');
  return report;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const useLlm = !args.includes('--no-llm');
  const r = await runAndSave({ src: opt('--src'), tgt: opt('--tgt'), out: opt('--out'), useLlm, force: args.includes('--force'), log: m => console.error('  ' + m) });
  const s = r.summary[r.target_language];
  console.log(`${r.course_title}: ${r.source_language} -> ${r.target_language}`);
  console.log(`${s.total_items} questions checked, ${s.items_flagged} need attention (critical ${s.items_by_max_severity.critical}, major ${s.items_by_max_severity.major}, minor ${s.items_by_max_severity.minor}); ${s.course_findings} course-level finding(s).`);
  for (const it of r.items.filter(i => i.flagged)) console.log(`  #${it.n} [${it.max_severity}] ${it.findings.map(f => f.category + '(' + f.source + ')').join(', ')}`);
  if (r.llm) console.log(`LLM: ${r.model} (free tier), ${r.llm.ok}/${r.items.length} checked, ${r.llm.sent} requests sent, ${r.llm.cached} from cache, wall ${(r.llm.wall_ms / 1000).toFixed(1)} s`);
  if (s.llm_failures.length) console.log(`LLM failed on items: ${s.llm_failures.join(', ')} (rule findings still included)`);
  console.log(`Total ${(r.timing_ms.total / 1000).toFixed(1)} s. Report: ${path.relative(process.cwd(), opt('--out') ?? DEFAULTS.out)}`);
}
