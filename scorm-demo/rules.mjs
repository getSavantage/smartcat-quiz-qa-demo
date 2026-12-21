// Deterministic checks (no AI) for translated quiz items. Language-specific bits are for EN -> RU.
// Item-level checks return findings for one pair; course-level checks look across all pairs.
// Every finding: {item, scope, category, severity, source:'rule', rule, explanation, field?, quote?, suggested_fix?}

const norm = s => String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[«»"“”„'’.,:;!?()\[\]\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
const fieldLabel = f => f === 'question' ? 'question' : f === 'instructions' ? 'instructions' : f === 'feedback' ? 'feedback' : 'option ' + f.slice(-1);
const sideText = (side, field) => field === 'question' ? side.question : field === 'instructions' ? side.instructions
  : field === 'feedback' ? (side.feedback_correct || side.feedback) : side.options.find(o => 'option_' + o.id === field)?.text;
const finding = (pair, o) => ({ item: pair.n, scope: 'item', source: 'rule', ...o });

// ---------- 1. Instruction vs interaction ----------
const SELECT_ALL = /(all that apply|select all|choose all|check all|все подходящ|все верн|все правильн|несколько (вариантов|ответов))/i;
const SELECT_ONE = /(select one|choose one|one answer|the correct answer|click on true or false|select true or false|один (вариант|ответ)|правильный (ответ|вариант)|«[^»]+» или «[^»]+»)/i;
export function instructionMode(text) {
  if (SELECT_ALL.test(text)) return 'multiple';
  if (SELECT_ONE.test(text)) return 'single';
  return null;
}
function interactionMode(side) {
  const n = side.options.filter(o => o.correct).length;
  if (side.interaction === 'MULTIPLE_RESPONSE') return 'multiple';
  return n > 1 ? 'multiple' : 'single';
}
export function checkInstruction(pair) {
  const src = pair.source, tgt = pair.target;
  const actual = interactionMode(tgt);
  const sMode = instructionMode(src.instructions || src.full_text), tMode = instructionMode(tgt.instructions || tgt.full_text);
  const out = [];
  if (sMode && sMode !== interactionMode(src)) {
    out.push(finding(pair, { category: 'source_error', severity: 'major', rule: 'instruction_vs_interaction', field: 'instructions', lang: 'source',
      explanation: `The original instruction says to select ${sMode === 'multiple' ? 'all that apply' : 'one answer'}, but the question is a ${actual === 'multiple' ? 'multiple-response' : 'single-answer'} interaction with ${src.options.filter(o => o.correct).length} correct option(s). The translation copies the original; fix the source first.`,
      quote: src.instructions, suggested_fix: null }));
  }
  if (tMode && tMode !== actual && tMode !== sMode) {
    out.push(finding(pair, { category: 'instruction_mismatch', severity: 'major', rule: 'instruction_vs_interaction', field: 'instructions',
      explanation: `The translated instruction tells learners to ${tMode === 'multiple' ? 'select all answers that apply' : 'select one answer'}, but the question accepts ${actual === 'multiple' ? 'several answers' : 'exactly one answer'} (the original instruction says "${src.instructions}"). Learners following the translation will answer wrongly.`,
      quote: tgt.instructions,
      suggested_fix: actual === 'single' ? tgt.instructions.replace(/выберите все подходящие (ответы|варианты)/i, 'выберите один ответ') : null }));
  }
  return out;
}

// ---------- 2. Duplicate options ----------
export function checkDuplicates(pair) {
  const seen = new Map(), out = [];
  pair.target.options.forEach((o, i) => {
    const k = norm(o.text);
    if (!k) return;
    if (seen.has(k)) {
      const j = seen.get(k), a = pair.target.options[j], sa = pair.source.options[j], sb = pair.source.options[i];
      if (norm(sa.text) === norm(sb.text)) return; // duplicate in the source too
      const keyInvolved = a.correct || o.correct;
      out.push(finding(pair, { category: 'duplicate_options', severity: 'critical', rule: 'duplicate_options', field: 'option_' + o.id,
        explanation: `Options ${a.id} and ${o.id} have identical translations ("${o.text}"), while the originals differ ("${sa.text}" vs "${sb.text}").${keyInvolved ? ' One of them is the keyed answer, so the item now has two identical answers and cannot be answered reliably.' : ''}`,
        quote: o.text, suggested_fix: null }));
    } else seen.set(k, i);
  });
  return out;
}

// ---------- 3. Translator alternatives left in text ----------
const ALT = /\(\s*(или|либо|or|alt\.?|вариант)\s*:[^)]*\)|\s\/\s(?=[А-ЯЁа-яё])/i;
export function checkAlternatives(pair) {
  const out = [];
  const fields = [['question', pair.target.question], ...pair.target.options.map(o => ['option_' + o.id, o.text, o])];
  for (const [f, text, opt] of fields) {
    const m = ALT.exec(text ?? '');
    if (!m) continue;
    const srcText = sideText(pair.source, f) ?? '';
    if (ALT.test(srcText)) continue;
    const onKey = opt?.correct;
    out.push(finding(pair, { category: onKey ? 'giveaway' : 'translator_alternative', severity: onKey ? 'critical' : 'major', rule: 'translator_alternative', field: f,
      explanation: `The translation of ${fieldLabel(f)} still contains a translator's alternative ("${m[0].trim()}"), which the original does not have.${onKey ? ' It is on the keyed answer only, making it longer and visibly different from the distractors: a giveaway.' : ' Learners see two competing translations in one option.'}`,
      quote: m[0].trim(),
      suggested_fix: text.replace(/\s*\(\s*(или|либо|or|alt\.?|вариант)\s*:[^)]*\)/i, '').trim() }));
  }
  return out;
}

