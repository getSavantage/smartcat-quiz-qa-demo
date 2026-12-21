// Claude Haiku 5.5 check for each item pair, all items in parallel.
// Uses the same provider route as the live-check handler (lib/live.mjs MODELS: OpenRouter, paid key slot 1)
// and the same price/usage accounting (lib/haiku-budget.mjs). Keys are never logged.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MODELS } from '../lib/live.mjs';
import { HAIKU_ID, haikuMicroUsd, haikuUsage } from '../lib/haiku-budget.mjs';
import { scormMessages, parseScormAnswer } from '../lib/scorm-protocol.mjs';

export const MODEL_ID = HAIKU_ID; // 'anthropic/claude-haiku-5.5' on OpenRouter = Anthropic 'claude-haiku-5-5'
const [, URL_, KEY_PREFIX] = MODELS[HAIKU_ID];

// Same parsing as demo-server.mjs: only *_API_KEY_[12] lines are read.
export function loadKeys(envFile = process.env.DEMO_ENV_FILE || path.join(os.homedir(), 'smartcat-quiz-qa/.env')) {
  const keys = {};
  if (!fs.existsSync(envFile)) return keys;
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+_API_KEY_[1-9][0-9]*)=(.*)$/.exec(line.trim());
    if (m && m[2].trim()) keys[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return keys;
}
export const haikuKey = env => String(env?.[KEY_PREFIX + '_1'] ?? '').trim() || null;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function callOnce(messages, key, timeoutMs, io, model = HAIKU_ID, url = URL_) {
  const body = { model: model === 'gemini-4-hydrogen' ? 'gemini-4-hydrogen' : model, stream: false, max_tokens: 4096, messages };
  if (url.includes('openrouter')) body.usage = { include: true };
  const r = await io(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const raw = await r.text();
  let j = null; try { j = JSON.parse(raw); } catch {}
  return { status: r.status, ok: r.ok, j };
}

// Returns {results: Map(id -> {back_translation, findings} | {error}), usage: {...}}
export async function checkWithLlm(pairs, ctx, { key, io = fetch, deadlineMs = 29000, perRequestMs = 25000, log = () => {}, model = HAIKU_ID, url = URL_, concurrency = Infinity, attempts = 2 } = {}) {
  if (!key || (Array.isArray(key) && !key.length)) throw new Error('No API key for ' + model + '; run with --no-llm or set DEMO_ENV_FILE');
  const keyList = Array.isArray(key) ? key : [key]; let keyTurn = 0;
  let active = 0; const waitq = [];
  const acquire = () => active < concurrency ? (active++, Promise.resolve()) : new Promise(r => waitq.push(r));
  const release = () => { const n = waitq.shift(); if (n) n(); else active--; };
  const t0 = Date.now();
  const usage = { calls: 0, ok: 0, failed: 0, retries: 0, input_tokens: 0, output_tokens: 0, cost_micro_usd: 0, max_latency_ms: 0 };
  const results = new Map();
  await Promise.all(pairs.map(async pair => {
    await acquire();
    try {
    const messages = ctx.messagesFn ? ctx.messagesFn(pair, ctx) : scormMessages(pair, ctx);
    for (let attempt = 0; attempt < attempts; attempt++) {
      const left = deadlineMs - (Date.now() - t0);
      if (left < 3000) { results.set(pair.id, { error: 'deadline' }); break; }
      const begin = Date.now();
      let res;
      usage.calls++; if (attempt) usage.retries++;
      try { res = await callOnce(messages, keyList[keyTurn++ % keyList.length], Math.min(perRequestMs, left), io, model, url); }
      catch (e) { res = { status: e?.name === 'TimeoutError' ? 'timeout' : 'transport', ok: false, j: null }; }
      usage.max_latency_ms = Math.max(usage.max_latency_ms, Date.now() - begin);
      const u = haikuUsage(res.j);
      if (u) {
        usage.input_tokens += u.input_tokens; usage.output_tokens += u.output_tokens;
        usage.cost_micro_usd += Math.max(haikuMicroUsd(u.input_tokens, u.output_tokens), u.cost_micro_usd ?? 0);
      }
      const choice = res.j?.choices?.[0];
      const parsed = res.ok && choice?.finish_reason !== 'length' ? parseScormAnswer(choice?.message?.content, pair) : null;
      if (parsed) { results.set(pair.id, parsed); usage.ok++; return; }
      const why = res.ok ? (choice?.finish_reason === 'length' ? 'truncated' : 'invalid_json') : 'http_' + res.status;
      log(`item ${pair.id}: ${why}${attempt ? '' : ', retrying'}`);
      results.set(pair.id, { error: why });
      if (!(res.status === 429 || res.status >= 500 || res.status === 'timeout' || res.status === 'transport' || res.ok)) break;
      await sleep(res.status === 429 ? (concurrency === Infinity ? 1500 : 8000) : 300);
    }
    usage.failed++;
    } finally { release(); }
  }));
  usage.wall_ms = Date.now() - t0;
  usage.cost_usd = usage.cost_micro_usd / 1e6;
  return { results, usage };
}
