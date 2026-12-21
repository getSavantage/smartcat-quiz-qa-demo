// Blind solving: the model answers the quiz without seeing the key, in the original and in the translation.
// Python/JS then compares answers with the key. Prompts are written from general principles only.

export const NAIVE = `You are a test-taker who knows NOTHING about the subject of this question.
Pick an answer only from surface cues in the wording: words or word roots shared between the question and one option,
one option matching the question grammatically while others do not, one option differing in form (length, part of speech,
mood, script, added explanation), an explanation in the question that describes one option.
Do not use any knowledge of the subject. If no option stands out by such cues, answer null.
Return only JSON: {"answer": "<option id or null>", "confidence": <0-100>, "cue": "<short reason>"}`;

export const EXPERT = `You are an expert in the subject of this question. Read the question and the options exactly as written
(in whatever language they are) and choose the single best answer according to what the text actually says.
If another option is also defensible as correct given this exact wording, name it in "second".
Return only JSON: {"answer": "<option id>", "confidence": <0-100>, "second": "<option id or null>", "why": "<short reason>"}`;

export function solveMessages(kind, side, { lesson = '' } = {}) {
  const item = {
    ...(kind === 'expert' && lesson ? { course_section: lesson } : {}),
    instructions: side.instructions || undefined,
    question: side.question || side.full_text,
    options: side.options.map(o => ({ id: o.id, text: o.text })),
  };
  return [{ role: 'system', content: kind === 'naive' ? NAIVE : EXPERT }, { role: 'user', content: JSON.stringify(item) }];
}

export function parseSolve(content) {
  try {
    const s = content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1);
    const j = JSON.parse(s);
    const id = v => (v == null || v === 'null' || v === '' ? null : String(v).trim().toUpperCase());
    return { answer: id(j.answer), confidence: Math.max(0, Math.min(100, Number(j.confidence) || 0)), second: id(j.second), note: j.cue || j.why || j.note || '' };
  } catch { return null; }
}

// Turn the four answers into findings. Thresholds are set on dev data only.
export function blindFindings(pair, s, { naiveConf = 60 } = {}) {
  const key = pair.source.options.find(o => o.correct)?.id?.toUpperCase();
  const keyRu = pair.target.options.find(o => o.correct)?.id?.toUpperCase();
  const out = [];
  if (!key || !s) return out;
  const f = (o) => out.push({ item: pair.n, id: pair.id, source: 'blind', ...o });
  const { naiveEn, naiveRu, expertEn, expertRu } = s;
  // 1. Translation made the answer guessable by surface cues.
  if (naiveRu && naiveRu.answer === keyRu && naiveRu.confidence >= naiveConf &&
      !(naiveEn && naiveEn.answer === key && naiveEn.confidence >= naiveConf - 15))
    f({ category: 'giveaway', severity: 'major', rule: 'blind_naive', field: 'question',
        explanation: `Without any subject knowledge the translated question can be answered by wording alone (${naiveRu.note}); the original cannot.`, quote: null });
  // 2. Translation leads an expert to a different answer than the key, while the original does not.
  if (expertEn && expertRu && expertEn.answer === key && expertRu.answer && expertRu.answer !== keyRu)
    f({ category: 'key_changed', severity: 'critical', rule: 'blind_expert', field: 'option_' + expertRu.answer,
        explanation: `Read as written, the translated question points to option ${expertRu.answer}, not the keyed ${keyRu} (${expertRu.note}). The original points to the key.`, quote: null });
  // 3. Translation makes a second option defensible.
  else if (expertRu && expertRu.second && expertRu.second !== keyRu && !(expertEn && expertEn.second))
    f({ category: 'second_correct', severity: 'major', rule: 'blind_second', field: 'option_' + expertRu.second,
        explanation: `In the translation option ${expertRu.second} also reads as correct (${expertRu.note}); in the original it does not.`, quote: null });
  // 4. Even the original points away from the key: possible source error.
  if (expertEn && expertEn.answer && expertEn.answer !== key && expertEn.confidence >= 70)
    f({ category: 'source_error', severity: 'minor', rule: 'blind_source', field: 'question',
        explanation: `Read as written, the ORIGINAL question points to ${expertEn.answer}, not the key ${key} (${expertEn.note}). Check the source.`, quote: null });
  return out;
}