// ---------- 4. Numbers changed ----------
// 12-hour clock times ("6 p.m.", "10:30 a.m.") are normalized to 24-hour form before numbers are compared.
const to24 = s => String(s ?? '').replace(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\.?(?![a-z])/gi, (m, h, mm, ap) => { let x = Number(h) % 12; if (ap.toLowerCase() === 'p') x += 12; return `${x}:${mm ?? '00'}`; });
const nums = s => (to24(s).match(/\d+(?:[.,]\d+)?/g) ?? []).map(x => x.replace(',', '.').replace(/^0+(?=\d)/, ''));
const sameMultiset = (a, b) => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');
export function checkNumbers(pair) {
  const out = [];
  const fields = ['question', ...pair.source.options.map(o => 'option_' + o.id)];
  for (const f of fields) {
    const s = nums(sideText(pair.source, f)), t = nums(sideText(pair.target, f));
    if (!s.length && !t.length) continue;
    if (sameMultiset(s, t)) continue;
    const opt = pair.target.options.find(o => 'option_' + o.id === f);
    const missing = [...new Set(s.filter(x => !t.includes(x)))], added = [...new Set(t.filter(x => !s.includes(x)))];
    let fix = null;
    if (missing.length === 1 && added.length === 1) fix = sideText(pair.target, f).split(added[0]).join(missing[0]);
    // Only numbers added (e.g. a unit conversion in brackets) while every original number is kept: a minor addition.
    const onlyAdded = !missing.length && added.length > 0;
    out.push(finding(pair, { category: 'number_change', severity: onlyAdded ? 'minor' : opt?.correct ? 'critical' : 'major', rule: 'number_mismatch', field: f,
      explanation: `Numbers in ${fieldLabel(f)} differ: original has [${s.join(', ') || 'none'}], translation has [${t.join(', ') || 'none'}].${opt?.correct ? ' This is the keyed answer, so the "correct" option now states a wrong fact.' : ''}`,
      quote: added[0] ?? null, suggested_fix: fix }));
  }
  return out;
}

