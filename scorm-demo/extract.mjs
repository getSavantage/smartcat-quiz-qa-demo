// Extract quiz items from an Articulate Rise SCORM package and pair source with translation.
//
//   node scorm-demo/extract.mjs <pkg_dir> [<target_pkg_dir>]   -> prints JSON
//
// Rise stores the course in <pkg>/scormcontent/runtime-data.js as __jsonp("runtime-data.js","<base64 JSON>").
// Quiz lessons: lesson.type === 'quiz', lesson.items[] are questions.
// Knowledge checks: lesson.type === 'blocks', lesson.items[] are blocks, block.items[] with `answers` are questions.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function decodeRuntimeData(js) {
  const m = /__jsonp\(\s*"runtime-data\.js"\s*,\s*"([A-Za-z0-9+/=\s]+)"\s*\)/.exec(js);
  if (!m) throw new Error('runtime-data.js: __jsonp payload not found');
  return JSON.parse(Buffer.from(m[1].replace(/\s+/g, ''), 'base64').toString('utf8'));
}

export function loadPackage(dir) {
  const file = path.join(dir, 'scormcontent', 'runtime-data.js');
  return decodeRuntimeData(fs.readFileSync(file, 'utf8'));
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
export function htmlText(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h\d)>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
      return ENT[e.toLowerCase()] ?? all;
    })
    .replace(/[\u00a0\s]+/g, ' ')
    .trim();
}

// Split "Instructions: ..." off the question. The marker may lead (instruction = first sentence after it)
// or trail (instruction = everything after it).
const MARK = /(Instructions?|Инструкци[яи])\s*:\s*/i;
export function splitInstructions(text) {
  const t = String(text ?? '').trim();
  const m = MARK.exec(t);
  if (!m) return { question: t, instructions: '' };
  const before = t.slice(0, m.index).trim(), after = t.slice(m.index + m[0].length);
  // "(Instructions: ... ) question": the instruction is the bracketed part, the question follows it.
  if (/^[(\[]$/.test(before)) {
    const close = after.indexOf(before === '(' ? ')' : ']');
    if (close >= 0) return { instructions: after.slice(0, close).trim(), question: after.slice(close + 1).trim() };
  }
  if (before) return { question: before, instructions: after.trim() };
  const end = /[.!?](\s+|$)/.exec(after);
  if (!end) return { question: after.trim(), instructions: '' };
  return { instructions: after.slice(0, end.index + 1).trim(), question: after.slice(end.index + end[0].length).trim() };
}

export function lessonQuestions(lesson) {
  if (lesson.type === 'quiz') return (lesson.items ?? []).filter(x => Array.isArray(x?.answers));
  return (lesson.items ?? []).flatMap(b => (b.items ?? []).filter(x => Array.isArray(x?.answers)));
}

export function extractItems(data) {
  const out = [];
  for (const lesson of data.course?.lessons ?? []) {
    for (const q of lessonQuestions(lesson)) {
      const full = htmlText(q.title);
      const { question, instructions } = splitInstructions(full);
      const corrects = new Set([...(q.corrects ?? []), ...(q.correct ? [q.correct] : [])]);
      const options = q.answers.map((a, i) => ({
        id: String.fromCharCode(65 + i),
        rise_id: a.id,
        text: htmlText(a.title),
        correct: a.correct === true || corrects.has(a.id),
        ...(htmlText(a.feedback) ? { feedback: htmlText(a.feedback) } : {}),
      }));
      out.push({
        n: out.length + 1,
        rise_id: q.id,
        lesson_id: lesson.id,
        lesson: htmlText(lesson.title),
        lesson_type: lesson.type,
        interaction: q.type, // MULTIPLE_CHOICE = single answer, MULTIPLE_RESPONSE = several
        full_text: full,
        question,
        instructions,
        options,
        feedback: htmlText(q.feedback),
        feedback_correct: htmlText(q.feedbackCorrect),
        feedback_incorrect: htmlText(q.feedbackIncorrect),
      });
    }
  }
  return out;
}

export function languageOf(data, fallback) {
  return data.labelSet?.iso639Code || fallback;
}

// Pair by Rise item id (Smartcat keeps ids); fall back to order if ids do not match.
export function pairItems(src, tgt) {
  const byId = new Map(tgt.map(x => [x.rise_id, x]));
  const idsMatch = src.every(x => byId.has(x.rise_id));
  if (!idsMatch && src.length !== tgt.length) throw new Error(`cannot pair: ${src.length} source vs ${tgt.length} target items and ids differ`);
  return src.map((s, i) => {
    const t = idsMatch ? byId.get(s.rise_id) : tgt[i];
    if (t.options.length !== s.options.length) throw new Error(`item ${s.n}: option count differs (${s.options.length} vs ${t.options.length})`);
    return { n: s.n, id: String(s.n), rise_id: s.rise_id, lesson: s.lesson, lesson_target: t.lesson, paired_by: idsMatch ? 'id' : 'order', source: s, target: t };
  });
}

export function extractPair(srcDir, tgtDir) {
  const sd = loadPackage(srcDir), td = loadPackage(tgtDir);
  return {
    source_language: languageOf(sd, 'en'),
    target_language: languageOf(td, 'xx'),
    course_title: htmlText(sd.course?.title),
    pairs: pairItems(extractItems(sd), extractItems(td)),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [a, b] = process.argv.slice(2);
  if (!a) { console.error('usage: node scorm-demo/extract.mjs <pkg_dir> [<target_pkg_dir>]'); process.exit(2); }
  console.log(JSON.stringify(b ? extractPair(a, b) : extractItems(loadPackage(a)), null, 1));
}
