// Gemini (OpenAI-compatible endpoint) request layer shared by eval runners and the demo:
// response cache keyed by the exact request body, key rotation, retries on 429/5xx/transport errors.
// Keys are never logged.
import fs from 'node:fs';
import crypto from 'node:crypto';

export const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hash = body => crypto.createHash('sha256').update(body).digest('hex').slice(0, 24);

// Older dev runners cached the parsed answer instead of the raw response; wrap it so callers see one shape.
function readCached(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const j = JSON.parse(raw);
  if (j?.choices) return j;
  return { choices: [{ message: { content: raw }, finish_reason: 'stop' }], cached_parsed: true };
}

// post(body, validate) -> {ok, status, json, cached}. validate(content) must return truthy for the response
// to be cached and returned as ok; otherwise the request is retried (up to `attempts`).
export function makeGemini({ keys, cacheDirs = [], url = GEMINI_URL, attempts = 6, timeoutMs = 180000, log = () => {} }) {
  if (!keys?.length) throw new Error('No Gemini keys');
  const writeDir = cacheDirs[0];
  if (writeDir) fs.mkdirSync(writeDir, { recursive: true });
  const stats = { sent: 0, cached: 0, ok: 0, failed: 0, http: {} };
  let turn = 0;
  async function post(body, validate = c => Boolean(c)) {
    const h = hash(body);
    for (const d of cacheDirs) {
      const f = `${d}/${h}.json`;
      if (!fs.existsSync(f)) continue;
      const j = readCached(f);
      // Older runners cached some answers that later failed to parse; such entries are ignored and fetched again.
      if (validate(j?.choices?.[0]?.message?.content || '')) { stats.cached++; return { ok: true, status: 200, json: j, cached: true }; }
    }
    for (let a = 0; a < attempts; a++) {
      stats.sent++;
      let r = null, raw = '', j = null;
      try {
        r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(timeoutMs), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + keys[(turn++) % keys.length] }, body });
        raw = await r.text(); try { j = JSON.parse(raw); } catch {}
      } catch { r = null; }
      const status = r ? r.status : 'transport';
      stats.http[status] = (stats.http[status] || 0) + 1;
      const choice = j?.choices?.[0];
      if (r?.ok && choice?.finish_reason !== 'length' && validate(choice?.message?.content || '')) {
        if (writeDir) fs.writeFileSync(`${writeDir}/${h}.json`, raw);
        stats.ok++;
        return { ok: true, status, json: j, cached: false };
      }
      log(`request ${h}: ${r?.ok ? (choice?.finish_reason === 'length' ? 'truncated' : 'invalid') : 'http_' + status}`);
      await sleep(status === 429 ? 20000 : 4000);
    }
    stats.failed++;
    return { ok: false, status: 'failed', json: null, cached: false };
  }
  return { post, stats };
}

export const content = res => res?.json?.choices?.[0]?.message?.content || '';