// ---------- 5. Word-match giveaway (port of the MVP browser rule, generalized to N options) ----------
const ECHO_STOP = new Set(`the a an of to in on for and or not is are be by with what which who when how why that this from as at it its your you their they does do should most best following true false all none both neither nor than other
что какой какая какие каких какое каким какую кто когда как почему это этот эта эти для при над под без или не ни из от до по на в во с со к ко о об у же ли бы является являются наиболее более всего следующих следующее следующий следует нужно должен должна должны можно также ваш ваша ваше ваши свой своя свои его ее их все всех`.split(/\s+/));
// Russian counterparts of excluded English function words (which, true/false, correct/incorrect), matched by stem.
const ECHO_STEM_STOP = new Set(['котор', 'истин', 'ложь', 'ложны', 'ложно', 'ложна', 'ложно', 'верно', 'верны', 'верна', 'невер', 'правд']);
function echoStems(t) {
  const out = new Map();
  for (const w of String(t ?? '').match(/[A-Za-zА-Яа-яЁё0-9][A-Za-zА-Яа-яЁё0-9-]*/g) ?? []) {
    const l = w.toLowerCase().replace(/ё/g, 'е'); if (ECHO_STOP.has(l) || l.length < 3) continue;
    const k = l.length >= 5 ? l.slice(0, 5) : l; if (ECHO_STEM_STOP.has(k)) continue; if (!out.has(k)) out.set(k, []); out.get(k).push(w);
  }
  return out;
}
function echoOf(side) {
  const key = side.options.findIndex(o => o.correct);
  if (key < 0 || side.options.filter(o => o.correct).length !== 1) return null;
  const q = echoStems(side.question), k = echoStems(side.options[key].text), others = new Set();
  side.options.forEach((o, i) => { if (i !== key) for (const x of echoStems(o.text).keys()) others.add(x); });
  const out = new Map(); for (const [x, ws] of q) if (k.has(x) && !others.has(x)) out.set(x, [...ws, ...k.get(x)]);
  return out;
}
export function checkEcho(pair) {
  const ru = echoOf(pair.target), en = echoOf(pair.source);
  if (!ru || !en) return [];
  const fresh = [...ru.keys()].filter(x => !(/^[\x00-\x7f]+$/.test(x) && en.has(x)));
  if (!fresh.length || ru.size <= en.size) return [];
  const words = [...new Set(fresh.flatMap(x => ru.get(x)))].sort((a, b) => b.length - a.length);
  const key = pair.target.options.find(o => o.correct);
  return [finding(pair, { category: 'giveaway', severity: 'major', rule: 'word_match', field: 'question',
    explanation: `The translated question shares words (${words.map(w => '"' + w + '"').join(', ')}) only with the keyed answer ${key.id}; the original question has no such match. Learners can pick the answer by matching words. Rule hint: confirm.`,
    quote: words[0], suggested_fix: null })];
}

// ---------- 6. Negation count changed ----------
const NEG_EN = /\b(not|never|no|none|except|cannot|neither|nor)\b|n't\b/gi;
const NEG_RU = /(?<![а-яё])(не|ни|нет|кроме|никогда|нельзя|ничего|никто)(?![а-яё])/gi;
// Comparative bounds ("не позднее" = "no later than") are not polarity; drop them before counting.
const RU_BOUNDS = /(?<![а-яё])не\s+(позднее|позже|ранее|раньше|менее|меньше|более|больше|только)(?![а-яё])/gi;
const negCount = (s, re) => (String(s ?? '').replace(RU_BOUNDS, ' ').match(re) ?? []).length;
export function checkNegation(pair) {
  const out = [];
  for (const f of ['question', ...pair.source.options.map(o => 'option_' + o.id)]) {
    const s = negCount(sideText(pair.source, f), NEG_EN), t = negCount(sideText(pair.target, f), NEG_RU);
    if (s === t) continue;
    const tf = isTrueFalse(pair.source);
    out.push(finding(pair, { category: 'negation_change', severity: 'major', rule: 'negation_count', field: f,
      explanation: `Possible polarity change in ${fieldLabel(f)}: the original has ${s} negation word(s), the translation has ${t}.${tf && f === 'question' ? ' In a True/False item a flipped statement inverts the correct answer.' : ''} Rule hint: confirm with the back-translation.`,
      quote: null, suggested_fix: null }));
  }
  return out;
}

