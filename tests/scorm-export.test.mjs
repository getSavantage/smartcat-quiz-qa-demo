import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { extractPair, extractItems, decodeRuntimeData } from '../scorm-demo/extract.mjs';
import { extractZip, inspectZip, zipDir, replaceZipEntry, unsafeEntry } from '../scorm-demo/package.mjs';
import { patchRuntimeJs, acceptedFixes, reportCsv } from '../scorm-demo/export.mjs';
import { scormRoutes } from '../scorm-demo/server-routes.mjs';

const data = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scorm-demo', 'data');
const EN = path.join(data, 'en_pkg'), RU = path.join(data, 'ru_pkg');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'scorm-test-'));
const keys = pairs => pairs.map(p => p.target.options.map(o => o.correct));

// Minimal stored (uncompressed) zip writer, to craft hostile archives.
function makeZip(entries) {
  const locals = [], centrals = []; let offset = 0;
  for (const [name, text] of entries) {
    const n = Buffer.from(name), d = Buffer.from(text), crc = zlib.crc32(d);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(d.length, 18); lh.writeUInt32LE(d.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(d.length, 20); ch.writeUInt32LE(d.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, d); centrals.push(ch, n); offset += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('rejects unsafe or non-Rise archives with a clear error', async () => {
  const dir = tmp();
  assert.ok(unsafeEntry('../evil.js') && unsafeEntry('/etc/passwd') && unsafeEntry('a/../../b') && unsafeEntry('C:/x') && !unsafeEntry('course/scormcontent/runtime-data.js'));
  const evil = path.join(dir, 'evil.zip');
  fs.writeFileSync(evil, makeZip([['scormcontent/runtime-data.js', 'x'], ['../../escape.txt', 'boom']]));
  await assert.rejects(inspectZip(evil), e => e.code === 'unsafe_path');
  const notRise = path.join(dir, 'other.zip');
  fs.writeFileSync(notRise, makeZip([['imsmanifest.xml', '<manifest/>'], ['story_content/data.js', '1']]));
  await assert.rejects(inspectZip(notRise), e => e.code === 'not_rise' && /Articulate Rise/.test(e.message));
  const txt = path.join(dir, 'a.zip'); fs.writeFileSync(txt, 'hello');
  await assert.rejects(inspectZip(txt), e => e.code === 'not_zip');
  assert.equal(fs.existsSync(path.join(os.tmpdir(), 'escape.txt')), false);
});

test('accepted fixes round-trip into a fixed SCORM zip; answer keys unchanged', async () => {
  const dir = tmp();
  const zip = await zipDir(RU, path.join(dir, 'ru.zip'));
  const orig = extractPair(EN, RU);
  const p1 = orig.pairs[0], p2 = orig.pairs[1];
  const fixes = [
    { item: 1, rise_id: p1.target.rise_id, field: 'question', text: 'Местные органы власти реагируют на происшествия и при необходимости запрашивают помощь у штата.' },
    { item: 1, rise_id: p1.target.rise_id, field: 'option_A', text: 'Верно' },
    { item: 2, rise_id: p2.target.rise_id, field: 'feedback', text: 'Верно! <проверено> & готово' },
  ];
  const js = fs.readFileSync(path.join(RU, 'scormcontent/runtime-data.js'), 'utf8');
  const patched = patchRuntimeJs(js, fixes);
  assert.equal(patched.applied.length, 3, JSON.stringify(patched.skipped));
  assert.ok(patched.js.startsWith('__jsonp("runtime-data.js","') && patched.js.endsWith(js.slice(js.lastIndexOf('"'))));
  assert.deepEqual(patchRuntimeJs(js, []).js, js, 'no fixes = byte-identical file');
  await replaceZipEntry(zip, 'scormcontent/runtime-data.js', patched.js);

  const out = path.join(dir, 'x');
  const { rootDir } = await extractZip(zip, out);
  const after = extractPair(EN, rootDir);
  const a1 = after.pairs[0].target, a2 = after.pairs[1].target;
  assert.equal(a1.question, fixes[0].text);
  assert.equal(a1.instructions, p1.target.instructions, 'instructions kept');
  assert.equal(a1.options[0].text, 'Верно');
  assert.equal(a2.feedback_correct, fixes[2].text);
  assert.deepEqual(keys(after.pairs), keys(orig.pairs), 'answer keys unchanged');
  assert.equal(after.pairs.length, orig.pairs.length);
  // everything else untouched
  for (let i = 2; i < orig.pairs.length; i++) assert.deepEqual(after.pairs[i].target, orig.pairs[i].target);
  assert.equal(fs.readdirSync(rootDir).sort().join(), fs.readdirSync(RU).filter(f => f !== '.DS_Store').sort().join());
});

test('CSV has BOM, header and decisions; acceptedFixes uses edited text', () => {
  const report = { source_language: 'en', target_language: 'ru', items: [
    { n: 1, lesson: 'L', source: { full_text: 'Q, "one"' }, target: { full_text: 'В1', rise_id: 'r1', n: 1 },
      findings: [{ severity: 'critical', category: 'negation_change', explanation: 'Negated.', back_translation: 'BT', suggested_fix: 'fix', suggested_fix_field: 'question', field: 'question' }] },
    { n: 2, lesson: 'L', source: { full_text: 'Q2' }, target: { full_text: 'В2' }, findings: [{ severity: 'minor', category: 'other', explanation: '=cmd' }] },
  ], course_findings: [{ severity: 'major', category: 'term_inconsistency', items: [1, 2], explanation: 'Terms.' }] };
  const dec = { 1: { kind: 'accepted', fixes: [{ field: 'question', text: 'исправлено' }] }, 2: { kind: 'dismissed' } };
  const csv = reportCsv(report, dec);
  assert.ok(csv.startsWith('\uFEFFItem,Lesson,Question EN,Question RU,Severity,Category,Explanation,Back-translation,Suggested fix,Decision\r\n'));
  assert.match(csv, /1,L,"Q, ""one""",В1,critical,negation_change,Negated\.,BT,исправлено,Fix accepted/);
  assert.match(csv, /"'=cmd"/, 'formula-looking cells are neutralised');
  assert.match(csv, /Dismissed/);
  assert.match(csv, /Course: 1 2/);
  assert.deepEqual(acceptedFixes(report, dec), [{ item: 1, rise_id: 'r1', target_n: 1, field: 'question', text: 'исправлено' }]);
});

test('HTTP: upload two zips, rules-only check, decisions, CSV and fixed zip export', async () => {
  const dir = tmp();
  const en = await zipDir(EN, path.join(dir, 'en.zip')), ru = await zipDir(RU, path.join(dir, 'ru.zip'));
  const routes = scormRoutes({ uploadDir: path.join(dir, 'up'), outDir: path.join(dir, 'out'), sampleReport: path.join(dir, 'out', 'none.json') });
  const server = http.createServer(async (req, res) => { if (!(await routes(req, res, new URL(req.url, 'http://x')))) { res.writeHead(404); res.end(); } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/scorm`;
  try {
    const up = async (f, name) => (await fetch(`${base}/upload?name=${name}`, { method: 'POST', body: fs.readFileSync(f), headers: { 'Content-Type': 'application/zip' } }));
    const bad = await up(path.join(dir, 'en.zip'), 'x.zip').then(() => fetch(`${base}/upload`, { method: 'POST', body: 'not a zip' }));
    assert.equal(bad.status, 400); assert.equal((await bad.json()).error, 'not_zip');
    const s = await (await up(en, 'en.zip')).json(), t = await (await up(ru, 'ru.zip')).json();
    assert.equal(s.language, 'en'); assert.equal(t.language, 'ru'); assert.equal(t.questions, 38);
    const rep = await (await fetch(`${base}/check`, { method: 'POST', body: JSON.stringify({ source: s.upload_id, target: t.upload_id, llm: false }) })).json();
    assert.match(rep.report_id, /^[0-9a-f-]{36}$/); assert.equal(rep.model, null); assert.equal(rep.items.length, 38);
    const withFix = rep.items.filter(i => i.findings.some(f => f.suggested_fix)).slice(0, 2);
    const decisions = Object.fromEntries(withFix.map(i => { const f = i.findings.find(x => x.suggested_fix); return [i.n, { kind: 'accepted', fixes: [{ field: f.suggested_fix_field, text: f.suggested_fix }] }]; }));
    const zipNoFix = await fetch(`${base}/export.zip?id=${rep.report_id}`);
    assert.equal(zipNoFix.status, 400);
    const put = await fetch(`${base}/decisions?id=${rep.report_id}`, { method: 'PUT', body: JSON.stringify({ decisions }) });
    assert.equal(put.status, 200);
    const csv = await (await fetch(`${base}/export.csv?id=${rep.report_id}`)).text();
    assert.ok(csv.startsWith('Item,') || csv.startsWith('\uFEFFItem,'));
    if (withFix.length) {
      const z = await fetch(`${base}/export.zip?id=${rep.report_id}`);
      assert.equal(z.status, 200, await z.clone().text().catch(() => ''));
      assert.equal(z.headers.get('x-fixes-applied'), String(withFix.length));
      const f = path.join(dir, 'fixed.zip'); fs.writeFileSync(f, Buffer.from(await z.arrayBuffer()));
      const { rootDir } = await extractZip(f, path.join(dir, 'fixed'));
      const after = extractPair(EN, rootDir), before = extractPair(EN, RU);
      assert.deepEqual(keys(after.pairs), keys(before.pairs));
      assert.match(csv, /Fix accepted/);
    }
  } finally { server.close(); }
});
