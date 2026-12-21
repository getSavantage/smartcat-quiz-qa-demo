// Demo entry for the full check: frozen pipeline v5 (rules + Gemini Flash-Lite giveaway check and blind solve
// + Claude Haiku card review via OpenRouter) -> GPT-5-mini judge via OpenRouter -> report in the shape the UI reads.
// Every model answer is cached by the exact request body, so re-running a course that was already checked
// replays the same answers at no cost. New answers from paid models are capped per run (SCORM_PAID_CAP_USD).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { extractPair } from './extract.mjs';
import { makeGemini } from '../lib/gemini-io.mjs';
import { runV5 } from '../lib/v5frozen/pipeline.mjs';
import { judgeMessages, parseJudge, JUDGE_FAIL } from '../lib/judge.mjs';
import { assembleReport, judgeClaims } from '../lib/assemble-report.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const C = p => path.join(root, p);
const LANG_NAME = { en: 'English', ru: 'Russian', de: 'German', fr: 'French', es: 'Spanish', it: 'Italian', pt: 'Portuguese', pl: 'Polish', uk: 'Ukrainian', ka: 'Georgian' };
const FINDER = 'gemini-3.5-flash-lite', CARD = 'anthropic/claude-haiku-5.5', JUDGE = 'openai/gpt-5-mini';
const OR_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const geminiKeys = env => Object.keys(env).filter(k => /^GEMINI_API_KEY_\d+$/.test(k)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(k => env[k]).filter(Boolean);

function paidRouter({ key, cacheDirs, cap, spent }) {
  const inner = makeGemini({ keys: [key || 'missing'], cacheDirs, url: OR_URL, timeoutMs: 300000, attempts: 3 });
  return async (body, validate) => {
    const b = JSON.stringify({ ...JSON.parse(body), usage: { include: true } });
    const h = crypto.createHash('sha256').update(b).digest('hex').slice(0, 24);
    const hit = cacheDirs.some(d => fs.existsSync(path.join(d, h + '.json')));
    if (!hit && (!key || spent.usd >= cap)) return { ok: false, status: key ? 'budget' : 'no_key', json: null };
    const r = await inner.post(b, validate);
    if (!r.cached) spent.usd += Number(r.json?.usage?.cost || 0);
    return r;
  };
}

export async function runCheckV5({ srcDir, tgtDir, useLlm = true, env = {}, log = () => {} }) {
  const t0 = Date.now();
  const ex = extractPair(srcDir, tgtDir);
  const ctx = { source_language: LANG_NAME[ex.source_language] ?? ex.source_language, target_language: LANG_NAME[ex.target_language] ?? ex.target_language, course_title: ex.course_title };
  const cap = Number(env.SCORM_PAID_CAP_USD ?? process.env.SCORM_PAID_CAP_USD ?? 0);
  const spent = { usd: 0 };
  const orKey = env[env.SCORM_OR_KEY_NAME || process.env.SCORM_OR_KEY_NAME || 'OPENROUTER_PAID_API_KEY_1'];
  const keys = geminiKeys(env);
  if (useLlm && !keys.length) throw new Error('No GEMINI_API_KEY_* found; run with --no-llm');
  const gem = makeGemini({ keys: keys.length ? keys : ['missing'], cacheDirs: [C('scorm-demo/cache/gemini'), C(`eval/cache/v4test_${FINDER}`)] });
  const card = paidRouter({ key: orKey, cap, spent, cacheDirs: [C('scorm-demo/cache/card'), C('eval/cache/v5card_anthropic_claude-haiku-5.5')] });
  const stages = useLlm ? ['giveaway', 'card', 'blind'] : [];
  const finder = await runV5(ex.pairs, { model: FINDER, post: gem.post, ctx, concurrency: 3, stages, cardModel: CARD, cardPost: card,
    cardExtra: { max_tokens: 6000, reasoning: { effort: 'medium' } }, cardConcurrency: 3, log });

  // Judge: every item with a finding at minor or above.
  const judge = {};
  if (useLlm) {
    const jdirs = [C('scorm-demo/cache/judge'), C('eval/cache/judge_openai_gpt-5-mini')];
    for (const d of jdirs.slice(0, 1)) fs.mkdirSync(d, { recursive: true });
    const todo = finder.items.filter(i => judgeClaims(i).length);
    let k = 0;
    await Promise.all(Array.from({ length: 4 }, async () => { while (k < todo.length) {
      const it = todo[k++], claims = judgeClaims(it);
      const body = JSON.stringify({ model: JUDGE, messages: judgeMessages(it, claims), max_tokens: 8000, reasoning: { effort: 'medium' }, usage: { include: true } });
      const h = crypto.createHash('sha256').update(body).digest('hex').slice(0, 24);
      const cf = jdirs.map(d => path.join(d, h + '.json')).find(f => fs.existsSync(f));
      if (cf) { judge[it.n] = parseJudge(JSON.parse(fs.readFileSync(cf, 'utf8')).content, claims.length) ?? JUDGE_FAIL; continue; }
      if (!orKey || spent.usd >= cap) { judge[it.n] = { ...JUDGE_FAIL, budget: true }; continue; }
      const r = await fetch(OR_URL, { method: 'POST', signal: AbortSignal.timeout(300000), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + orKey }, body }).catch(() => null);
      const j = r ? await r.json().catch(() => null) : null;
      spent.usd += Number(j?.usage?.cost || 0);
      const c = j?.choices?.[0]?.message?.content || '';
      const p = parseJudge(c, claims.length);
      if (p) fs.writeFileSync(path.join(jdirs[0], h + '.json'), JSON.stringify({ content: c }));
      judge[it.n] = p ?? JUDGE_FAIL;
    } }));
  }
  const i18nFile = C('scorm-demo/data/explanations_i18n.json');
  const i18n = fs.existsSync(i18nFile) ? JSON.parse(fs.readFileSync(i18nFile, 'utf8')) : {};
  const report = assembleReport({ ex, finder: { items: finder.items, course_findings: finder.course_findings, glossary: finder.glossary }, judge, i18n,
    model: useLlm ? 'Claude Haiku 5.5 (finder) + GPT-5-mini (judge) + Gemini Flash-Lite' : null,
    extra: { timing_ms: { total: Date.now() - t0 }, llm: useLlm ? { cost_usd: spent.usd, gemini: gem.stats, ok: finder.items.filter(i => i.llm_status === 'ok').length } : null } });
  log(`check done in ${((Date.now() - t0) / 1000).toFixed(1)} s, paid spend $${spent.usd.toFixed(4)}`);
  return report;
}