// ---------- 7. Grammar cue: options mix infinitive and imperative ----------
const firstWord = s => (String(s ?? '').trim().match(/^[А-Яа-яЁё-]+/) ?? [''])[0].toLowerCase();
export function verbMood(w) {
  if (/(ите|йте|ьте)(сь)?$/.test(w)) return 'imperative';
  if (/(ать|ять|еть|ить|оть|уть|ыть|ти|чь)(ся)?$/.test(w)) return 'infinitive';
  return null;
}
export function checkGrammarCue(pair) {
  const moods = pair.target.options.map(o => verbMood(firstWord(o.text)));
  if (moods.some(m => !m) || new Set(moods).size < 2) return [];
  const key = pair.target.options.findIndex(o => o.correct);
  const keyMood = moods[key];
  const sameAsKey = moods.filter(m => m === keyMood).length - 1;
  return [finding(pair, { category: 'giveaway', severity: 'minor', rule: 'grammar_mood', field: 'option_' + pair.target.options[key].id,
    explanation: `Translated options start with verbs in different forms (${pair.target.options.map((o, i) => o.id + ': ' + moods[i]).join(', ')}), while the original options are parallel. The keyed answer is ${keyMood}${sameAsKey ? ` like ${sameAsKey} distractor(s)` : ', unlike every distractor'}; inconsistent grammar can cue the answer.`,
    quote: firstWord(pair.target.options[key].text), suggested_fix: null })];
}

// ---------- 8. Acronym replaced by an unrelated one ----------
const CYR2LAT = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', У: 'Y', Х: 'X', Ф: 'F', Д: 'D', Г: 'G', И: 'I', Л: 'L', П: 'P', Э: 'E', Б: 'B', З: 'Z' };
const ACR = /(?<![A-Za-z])([A-Z]{2,6})s?(?![A-Za-z])/g;
// Ordinary English words written in capitals for emphasis are not acronyms.
const CAPS_WORDS = new Set(['TRUE', 'FALSE', 'NOT', 'EXCEPT', 'FOR', 'ALL', 'NONE', 'AND', 'OR', 'ONLY', 'NEVER', 'BEST', 'MOST', 'LEAST', 'NO', 'YES', 'BOTH', 'ANY', 'MUST', 'ALWAYS']);
export const acronyms = s => [...String(s ?? '').matchAll(ACR)].map(m => m[1]).filter(a => !CAPS_WORDS.has(a));
const cyrAcronyms = s => [...String(s ?? '').matchAll(/(?<![А-Яа-яЁё])([А-ЯЁ]{2,6})(?![А-Яа-яЁё])/g)].map(m => m[1]);
const translit = s => [...s].map(c => CYR2LAT[c] ?? c).join('');
const TRANSLIT_EQ = { FEMA: ['ФЕМА'], MA: ['МА'] };
const keptIn = (acr, text) => new RegExp(`(?<![A-Za-z])${acr}`).test(text) || cyrAcronyms(text).some(c => translit(c) === acr || (TRANSLIT_EQ[acr] ?? []).includes(c));
export function checkAcronyms(pair) {
  const out = [];
  for (const f of ['question', ...pair.source.options.map(o => 'option_' + o.id)]) {
    const s = sideText(pair.source, f), t = sideText(pair.target, f) ?? '';
    for (const a of new Set(acronyms(s))) {
      if (keptIn(a, t)) continue;
      const foreign = cyrAcronyms(t).filter(c => !acronyms(s).some(x => translit(c) === x));
      if (!foreign.length) continue;
      out.push(finding(pair, { category: 'term_mistranslation', severity: 'major', rule: 'acronym_replaced', field: f,
        explanation: `The original acronym ${a} in ${fieldLabel(f)} is replaced in the translation by the unrelated Russian abbreviation "${foreign[0]}", which suggests a different term was chosen.`,
        quote: foreign[0], suggested_fix: null }));
    }
  }
  return out;
}

