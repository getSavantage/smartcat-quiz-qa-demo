// Compare scorm-demo/out/report.json with scorm-demo/data/ground_truth.json.
//   node scorm-demo/eval.mjs [--report <file>] [--truth <file>]
// An item counts as "flagged" if it has at least one item-level finding (any severity).
// Course-level (systemic) findings are scored separately and never count as item flags.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const reportFile = opt('--report', path.join(here, 'out/report.json'));
const truthFile = opt('--truth', path.join(here, 'data/ground_truth.json'));

export function evaluate(report, truth) {
  return { ...score(report, truth), by_source: { rules_only: score(report, truth, f => f.source.includes('rule')), llm_only: score(report, truth, f => f.source.includes('llm')) } };
}

function score(report, truth, keep = () => true) {
  const items = report.items.map(i => ({ ...i, findings: i.findings.filter(keep) }));
  report = { ...report, items };
  const flagged = new Map(report.items.filter(i => i.findings.length).map(i => [String(i.n), i]));
  const flaggedMajor = new Set(report.items.filter(i => i.findings.some(f => f.severity !== 'minor')).map(i => String(i.n)));
  const cats = ['injected', 'organic_serious', 'organic_medium', 'source_error'];
  const labeled = new Set(cats.flatMap(c => Object.keys(truth[c] ?? {})));
  const rows = cats.map(c => {
    const ids = Object.keys(truth[c] ?? {});
    const hit = ids.filter(id => flagged.has(id));
    const errors = ids.reduce((a, id) => a + truth[c][id].length, 0);
    return { category: c, items: ids.length, errors, caught: hit.length, caught_major_plus: ids.filter(id => flaggedMajor.has(id)).length, missed: ids.filter(id => !flagged.has(id)) };
  });
  const fp = [...flagged.keys()].filter(id => !labeled.has(id)).map(Number).sort((a, b) => a - b);
  const fpMajor = fp.filter(n => flaggedMajor.has(String(n)));
  const unlabeled = report.items.length - labeled.size;
  // Systemic: which course-level rules fired
  const course = (report.course_findings ?? []).map(f => f.rule);
  return { rows, fp, fpMajor, unlabeled, course, flaggedCount: flagged.size, total: report.items.length };
}

