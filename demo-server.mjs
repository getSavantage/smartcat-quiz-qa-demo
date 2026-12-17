// Local demo server: the real dashboard + the real live-check handler, without accounts.
// For recording a demo on your own machine only. Not used by Netlify.
//
//   node demo-server.mjs            -> http://localhost:8787
//
// Provider keys are read from DEMO_ENV_FILE (default ~/smartcat-quiz-qa/.env) and stay on this machine.
// The Supabase sign-in and shared rate counter are replaced by a local in-memory cap (DEMO_MAX_CHECKS).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handler } from './lib/live.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const MAX_CHECKS = Number(process.env.DEMO_MAX_CHECKS || 300);
const envFile = process.env.DEMO_ENV_FILE || path.join(os.homedir(), 'smartcat-quiz-qa/.env');
const MODELS = process.env.DEMO_MODELS || 'anthropic/claude-haiku-5.5,openai/gpt-oss-120b,qwen/qwen3.8-27b';

const keys = {};
for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+_API_KEY_[12])=(.*)$/.exec(line.trim());
  if (m && m[2].trim()) keys[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
}
const env = {
  ...keys,
  QA_LIVE_ENABLED: 'true',
  QA_PUBLIC_GUEST_ENABLED: 'true',
  QA_PUBLIC_GUEST_RPC_SECRET: '0'.repeat(64),
  QA_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local_demo_placeholder_000',
  QA_CONFIRMED_FREE_MODELS: MODELS,
};

let used = 0;
const SB = 'https://htpcjdwaqzeegftujqdm.supabase.co';
const io = (url, opts) => {
  if (String(url).startsWith(SB)) {
    if (String(url).endsWith('/rpc/claim_quiz_qa_public_guest')) {
      used += 1;
      return Promise.resolve(new Response(JSON.stringify(used <= MAX_CHECKS ? 'allow' : 'limit'), { status: 200 }));
    }
    return Promise.resolve(new Response('null', { status: 503 }));
  }
  return fetch(url, opts);
};
const live = handler({ env, io });

const page = fs.readFileSync(path.join(root, 'site/index.template.html'), 'utf8')
  .replace('__PRIVATE_QA_PUBLIC_KEY__', '""')
  .replace('__PRIVATE_QA_CONNECT_SOURCE__', "'self'")
  .replace('__DASHBOARD_LIVE_PREVIEW__', 'true')
  .replaceAll('__PUBLIC_GUEST_MODE__', 'true');

const types = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/api/quiz-live-check') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const headers = { ...req.headers };
      delete headers.origin; // same machine; the handler's origin check expects the public URL
      const r = await live(new Request(url, { method: req.method, headers, body: req.method === 'POST' ? body : undefined }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': types['.html'], 'Cache-Control': 'no-store' });
      return res.end(page);
    }
    const file = path.normalize(path.join(root, 'site', url.pathname));
    if (file.startsWith(path.join(root, 'site', 'examples')) && fs.existsSync(file)) {
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      return res.end(fs.readFileSync(file));
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    res.writeHead(500); res.end('error');
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Demo: http://localhost:${PORT}  models: ${MODELS}  keys loaded: ${Object.keys(keys).length}  check cap: ${MAX_CHECKS}`);
});
