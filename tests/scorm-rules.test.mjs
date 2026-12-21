import test from 'node:test';
import assert from 'node:assert/strict';
import { checkInstruction, checkDuplicates, checkAlternatives, checkNumbers, checkEcho, checkNegation, checkGrammarCue,
  checkAcronyms, checkTfFeedback, checkTrueFalseLabels, buildGlossary, checkTermConsistency, verbMood } from '../scorm-demo/rules.mjs';
import { mergeFindings } from '../scorm-demo/check.mjs';

// Synthetic pairs only: these tests do not use the labeled FEMA items.
const side = (question, options, key = 0, extra = {}) => ({ question, instructions: '', full_text: question, interaction: 'MULTIPLE_CHOICE',
  options: options.map((text, i) => ({ id: 'ABCDE'[i], text, correct: i === key })), feedback: '', feedback_correct: '', ...extra });
const pair = (src, tgt, n = 1) => ({ n, id: String(n), source: src, target: tgt });

test('instruction vs interaction: translation-only mismatch vs source error', () => {
  const ok = side('Q', ['a', 'b']);
  const t = pair({ ...ok, instructions: 'Select one answer.' }, { ...side('В', ['а', 'б']), instructions: 'выберите все подходящие ответы.' });
  const f = checkInstruction(t);
  assert.equal(f.length, 1);
  assert.equal(f[0].category, 'instruction_mismatch');
  assert.equal(f[0].suggested_fix, 'выберите один ответ.');
  const s = checkInstruction(pair({ ...ok, instructions: 'click on all that apply.' }, { ...side('В', ['а', 'б']), instructions: 'выберите все подходящие варианты.' }));
  assert.deepEqual(s.map(x => x.category), ['source_error']);
  assert.deepEqual(checkInstruction(pair({ ...ok, instructions: 'Select one answer.' }, { ...side('В', ['а', 'б']), instructions: 'Выберите один ответ.' })), []);
});

test('duplicate options only when the originals differ', () => {
  assert.equal(checkDuplicates(pair(side('Q', ['Red', 'Crimson', 'Blue']), side('В', ['Красный', 'красный.', 'Синий'])))[0].severity, 'critical');
  assert.deepEqual(checkDuplicates(pair(side('Q', ['Same', 'Same']), side('В', ['Одно', 'Одно']))), []);
});

test('translator alternatives: on key = critical giveaway, on distractor = major', () => {
  const k = checkAlternatives(pair(side('Q', ['Officer', 'Clerk']), side('В', ['Сотрудник (или: Офицер)', 'Клерк'])));
  assert.equal(k[0].severity, 'critical');
  assert.equal(k[0].suggested_fix, 'Сотрудник');
  const d = checkAlternatives(pair(side('Q', ['Officer', 'Clerk']), side('В', ['Сотрудник', 'Клерк (or: служащий)'])));
  assert.equal(d[0].severity, 'major');
  assert.deepEqual(checkAlternatives(pair(side('Q', ['a', 'b']), side('В', ['а (см. стр. 2)', 'б']))), []);
});

test('numbers: changed number in key is critical, with a substitution fix; formatting is fine', () => {
  const f = checkNumbers(pair(side('Q', ['Title 44 (44 CFR)', 'Title 7']), side('В', ['Раздел 41 (41 CFR)', 'Раздел 7'])));
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'critical');
  assert.equal(f[0].suggested_fix, 'Раздел 44 (44 CFR)');
  assert.deepEqual(checkNumbers(pair(side('Q 2018-2022', ['1.5', '30']), side('В 2018–2022', ['1,5', '30']))), []);
});

test('word-match giveaway fires only for a match new in the translation', () => {
  const f = checkEcho(pair(side('Who approves the plan?', ['Regional director', 'Clerk', 'Driver']),
    side('Какой региональный руководитель утверждает план?', ['Региональный руководитель', 'Клерк', 'Водитель'])));
  assert.equal(f.length, 1);
  assert.deepEqual(checkEcho(pair(side('Who approves?', ['Director', 'Clerk']), side('Кто утверждает?', ['Директор', 'Клерк']))), []);
});

test('negation count: lost or added negation; comparative bounds ignored', () => {
  assert.equal(checkNegation(pair(side('Which is not included?', ['a', 'b']), side('Что входит?', ['а', 'б']))).length, 1);
  assert.equal(checkNegation(pair(side('It always works.', ['True', 'False']), side('Это не всегда работает.', ['Верно', 'Неверно']))).length, 1);
  assert.deepEqual(checkNegation(pair(side('Within 90 days.', ['a', 'b']), side('Не позднее 90 дней.', ['а', 'б']))), []);
  assert.deepEqual(checkNegation(pair(side('Who did not attend?', ['a', 'b']), side('Кто не пришёл?', ['а', 'б']))), []);
});

