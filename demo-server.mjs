// Local demo server: the real dashboard + the real live-check handler, without accounts.
// For recording a demo on your own machine only. Not used by Netlify.
//
//   node demo-server.mjs            -> http://localhost:8787
//
// Provider keys are read from DEMO_ENV_FILE (default ~/smartcat-quiz-qa/.env) and stay on this machine.
// The Supabase sign-in and shared rate counter are replaced by a local in-memory cap (DEMO_MAX_CHECKS).
// The Haiku budget (reserve/settle) and the run History are emulated in memory; they reset on restart.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { handler } from './lib/live.mjs';
import { runsHandler } from './lib/runs.mjs';
import { HAIKU_RESERVE, haikuMicroUsd } from './lib/haiku-budget.mjs';
import { scormRoutes } from './scorm-demo/server-routes.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const MAX_CHECKS = Number(process.env.DEMO_MAX_CHECKS || 300);
const envFile = process.env.DEMO_ENV_FILE || path.join(os.homedir(), 'smartcat-quiz-qa/.env');
const MODELS = process.env.DEMO_MODELS || 'anthropic/claude-haiku-5.5';
const HAIKU_CAP = Number(process.env.DEMO_HAIKU_CAP_MICRO_USD || 200000);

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
  QA_HAIKU_PAID_ENABLED: 'true',
  QA_RUNS_HISTORY_ENABLED: 'true',
};

let used = 0, committed = 0;
const holds = new Map(), runs = [];
const SB = 'https://htpcjdwaqzeegftujqdm.supabase.co';
const reply = v => Promise.resolve(new Response(JSON.stringify(v), { status: 200 }));
const io = (url, opts) => {
  const u = String(url);
  if (u.startsWith(SB)) {
    const body = opts?.body ? JSON.parse(opts.body) : null;
    if (u.endsWith('/rpc/claim_quiz_qa_public_guest')) {
      used += 1;
      return reply(used <= MAX_CHECKS ? 'allow' : 'limit');
    }
    if (u.endsWith('/rpc/reserve_quiz_qa_haiku')) {
      if (++used > MAX_CHECKS) return reply({ status: 'limit' });
      if (committed + HAIKU_RESERVE > HAIKU_CAP) return reply({ status: 'budget' });
      committed += HAIKU_RESERVE;
      const id = crypto.randomUUID();
      holds.set(id, { at: Date.now(), charged: null, run: null });
      return reply({ status: 'reserved', id });
    }
    if (u.endsWith('/rpc/settle_quiz_qa_haiku')) {
      const h = holds.get(body.reservation_id);
      if (!h || h.charged !== null) return reply(false);
      h.charged = Math.max(haikuMicroUsd(body.input_tokens, body.output_tokens), body.cost_micro_usd ?? 0);
      committed = Math.min(HAIKU_CAP, committed - HAIKU_RESERVE + h.charged);
      return reply(true);
    }
    if (u.endsWith('/rpc/record_quiz_qa_run')) {
      const hs = body.receipt_ids.map(id => holds.get(id));
      if (hs.some(h => !h || h.run || Date.now() - h.at > 2 * 3600e3)) return reply({ status: 'stale' });
      const run = { id: crypto.randomUUID(), created_at: new Date().toISOString(), model: body.run_model, source_label: body.run_label,
        question_count: hs.length, flagged_count: body.run_results.filter(r => r.verdict !== 'ok').length,
        duration_ms: body.run_duration_ms, cost_micro_usd: hs.reduce((a, h) => a + (h.charged ?? HAIKU_RESERVE), 0), results: body.run_results };
      hs.forEach(h => { h.run = run.id; });
      runs.unshift(run);
      return reply({ status: 'recorded', id: run.id });
    }
    if (u.includes('/rest/v1/quiz_qa_runs?')) {
      const id = /[?&]id=eq\.([0-9a-f-]{36})/.exec(u)?.[1];
      if (id) return reply(runs.filter(r => r.id === id));
      return reply(runs.slice(0, 50).map(({ results, ...r }) => r));
    }
    return Promise.resolve(new Response('null', { status: 503 }));
  }
  return fetch(url, opts);
};
const live = handler({ env, io });
const history = runsHandler({ env, io });
const scorm = scormRoutes({ env: keys }); // SCORM quiz check: GET /api/scorm/report, POST /api/scorm/check

const page = fs.readFileSync(path.join(root, 'site/index.template.html'), 'utf8')
  .replace('__PRIVATE_QA_PUBLIC_KEY__', '""')
  .replace('__PRIVATE_QA_CONNECT_SOURCE__', "'self'")
  .replace('__DASHBOARD_LIVE_PREVIEW__', 'true')
  .replaceAll('__PUBLIC_GUEST_MODE__', 'true');

const types = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (await scorm(req, res, url)) return;
    if (url.pathname === '/api/quiz-live-check' || url.pathname === '/api/quiz-runs') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const headers = { ...req.headers };
      delete headers.origin; // same machine; the handler's origin check expects the public URL
      const r = await (url.pathname === '/api/quiz-runs' ? history : live)(new Request(url, { method: req.method, headers, body: req.method === 'POST' ? body : undefined }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    // ---- Frontend concept pages (owned by the UI work; keep this block self-contained) ----
    // /            Documents tab: the existing editor + a small tab switcher and "Concept" label (injected here, not in the template)
    // /scorm       SCORM Studio tab (site/scorm.html), /assets/* its CSS/JS/fonts, /fixtures/report.sample.json fallback data
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const tabs = fs.readFileSync(path.join(root, 'site/assets/tabs-snippet.html'), 'utf8');
      res.writeHead(200, { 'Content-Type': types['.html'], 'Cache-Control': 'no-store' });
      return res.end(page.replace('</body>', tabs + '</body>'));
    }
    if (url.pathname === '/scorm' || url.pathname === '/scorm.html' || url.pathname.startsWith('/assets/') || url.pathname === '/fixtures/report.sample.json') {
      const ui = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.ttf': 'font/ttf', '.json': 'application/json' };
      const base = url.pathname.startsWith('/fixtures/') ? path.join(root, 'scorm-demo') : path.join(root, 'site');
      const f = url.pathname.startsWith('/scorm') ? path.join(base, 'scorm.html') : path.normalize(path.join(base, url.pathname));
      if (f.startsWith(base + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        res.writeHead(200, { 'Content-Type': ui[path.extname(f)] || types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        return res.end(fs.readFileSync(f));
      }
    }
    // ---- end frontend concept pages ----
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
  console.log(`Demo: http://localhost:${PORT}  models: ${MODELS}  keys loaded: ${Object.keys(keys).length}  check cap: ${MAX_CHECKS}  Haiku budget: ${HAIKU_CAP} micro-USD (in memory)`);
});
