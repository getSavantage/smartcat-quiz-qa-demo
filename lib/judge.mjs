// Judge stage: for an item the finder marked as serious, decide only whether the problem can mislead a learner.
// The judge does not search for new problems. Written from general principles; no evaluation data in it.

export const JUDGE = `You are the final judge for one translated quiz item (English original -> Russian translation) from an e-learning course.
Another reviewer flagged problems in this item. You do NOT search the whole item for new problems. For each CLAIM you decide
whether it is serious for a learner taking the quiz in Russian.

Input: ORIGINAL and TRANSLATION (instructions, question, options; the keyed option has "correct": true; feedback),
and CLAIMS, each with an index "i", a field, a quote and an explanation.

For each claim:

A. Is it real? Compare the translation with the original by meaning. The quote may be inexact; if the described
   difference exists in the translation, the claim is real. If the reviewer's explanation is wrong but the same field
   has a different real problem, judge that real problem. If nothing is wrong, the claim is not real.
   A claim that the translation creates a word match or other cue is real only if the original does not have the same cue.

B. Source problem? Set source_problem = true if the original already has the same defect. This flag does NOT change
   your decision on seriousness: judge the effect on the learner reading the translation, whatever the origin.

C. Category. A real claim is SERIOUS if it fits at least one of these:
   S1 key_changed: a learner who knows the subject would now pick a different option, or sees two correct options, or none.
   S2 key_given_away: wording now lets a learner pick the key or rule out options without knowing the subject,
      the original gives no such help, and no wrong option has the same cue.
   S3 term_meaning_changed: a subject term, or the name of a concept, step, phase or role the course teaches, is rendered
      by an everyday word or a word from another field, so the item no longer names that concept, even if a learner
      could still guess what was meant. A close synonym used in the same field is NOT this.
      (Invented example: a sailing term for turning the bow through the wind rendered by a Russian everyday verb meaning "to pin up".)
   S4 option_meaning_changed: any option, including a wrong one, now states something different from the original,
      so a wrong option becomes plausible, or an option no longer tests what it was meant to test, even if it is still wrong.
   S5 options_converge: two options now read as the same or nearly the same thing, while the original distinguished them.
   S6 qualifier_lost: a word that distinguishes the key from the other options (only, always, never, before, at least,
      a condition, a scope) is lost, weakened or changed.
   S7 instruction_mismatch: the instruction or the task format confuses the learner, e.g. it asks for a true/false answer
      while the options are not true/false, asks for one answer while several are keyed, or contradicts the question.
   S8 feedback_contradicts_key: feedback says the opposite of the key (e.g. tells a wrong answer it is right) or explains a different answer.

   NOT serious, if none of S1-S8 applies: awkward or unidiomatic wording, grammar or punctuation slips, inconsistent
   choice between established synonyms of the same term, a correct established Russian equivalent even if not the one
   you prefer, style or register, feedback problems that do not contradict the key, formatting.

D. Level for a serious claim:
   critical = S1, S2, or S7 when the learner cannot tell what or how many to answer;
   major = all other serious cases (the learner can be misled or tested on something else, but the key still works).
   If a category fits but you think most learners would still cope, choose "major", not "not serious".

Return only JSON, no other text:
{"claims":[{"i":<index>,"real":true|false,"source_problem":true|false,
            "category":"S1".."S8"|"none","serious":true|false,"level":"critical"|"major"|null,
            "reason_ru":"<1-2 предложения: что изменилось и как это влияет на ученика, или почему не влияет>"}]}
Include every claim exactly once.`;

const side = s => ({
  instructions: s.instructions || undefined,
  question: s.question || s.full_text,
  options: s.options.map(o => ({ id: o.id, text: o.text, ...(o.correct ? { correct: true } : {}) })),
  feedback_correct: s.feedback_correct || undefined,
  feedback_incorrect: s.feedback_incorrect || undefined,
  feedback_after_answer: s.feedback || undefined,
});

export function judgeMessages(item, claims) {
  return [{ role: 'system', content: JUDGE },
    { role: 'user', content: JSON.stringify({ original: side(item.source), translation: side(item.target),
      claims: claims.map((f, i) => ({ i, field: f.field, quote: f.quote || undefined, explanation: f.explanation || f.llm_explanation || '' })) }) }];
}

// Per-claim decisions; the item verdict is computed here. A failed or unparsable answer keeps the flag (judge_error).
export function parseJudge(content, nClaims) {
  const fail = { serious: true, level: 'major', claim: null, source_problem: false, reason_ru: '', judge_error: true, claims: [] };
  try {
    const s = String(content).replace(/```(?:json)?/gi, '');
    const j = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
    if (!Array.isArray(j.claims) || !j.claims.length) return null;
    const cs = j.claims.filter(c => typeof c.serious === 'boolean').map(c => ({
      i: c.i, real: c.real !== false, source_problem: Boolean(c.source_problem), category: c.category ?? 'none',
      serious: c.serious && c.real !== false, level: c.serious && c.real !== false ? (c.level === 'critical' ? 'critical' : 'major') : null,
      reason_ru: String(c.reason_ru ?? '') }));
    if (!cs.length) return null;
    const ser = cs.filter(c => c.serious);
    const top = ser.find(c => c.level === 'critical') || ser[0] || null;
    return { serious: ser.length > 0, level: top?.level ?? null, claim: top?.i ?? null, source_problem: cs.some(c => c.source_problem),
      reason_ru: (top ?? cs[0]).reason_ru, claims: cs, judge_error: nClaims != null && cs.length < nClaims };
  } catch { return null; }
}
export const JUDGE_FAIL = { serious: true, level: 'major', claim: null, source_problem: false, reason_ru: '', judge_error: true, claims: [] };