test('grammar cue: mixed infinitive/imperative options', () => {
  assert.equal(verbMood('подтвердите'), 'imperative');
  assert.equal(verbMood('синхронизировать'), 'infinitive');
  assert.equal(verbMood('отчетность'), null);
  const f = checkGrammarCue(pair(side('Q', ['Do', 'Make', 'Take']), side('В', ['Сделать', 'Создайте', 'Взять'], 1)));
  assert.equal(f.length, 1);
  assert.match(f[0].explanation, /unlike every distractor/);
  assert.deepEqual(checkGrammarCue(pair(side('Q', ['Do', 'Make']), side('В', ['Сделать', 'Создать']))), []);
});

test('acronym replaced by an unrelated Cyrillic abbreviation; transliteration is fine', () => {
  assert.equal(checkAcronyms(pair(side('Issue a new MA?', ['a', 'b']), side('Выдать новое РУ?', ['а', 'б'])))[0].quote, 'РУ');
  assert.deepEqual(checkAcronyms(pair(side('Issue a new MA?', ['a', 'b']), side('Выдать новое МА?', ['а', 'б']))), []);
  assert.deepEqual(checkAcronyms(pair(side('Issue a new MA?', ['a', 'b']), side('Выдать новое поручение?', ['а', 'б']))), []);
});

test('True/False feedback naming the opposite label', () => {
  const s = side('Water is wet.', ['True', 'False'], 0, { feedback_correct: 'Correct! True: water is wet.' });
  const bad = side('Вода мокрая.', ['Верно', 'Неверно'], 0, { feedback_correct: 'Правильно! Неверно: вода сухая.' });
  assert.equal(checkTfFeedback(pair(s, bad))[0].category, 'feedback_contradicts_key');
  assert.deepEqual(checkTfFeedback(pair(s, { ...bad, feedback_correct: 'Верно! Верно: вода мокрая.' })), []);
});

test('course-level True/False label consistency', () => {
  const tf = (n, t, f, named) => pair(side('S', ['True', 'False']), { ...side('С', [t, f]), instructions: named, full_text: named }, n);
  const same = [tf(1, 'Верно', 'Неверно', 'Выберите «Верно» или «Неверно».'), tf(2, 'Верно', 'Неверно', 'Выберите «Верно» или «Неверно».')];
  assert.deepEqual(checkTrueFalseLabels(same), []);
  const mixed = [same[0], tf(2, 'Истина', 'Ложь', 'Выберите «Верно» или «Неверно».')];
  const f = checkTrueFalseLabels(mixed);
  assert.equal(f.length, 1);
  assert.equal(f[0].scope, 'course');
  assert.equal(f[0].item, null);
});

test('glossary from source text and term-consistency across items', () => {
  const mk = (n, en, ru) => pair(side(en, ['a', 'b']), side(ru, ['а', 'б']), n);
  const pairs = [mk(1, 'A Work Order (WO) is issued.', 'Выдается рабочий наряд (WO).'), mk(2, 'Who signs a WO?', 'Кто подписывает заказ работ (WO)?'),
    mk(3, 'Can a WO be amended?', 'Можно ли изменить трудовой договор (WO)?')];
  const g = buildGlossary(pairs);
  assert.equal(g.WO, 'Work Order');
  assert.equal(checkTermConsistency(pairs, g).length, 1);
  assert.deepEqual(checkTermConsistency(pairs.slice(0, 2), g), []); // two renderings: not reported
});

test('merge: rule and LLM findings on the same problem become one finding with max severity', () => {
  const p = pair(side('Q', ['a', 'b']), side('В', ['а', 'б']));
  const rule = [{ item: 1, scope: 'item', source: 'rule', category: 'negation_change', severity: 'major', field: 'question', explanation: 'r', suggested_fix: null }];
  const llm = { back_translation: { question: 'Q?', instructions: '', feedback: '', options: { A: 'a', B: 'b' } },
    findings: [{ category: 'negation_change', severity: 'critical', field: 'option_A', explanation: 'l', suggested_fix: 'fix', quote: '' },
      { category: 'distractor_meaning_changed', severity: 'major', field: 'option_B', explanation: 'd', suggested_fix: '', quote: '' }] };
  const m = mergeFindings(p, rule, llm);
  assert.equal(m.length, 2);
  assert.equal(m[0].source, 'rule+llm');
  assert.equal(m[0].severity, 'critical');
  assert.equal(m[0].suggested_fix, 'fix');
  assert.match(m[0].back_translation, /Q\? \|\| A\*\) a \| B\) b/);
});
