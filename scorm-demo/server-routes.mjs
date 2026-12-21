// HTTP routes for SCORM Studio (quiz check), mounted by demo-server.mjs.
//   POST /api/scorm/upload?name=<file.zip>   raw .zip body (application/zip, max 50 MB) -> {upload_id, course_title, language, questions}
//        Rise packages only (scormcontent/runtime-data.js); unzipped safely into a temp dir per upload.
//   POST /api/scorm/check   JSON {source?: upload_id, target?: upload_id, llm?: bool}
//        With source+target: checks the uploaded pair and returns a new report (report_id). Without: the bundled sample course.
//        llm:false = rules only. One run at a time (409 while busy). LLM runs stop at the cumulative budget (402).
//   GET  /api/scorm/report[?id=]          a saved report (default: the bundled sample, id "sample")
//   GET  /api/scorm/decisions?id=         reviewer decisions for a report;  PUT same path, JSON {decisions}
//   GET  /api/scorm/export.csv?id=        report as CSV (UTF-8 BOM) with decisions
//   GET  /api/scorm/export.zip?id=        translated SCORM package with the accepted fixes applied
// The client never passes file paths: uploads and reports are addressed by server-generated ids.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runAndSave, DEFAULTS, OUT_DIR, spentSoFar, BUDGET_USD } from './run.mjs';
import { loadPackage, extractItems, extractPair, languageOf, htmlText } from './extract.mjs';
import { extractZip, zipDir, replaceZipEntry, PackageError, MAX_ZIP_BYTES } from './package.mjs';
import { reportCsv, acceptedFixes, patchRuntimeJs } from './export.mjs';

