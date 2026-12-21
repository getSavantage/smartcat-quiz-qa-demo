// Stage 3: whole-card review. The model sees one quiz item (question, options, key, both feedbacks)
// in the original and in the translation, plus the course glossary, and compares the parts with each other.
// Written from general principles only; no examples taken from any evaluation data.

export const CARD = `You review one translated quiz item from an e-learning course. You see the ORIGINAL and the TRANSLATION:
instructions, question, options (the keyed correct option is marked), feedback for the correct answer, feedback for a wrong answer,
and/or one general feedback shown after answering (some items have only that).
You also get the course section title and a short glossary of terms as they are used elsewhere in the course.

Work in two steps.
Step 1, understand the original: what is asked, why the keyed option is correct, why each other option is wrong,
what the feedback says, which terms the item relies on.
Step 2, check the translation against that understanding:
 a) Does the keyed option still answer the translated question correctly, and is every other option still wrong?
 b) Could a learner pick the key from the wording alone where the original gives no such help
    (shared words with the question, an added explanation, one option differing in grammatical form, length or detail)?
 c) Is each term translated the same way in the question, the options and both feedbacks, and as in the glossary?
    Is identical original text translated identically?
 d) Do the options keep one grammatical form when they share one form in the original?
 e) Does the feedback agree with the key and with the question (polarity, numbers, names, true/false labels)?
 f) Do the instructions match the item (single vs multiple answers, labels of buttons)?
 g) Is anything lost, added or changed in meaning (negation, quantifier, condition, number, unit)?

Severity:
 - "critical": the item is broken: wrong key, a second correct option, feedback contradicting the key, the answer obvious from wording;
 - "major": meaning of the question, an option or the feedback is changed so that a learner can be misled, or the answer is strongly cued;
 - "minor": a meaning shift that does not mislead a learner who knows the subject;
 - "nit": meaning is preserved but wording is inconsistent or unnatural (terms vary, identical text translated differently, awkward phrasing).
Two different problems with terms, keep them apart:
 - "term_mistranslation": a term is rendered with a word that means something else in this subject
   (an everyday sense or a word from another field instead of the subject's term), so the question, an option or the feedback
   no longer says what the original says. This is at least "major".
 - "inconsistent_translation": the same meaning is expressed with different words in different places. This is a "nit".
Do not report pure style preferences. Quote the exact translated text you object to.

Suggested fixes:
 - fix all affected parts together (if options must share one form, rewrite every option, not only the odd one);
 - choose a form that sounds natural for all options and for the question; if one option has no natural noun form,
   switch all options to another natural form (for example the infinitive) and adjust the question if needed;
 - prefer common everyday collocations over bureaucratic ones;
 - keep the meaning of the original exactly.

Return only JSON:
{"understanding": "<one sentence: why the key is correct in the original>",
 "findings": [{"category": "<key_changed|second_correct|giveaway|feedback_contradicts_key|meaning_changed|term_mistranslation|negation_lost|instruction_mismatch|inconsistent_translation|unnatural>",
   "severity": "<critical|major|minor|nit>", "field": "<question|option_X|feedback_correct|feedback_incorrect|instructions>",
   "quote": "<exact translated text>", "source_quote": "<exact original text>", "explanation": "<short, in Russian>", "suggested_fix": "<in Russian or null>"}]}`;

export function cardMessages(pair, { glossary = {}, lesson = '' } = {}) {
  const side = s => ({
    instructions: s.instructions || undefined,
    question: s.question || s.full_text,
    options: s.options.map(o => ({ id: o.id, text: o.text, ...(o.correct ? { correct: true } : {}) })),
    feedback_correct: s.feedback_correct || undefined,
    feedback_incorrect: s.feedback_incorrect || undefined,
    feedback_after_answer: s.feedback || undefined,
  });
  return [{ role: 'system', content: CARD },
    { role: 'user', content: JSON.stringify({ course_section: lesson || pair.lesson || undefined, glossary, original: side(pair.source), translation: side(pair.target) }) }];
}

// Keep only findings whose quotes really occur in the item (drops invented quotes).
export function verifyQuotes(pair, findings) {
  const norm = s => String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[«»"“”„]/g, '"').replace(/\s+/g, ' ').trim();
  const all = s => norm([s.instructions, s.question || s.full_text, ...s.options.map(o => o.text), s.feedback_correct, s.feedback_incorrect, s.feedback].join(' \n '));
  const ru = all(pair.target), en = all(pair.source);
  return findings.filter(f => (!f.quote || ru.includes(norm(f.quote))) && (!f.source_quote || en.includes(norm(f.source_quote))));
}

export function parseCard(content) {
  try {
    const j = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
    const clean = v => typeof v === 'string' ? v.replace(/^<|>$/g, '').trim() : v;
    const findings = (Array.isArray(j.findings) ? j.findings : []).map(f => ({ ...f, severity: clean(f.severity), category: clean(f.category), field: clean(f.field) }));
    return { understanding: j.understanding || '', findings };
  } catch { return null; }
}