// ---------- Course-level: True/False label consistency ----------
const isTrueFalse = side => side.options.length === 2 && norm(side.options[0].text) === 'true' && norm(side.options[1].text) === 'false';
export function checkTrueFalseLabels(pairs) {
  const tf = pairs.filter(p => isTrueFalse(p.source));
  if (tf.length < 2) return [];
  const rows = tf.map(p => {
    const named = [...(p.target.instructions || p.target.full_text).matchAll(/«([^»]+)»/g)].map(m => m[1]);
    return { n: p.n, t: p.target.options[0].text, f: p.target.options[1].text, named };
  });
  const tally = new Map();
  for (const r of rows) { const k = r.t + ' / ' + r.f; tally.set(k, (tally.get(k) ?? 0) + 1); }
  const mismatched = rows.filter(r => r.named.length >= 2 && (norm(r.named[0]) !== norm(r.t) || norm(r.named[1]) !== norm(r.f)));
  if (tally.size < 2 && !mismatched.length) return [];
  const variants = [...tally].map(([k, c]) => `"${k}" (${c})`).join(', ');
  return [{ item: null, items: rows.map(r => r.n), scope: 'course', source: 'rule', rule: 'tf_label_consistency', category: 'term_inconsistency', severity: 'major',
    explanation: `True/False buttons are translated inconsistently across the course: ${variants}. ${mismatched.length ? `In ${mismatched.length} item(s) the instruction names different labels than the buttons show (e.g. item ${mismatched[0].n}: instruction says "${mismatched[0].named.join('" / "')}", buttons say "${mismatched[0].t}" / "${mismatched[0].f}"). ` : ''}Fix once in the glossary/TM.`,
    suggested_fix: 'Use «Верно» / «Неверно» for both buttons and instructions in every True/False item.',
    details: rows }];
}