function render(report, truth, e) {
  const L = [];
  const t = report.target_language, s = report.summary[t];
  const target = { injected: '≥ 8 of the injected', organic_serious: '≥ 3/4', organic_medium: '—', source_error: '—' };
  L.push(`# SCORM quiz check: evaluation`, '');
  L.push(`Course: ${report.course_title}, ${report.source_language} → ${t}, ${e.total} questions. Report generated ${report.generated_at}.`);
  L.push(`Checker: deterministic rules${report.model ? ' + ' + report.model : ' only (no LLM)'}. Labels: \`scorm-demo/data/ground_truth.json\` (one annotator, one language).`, '');
  L.push(`An item counts as caught if it has at least one item-level finding of any severity. The "major+" column counts only critical/major findings.`, '');
  L.push('| Category | Items (errors) | Caught | Caught major+ | Missed | Target |', '|---|---|---|---|---|---|');
  for (const r of e.rows) L.push(`| ${r.category} | ${r.items} (${r.errors}) | ${r.caught}/${r.items} | ${r.caught_major_plus}/${r.items} | ${r.missed.join(', ') || '—'} | ${target[r.category]} |`);
  L.push(`| false positives (unlabeled items flagged) | ${e.unlabeled} unlabeled | ${e.fp.length} | ${e.fpMajor.length} | items: ${e.fp.join(', ') || '—'} | ≤ 3 |`, '');
  L.push(`Course-level (systemic) findings: ${e.course.join(', ') || 'none'}. Ground truth lists 2 systemic issues (True/False labels, MA term).`, '');
  L.push(`Flagged ${e.flaggedCount}/${e.total} items (critical ${s.items_by_max_severity.critical}, major ${s.items_by_max_severity.major}, minor ${s.items_by_max_severity.minor}).`);
  if (report.llm) L.push(`LLM: ${report.llm.ok}/${e.total} answers valid, ${report.llm.input_tokens} input + ${report.llm.output_tokens} output tokens, cost $${report.llm.cost_usd.toFixed(4)}, wall time ${(report.timing_ms.total / 1000).toFixed(1)} s (slowest call ${(report.llm.max_latency_ms / 1000).toFixed(1)} s).`);
  else L.push(`No LLM; wall time ${(report.timing_ms.total / 1000).toFixed(2)} s.`);
  L.push('', '## Which detector caught what (same report)', '', '| Category | Rules only | LLM only | Combined |', '|---|---|---|---|');
  e.rows.forEach((r, i) => L.push(`| ${r.category} | ${e.by_source.rules_only.rows[i].caught}/${r.items} | ${e.by_source.llm_only.rows[i].caught}/${r.items} | ${r.caught}/${r.items} |`));
  L.push(`| false positives | ${e.by_source.rules_only.fp.length} | ${e.by_source.llm_only.fp.length} | ${e.fp.length} |`);
  const logFile = path.join(here, 'out/cost-log.jsonl');
  if (fs.existsSync(logFile)) {
    const runs = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    L.push('', '## LLM runs (cost log)', '', '| Run | At | Valid answers | Tokens in / out | Cost | LLM wall time |', '|---|---|---|---|---|---|');
    runs.forEach((r, i) => L.push(`| ${i + 1} | ${r.at} | ${r.ok}/${r.items} | ${r.input_tokens} / ${r.output_tokens} | $${r.cost_usd.toFixed(4)} | ${(r.wall_ms / 1000).toFixed(1)} s |`));
    L.push(`| total | | | | $${runs.reduce((a, r) => a + r.cost_usd, 0).toFixed(4)} | |`);
  }
  L.push('', '## Caveats', '',
    '- **Not a held-out test.** The labels and this course were visible while building the checker. Rules and prompt contain no item numbers or item texts, but after run 1 (6 false positives: items 9, 15, 18, 21, 24, 34) the prompt was tightened once with general scope rules (imprecise but still plausible distractors and generic or inconsistent term renderings are not item issues; terminology is handled course-wide). Runs 2 and 3 use the final prompt. Expect worse numbers on a new course.',
    '- One course, one language pair, one annotator. 38 items: each miss or false positive moves recall by 11–25 points.',
    '- The LLM is not deterministic. Runs 2 and 3 flagged the same items; run 1 (older prompt) differed.',
    '- Course-level findings (True/False labels, MA term) are not counted as item flags. Counting every item they list as flagged would add 8 more false positives (items 3, 6, 8, 9, 18, 29, 37, 38). They are reported once per course because the fix is one glossary entry.',
    '- Item 23 is labeled both injected and organic_medium; it counts in both rows. Item 1 carries 2 injected errors (polarity flip, feedback); both have their own finding.');
  L.push('', '## False positives in detail', '');
  for (const n of e.fp) {
    const it = report.items.find(i => i.n === n);
    for (const f of it.findings) L.push(`- #${n} ${f.category} (${f.severity}, ${f.source}): ${f.explanation}`);
  }
  if (!e.fp.length) L.push('None.');
  L.push('', '## Misses', '');
  for (const r of e.rows) for (const id of r.missed) L.push(`- #${id} (${r.category}): ${truth[r.category][id].join('; ')}`);
  if (!e.rows.some(r => r.missed.length)) L.push('None.');
  return L.join('\n') + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const truth = JSON.parse(fs.readFileSync(truthFile, 'utf8'));
  const e = evaluate(report, truth);
  const md = render(report, truth, e);
  const outFile = opt('--md', path.join(here, 'out/eval.md'));
  fs.writeFileSync(outFile, md);
  console.table(Object.fromEntries([...e.rows.map(r => [r.category, { items: r.items, caught: r.caught, 'major+': r.caught_major_plus, missed: r.missed.join(',') }]),
    ['false_positives', { items: e.unlabeled, caught: e.fp.length, 'major+': e.fpMajor.length, missed: e.fp.join(',') }]]));
  console.log(`Course-level: ${e.course.join(', ')}. Wrote ${path.relative(process.cwd(), outFile)}`);
}
