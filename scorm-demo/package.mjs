// SCORM .zip handling for uploads and exports. Node built-ins + the system `unzip` / `zip` binaries (execFile, no shell).
//   inspectZip(file)            -> {entries, root} after safety checks (no traversal, no absolute paths, size caps)
//   extractZip(file, dir)       -> {root} package root dir (the folder that holds scormcontent/runtime-data.js)
//   zipDir(dir, out)            -> zips a package directory (used for the bundled sample, which has no zip)
//   replaceZipEntry(zip, name, content) -> rewrites one entry in place, every other entry is kept as is
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const MAX_ZIP_BYTES = 50 * 1024 * 1024;
export const MAX_UNPACKED_BYTES = 400 * 1024 * 1024;
export const MAX_ENTRIES = 20000;
const RUNTIME = 'scormcontent/runtime-data.js';

export class PackageError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function isZip(file) {
  const fd = fs.openSync(file, 'r');
  try { const b = Buffer.alloc(4); fs.readSync(fd, b, 0, 4, 0); return b.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])); }
  finally { fs.closeSync(fd); }
}

export function unsafeEntry(name) {
  if (!name || name.includes('\0')) return true;
  const n = name.replace(/\\/g, '/');
  if (n.startsWith('/') || /^[A-Za-z]:/.test(n)) return true;
  return n.split('/').some(seg => seg === '..');
}

export async function inspectZip(file) {
  if (!isZip(file)) throw new PackageError('not_zip', 'This file is not a .zip archive. Upload the SCORM package exactly as exported (a .zip file).');
  let listing, totals;
  try {
    listing = (await run('unzip', ['-Z1', file], { maxBuffer: 64 * 1024 * 1024 })).stdout;
    totals = (await run('unzip', ['-Zt', file], { maxBuffer: 1024 * 1024 })).stdout;
  } catch {
    throw new PackageError('bad_zip', 'The .zip archive could not be read. It may be damaged or only partly downloaded.');
  }
  const entries = listing.split('\n').map(s => s.replace(/\r$/, '')).filter(Boolean);
  if (entries.length > MAX_ENTRIES) throw new PackageError('too_many_files', `The archive has ${entries.length} files; the limit is ${MAX_ENTRIES}.`);
  const bad = entries.find(unsafeEntry);
  if (bad) throw new PackageError('unsafe_path', 'The archive contains a file path that points outside the package, so it was rejected.');
  const unpacked = Number(/([\d]+) bytes uncompressed/.exec(totals)?.[1] ?? NaN);
  if (!Number.isFinite(unpacked) || unpacked > MAX_UNPACKED_BYTES) throw new PackageError('too_big', `The unpacked package is larger than ${MAX_UNPACKED_BYTES / 1024 / 1024} MB.`);
  const hits = entries.filter(e => e === RUNTIME || e.endsWith('/' + RUNTIME)).sort((a, b) => a.length - b.length);
  if (!hits.length) throw new PackageError('not_rise', 'This is not an Articulate Rise SCORM package: scormcontent/runtime-data.js was not found. Only Rise course exports are supported.');
  const root = hits[0].slice(0, -RUNTIME.length); // '' or 'Folder/'
  if (root.startsWith('-')) throw new PackageError('unsafe_path', 'Unsupported folder name inside the archive.');
  return { entries, root, unpacked, runtimeEntry: hits[0] };
}

function assertNoLinks(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) throw new PackageError('unsafe_path', 'The archive contains symbolic links, which are not allowed.');
    if (e.isDirectory()) assertNoLinks(p);
  }
}

// Extracts into `dir` (must be empty / new). Returns the package root inside it.
export async function extractZip(file, dir) {
  const info = await inspectZip(file);
  fs.mkdirSync(dir, { recursive: true });
  try { await run('unzip', ['-qq', '-o', file, '-d', dir], { maxBuffer: 16 * 1024 * 1024 }); }
  catch { throw new PackageError('bad_zip', 'The .zip archive could not be unpacked. It may be damaged.'); }
  assertNoLinks(dir);
  const root = path.resolve(dir, info.root);
  if (root !== path.resolve(dir) && !root.startsWith(path.resolve(dir) + path.sep)) throw new PackageError('unsafe_path', 'Unsafe package root.');
  if (!fs.existsSync(path.join(root, RUNTIME))) throw new PackageError('not_rise', 'scormcontent/runtime-data.js was not found after unpacking.');
  return { ...info, rootDir: root };
}

export async function zipDir(dir, out) {
  fs.rmSync(out, { force: true });
  await run('zip', ['-q', '-r', '-X', out, '.', '-x', '*.DS_Store'], { cwd: dir, maxBuffer: 16 * 1024 * 1024 });
  return out;
}

export async function replaceZipEntry(zipFile, entryName, content) {
  if (unsafeEntry(entryName) || entryName.startsWith('-')) throw new PackageError('unsafe_path', 'Unsafe entry name.');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'scorm-stage-'));
  try {
    const f = path.join(stage, entryName);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
    await run('zip', ['-q', '-X', zipFile, entryName], { cwd: stage, maxBuffer: 16 * 1024 * 1024 });
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}