// ---------- Course-level: acronym glossary and rendering consistency ----------
const SMALL = new Set(['of', 'the', 'and', 'for', 'to', 'in', 'on']);
export function buildGlossary(pairs) {
  const corpus = pairs.flatMap(p => [p.source.full_text, ...p.source.options.map(o => o.text), p.source.feedback_correct, p.source.feedback]).join(' \n ');
  const all = new Set(acronyms(corpus));
  const glossary = {};
  for (const a of all) {
    const words = corpus.split(/[^A-Za-z’'-]+/).filter(Boolean);
    for (let i = 0; i < words.length && !glossary[a]; i++) {
      const seq = [];
      for (let j = i; j < words.length && seq.length < 8; j++) {
        const w = words[j];
        if (/^[A-Z][a-z]/.test(w)) seq.push(w); else if (SMALL.has(w) && seq.length) seq.push(w); else break;
        const caps = seq.filter(x => /^[A-Z]/.test(x)).map(x => x[0]).join('');
        const allInit = seq.map(x => x[0].toUpperCase()).join('');
        if ((caps === a || allInit === a) && /^[A-Z]/.test(seq.at(-1)) && seq.length >= 2) { glossary[a] = seq.join(' '); break; }
      }
    }
  }
  return glossary;
}
const stemKey = phrase => phrase.toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(w => w.length > 2).map(w => w.slice(0, 4)).join(' ');
export function checkTermConsistency(pairs, glossary) {
  const out = [];
  for (const [acr, exp] of Object.entries(glossary)) {
    const uses = [];
    for (const p of pairs) {
      const texts = [p.target.full_text, ...p.target.options.map(o => o.text)];
      for (const t of texts) {
        // "<gloss> (MA)" / "<gloss> (Mission Assignment)" / "<gloss> MA"
        const re = new RegExp(`((?:[А-Яа-яЁё-]+[»"]?\\s+){1,4})[«"]?\\(?(?:${acr}s?|${exp.replace(/\s+/g, '\\s+')})\\)`, 'g');
        for (const m of t.matchAll(re)) {
          const gloss = m[1].trim().split(/\s+/).slice(-3).join(' ').replace(/[«»"]/g, '');
          uses.push({ n: p.n, gloss, key: stemKey(gloss.split(/\s+/).slice(-2).join(' ')) });
        }
        // "РУ (регистрационного удостоверения)" where the original has the acronym: foreign abbreviation + gloss
        const src = [p.source.full_text, ...p.source.options.map(o => o.text)].join(' ');
        if (acronyms(src).includes(acr)) for (const m of t.matchAll(/([А-ЯЁ]{2,6})\s*\(([^)]{3,60})\)/g))
          if (translit(m[1]) !== acr && !acronyms(src).includes(translit(m[1]))) uses.push({ n: p.n, gloss: `${m[1]} (${m[2]})`, key: stemKey(m[2]) });
      }
    }
    const distinct = new Map();
    for (const u of uses) if (!distinct.has(u.key)) distinct.set(u.key, u);
    if (distinct.size < 3) continue; // two renderings can be legitimate inflection/synonyms; three or more is a glossary problem
    const byGloss = [...distinct.values()].map(u => `"${u.gloss}" (item ${uses.filter(x => x.key === u.key).map(x => x.n).join(', ')})`);
    out.push({ item: null, items: [...new Set(uses.map(u => u.n))], scope: 'course', source: 'rule', rule: 'term_consistency', category: 'term_inconsistency', severity: 'major',
      explanation: `The term ${acr} (${exp}) is rendered ${distinct.size} different ways across the course: ${byGloss.join('; ')}. Learners cannot tell these refer to the same thing, and some renderings change the meaning.`,
      suggested_fix: `Add ${acr} = ${exp} to the glossary with one approved Russian term and re-run the translation memory.`,
      details: uses });
  }
  return out;
}

// ---------- Feedback names the opposite True/False label ----------
const TF_RU = { true: /(?<![а-яё])(верно|истина|правда)(?![а-яё])/i, false: /(?<![а-яё])(неверно|ложь|неправда)(?![а-яё])/i };
export function checkTfFeedback(pair) {
  if (!isTrueFalse(pair.source)) return [];
  const key = pair.source.options.find(o => o.correct);
  if (!key) return [];
  const keyLabel = norm(key.text); // 'true' | 'false'
  const enFb = pair.source.feedback_correct || pair.source.feedback;
  if (!new RegExp(`\\b${keyLabel}\\b`, 'i').test(enFb)) return [];
  const ruFb = (pair.target.feedback_correct || pair.target.feedback).replace(/^(верно|правильно)!\s*/i, '');
  const opposite = keyLabel === 'true' ? 'false' : 'true';
  if (!TF_RU[opposite].test(ruFb) || TF_RU[keyLabel].test(ruFb)) return [];
  return [finding(pair, { category: 'feedback_contradicts_key', severity: 'critical', rule: 'tf_feedback', field: 'feedback',
    explanation: `The keyed answer is ${key.text}, and the original feedback explains why it is ${keyLabel}. The translated "correct" feedback states the opposite label ("${TF_RU[opposite].exec(ruFb)[0]}").`,
    quote: TF_RU[opposite].exec(ruFb)[0], suggested_fix: null })];
}

export const ITEM_RULES = [checkInstruction, checkDuplicates, checkAlternatives, checkNumbers, checkEcho, checkNegation, checkGrammarCue, checkAcronyms, checkTfFeedback];
export function runRules(pairs) {
  const glossary = buildGlossary(pairs);
  const item = pairs.flatMap(p => ITEM_RULES.flatMap(r => r(p)));
  const course = [...checkTrueFalseLabels(pairs), ...checkTermConsistency(pairs, glossary)];
  return { glossary, item, course };
}