export const MAX_LLM_ITEMS = Number(process.env.SCORM_MAX_LLM_ITEMS || 150);
const ID = /^(sample|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const UPLOAD_TTL_MS = 24 * 3600e3;

export function scormRoutes({ env = {}, uploadDir = path.join(os.tmpdir(), 'scorm-studio'), outDir = OUT_DIR, sampleReport = DEFAULTS.out } = {}) {
  let running = null;
  const reportsDir = path.join(outDir, 'reports'), decisionsDir = path.join(outDir, 'decisions');
  for (const d of [uploadDir, reportsDir, decisionsDir]) fs.mkdirSync(d, { recursive: true });

  const send = (res, status, value) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(typeof value === 'string' ? value : JSON.stringify(value));
  };
  const fail = (res, status, error, message, extra = {}) => send(res, status, { error, message, ...extra });
  const readBody = async (req, limit) => {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > limit) return null; chunks.push(c); }
    return Buffer.concat(chunks);
  };
  const readJson = async (req, limit) => {
    const b = await readBody(req, limit);
    if (b === null) return { tooBig: true };
    try { return { value: b.length ? JSON.parse(b.toString('utf8')) : {} }; } catch { return { bad: true }; }
  };

  const reportFile = id => id === 'sample' ? sampleReport : path.join(reportsDir, id + '.json');
  const loadReport = id => {
    const f = reportFile(id);
    if (!fs.existsSync(f)) return null;
    const r = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { report_id: id, packages: id === 'sample' ? { source: 'sample', target: 'sample' } : undefined, ...r };
  };
  const decisionsFile = id => path.join(decisionsDir, id + '.json');
  const loadDecisions = id => { try { return JSON.parse(fs.readFileSync(decisionsFile(id), 'utf8')); } catch { return {}; } };
  const uploadMeta = id => { try { return JSON.parse(fs.readFileSync(path.join(uploadDir, id, 'meta.json'), 'utf8')); } catch { return null; } };
  const pkgDir = id => {
    if (id === 'sample') return { src: DEFAULTS.src, tgt: DEFAULTS.tgt };
    const m = uploadMeta(id);
    return m ? path.join(uploadDir, id, 'pkg', m.root) : null;
  };
  const cleanup = () => {
    for (const e of fs.readdirSync(uploadDir, { withFileTypes: true })) {
      if (!e.isDirectory() || !ID.test(e.name)) continue;
      const p = path.join(uploadDir, e.name);
      try { if (Date.now() - fs.statSync(p).mtimeMs > UPLOAD_TTL_MS) fs.rmSync(p, { recursive: true, force: true }); } catch {}
    }
  };

  async function upload(req, res, url) {
    const len = Number(req.headers['content-length'] || 0);
    if (len > MAX_ZIP_BYTES) { res.setHeader('Connection', 'close'); fail(res, 413, 'too_large', `The file is larger than ${MAX_ZIP_BYTES / 1024 / 1024} MB.`); req.resume(); return; }
    cleanup();
    const id = crypto.randomUUID();
    const dir = path.join(uploadDir, id);
    fs.mkdirSync(dir, { recursive: true });
    const zip = path.join(dir, 'upload.zip');
    const out = fs.createWriteStream(zip);
    let size = 0, tooBig = false;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_ZIP_BYTES) { tooBig = true; break; }
      if (!out.write(c)) await new Promise(r => out.once('drain', r));
    }
    await new Promise(r => out.end(r));
    const drop = () => fs.rmSync(dir, { recursive: true, force: true });
    if (tooBig) { drop(); res.setHeader('Connection', 'close'); fail(res, 413, 'too_large', `The file is larger than ${MAX_ZIP_BYTES / 1024 / 1024} MB.`); return; }
    if (!size) { drop(); fail(res, 400, 'empty', 'The upload was empty.'); return; }
    try {
      const info = await extractZip(zip, path.join(dir, 'pkg'));
      const data = loadPackage(info.rootDir);
      const items = extractItems(data);
      if (!items.length) throw new PackageError('no_questions', 'This Rise course has no quiz or knowledge-check questions, so there is nothing to check.');
      const meta = {
        upload_id: id, file_name: String(url.searchParams.get('name') || 'package.zip').slice(0, 200), size,
        root: info.root, runtime_entry: info.runtimeEntry, course_title: htmlText(data.course?.title) || 'Untitled course',
        language: languageOf(data, null), questions: items.length, uploaded_at: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
      send(res, 200, meta);
    } catch (e) {
      drop();
      if (e instanceof PackageError) return fail(res, 400, e.code, e.message);
      fail(res, 400, 'unreadable', 'The course data inside the package could not be read: ' + String(e?.message ?? e).slice(0, 160));
    }
  }

  async function check(req, res) {
    if (running) return fail(res, 409, 'busy', 'Another check is running right now. Try again in a few seconds.');
    const body = await readJson(req, 4096);
    if (body.tooBig) return fail(res, 413, 'payload_too_large', 'Request too large.');
    if (body.bad) return fail(res, 400, 'invalid_json', 'Invalid request.');
    const { source, target } = body.value;
    const useLlm = body.value.llm !== false;
    let src = DEFAULTS.src, tgt = DEFAULTS.tgt, id = 'sample', out = sampleReport, meta = {};
    if (source || target) {
      if (!ID.test(String(source)) || !ID.test(String(target)) || source === 'sample' || target === 'sample') return fail(res, 400, 'bad_upload_id', 'Upload both packages first.');
      const sm = uploadMeta(source), tm = uploadMeta(target);
      if (!sm || !tm) return fail(res, 410, 'upload_expired', 'The uploaded files are no longer on the server. Upload them again.');
      src = pkgDir(source); tgt = pkgDir(target); id = crypto.randomUUID(); out = reportFile(id);
      meta = { report_id: id, packages: { source, target }, files: { source: sm.file_name, target: tm.file_name } };
    } else meta = { report_id: 'sample', packages: { source: 'sample', target: 'sample' } };
    let count;
    try { count = extractPair(src, tgt).pairs.length; }
    catch (e) { return fail(res, 400, 'cannot_pair', 'The two packages do not match question by question: ' + String(e?.message ?? e).slice(0, 200) + '. Upload the original course and its translated export.'); }
    if (useLlm && count > MAX_LLM_ITEMS) return fail(res, 400, 'too_many_for_ai', `This course has ${count} questions; the AI check is limited to ${MAX_LLM_ITEMS} in this demo. Run it with rules only.`);
    if (useLlm && spentSoFar() >= BUDGET_USD) return fail(res, 402, 'budget_reached', 'The AI budget for this demo is used up. Run the check with rules only.', { spent_usd: spentSoFar(), budget_usd: BUDGET_USD });
    try {
      running = runAndSave({ src, tgt, out, useLlm, env, meta });
      const report = await running;
      fs.rmSync(decisionsFile(id), { force: true }); // a re-run of the sample starts a fresh review
      send(res, 200, report);
    } catch (e) {
      fail(res, 500, 'check_failed', 'The check failed: ' + String(e?.message ?? e).slice(0, 200));
    } finally { running = null; }
  }

  async function exportZip(res, report) {
    const fixes = acceptedFixes(report, loadDecisions(report.report_id));
    if (!fixes.length) return fail(res, 400, 'no_accepted_fixes', 'Accept at least one suggested fix first.');
    const tid = report.packages?.target;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scorm-export-'));
    try {
      let base, entry, js;
      if (tid === 'sample') {
        base = path.join(uploadDir, 'sample-target.zip');
        if (!fs.existsSync(base)) await zipDir(DEFAULTS.tgt, base);
        entry = 'scormcontent/runtime-data.js';
        js = fs.readFileSync(path.join(DEFAULTS.tgt, entry), 'utf8');
      } else {
        const m = tid && ID.test(tid) ? uploadMeta(tid) : null;
        if (!m) return fail(res, 410, 'upload_expired', 'The translated package is no longer on the server. Upload both files again to export.');
        base = path.join(uploadDir, tid, 'upload.zip');
        entry = m.runtime_entry;
        js = fs.readFileSync(path.join(uploadDir, tid, 'pkg', entry), 'utf8');
      }
      const patched = patchRuntimeJs(js, fixes);
      const out = path.join(tmp, 'fixed.zip');
      fs.copyFileSync(base, out);
      await replaceZipEntry(out, entry, patched.js);
      const buf = fs.readFileSync(out);
      const name = (report.files?.target ? report.files.target.replace(/\.zip$/i, '') : 'course-' + (report.target_language ?? 'translated')) + '-fixed.zip';
      res.writeHead(200, {
        'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'Content-Length': buf.length,
        'Content-Disposition': `attachment; filename="${name.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'X-Fixes-Applied': String(patched.applied.length), 'X-Fixes-Skipped': String(patched.skipped.length),
        'Access-Control-Expose-Headers': 'X-Fixes-Applied, X-Fixes-Skipped, Content-Disposition',
      });
      res.end(buf);
    } catch (e) {
      fail(res, 500, 'export_failed', 'Could not build the package: ' + String(e?.message ?? e).slice(0, 200));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  return async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/scorm/')) return false;
    const p = url.pathname, id = url.searchParams.get('id') || 'sample';
    try {
      if (p === '/api/scorm/upload' && req.method === 'POST') { await upload(req, res, url); return true; }
      if (p === '/api/scorm/check' && req.method === 'POST') { await check(req, res); return true; }
      if (['/api/scorm/report', '/api/scorm/decisions', '/api/scorm/export.csv', '/api/scorm/export.zip'].includes(p)) {
        if (!ID.test(id)) { fail(res, 400, 'bad_id', 'Unknown report.'); return true; }
        const report = loadReport(id);
        if (!report) { fail(res, 404, 'no_report', id === 'sample' ? 'POST /api/scorm/check first' : 'This report no longer exists.'); return true; }
        if (p === '/api/scorm/report' && req.method === 'GET') { send(res, 200, report); return true; }
        if (p === '/api/scorm/decisions' && req.method === 'GET') { send(res, 200, { report_id: id, decisions: loadDecisions(id) }); return true; }
        if (p === '/api/scorm/decisions' && req.method === 'PUT') {
          const body = await readJson(req, 1024 * 1024);
          if (body.tooBig || body.bad || typeof body.value?.decisions !== 'object' || body.value.decisions === null) { fail(res, 400, 'invalid_json', 'Invalid decisions.'); return true; }
          const known = new Set((report.items ?? []).map(i => String(i.n)));
          const clean = {};
          for (const [k, d] of Object.entries(body.value.decisions)) {
            if (!known.has(k) || !['accepted', 'dismissed'].includes(d?.kind)) continue;
            clean[k] = { kind: d.kind, ...(d.kind === 'accepted' ? { fixes: (Array.isArray(d.fixes) ? d.fixes : []).filter(f => typeof f?.field === 'string' && typeof f?.text === 'string').map(f => ({ field: f.field.slice(0, 40), text: f.text.slice(0, 5000) })) } : {}), at: new Date().toISOString() };
          }
          fs.writeFileSync(decisionsFile(id), JSON.stringify(clean, null, 1));
          send(res, 200, { report_id: id, decisions: clean });
          return true;
        }
        if (p === '/api/scorm/export.csv' && req.method === 'GET') {
          const name = `quiz-check-${(report.course_title || 'course').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'course'}-${report.target_language ?? ''}.csv`;
          res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${name}"` });
          res.end(reportCsv(report, loadDecisions(id)));
          return true;
        }
        if (p === '/api/scorm/export.zip' && req.method === 'GET') { await exportZip(res, report); return true; }
      }
      fail(res, 404, 'not_found', 'Not found.');
    } catch (e) {
      if (!res.headersSent) fail(res, 500, 'server_error', String(e?.message ?? e).slice(0, 200));
    }
    return true;
  };
}
