import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeRuntimeData, htmlText, splitInstructions, extractItems, extractPair, pairItems } from '../scorm-demo/extract.mjs';
import { parseScormAnswer, scormMessages } from '../lib/scorm-protocol.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scorm-demo', 'data');

test('decodes the Rise __jsonp payload', () => {
  const data = { course: { title: 'T', lessons: [] } };
  const js = `__jsonp("runtime-data.js","${Buffer.from(JSON.stringify(data)).toString('base64')}");`;
  assert.deepEqual(decodeRuntimeData(js), data);
  assert.throws(() => decodeRuntimeData('nothing here'), /not found/);
});

test('htmlText strips tags and decodes entities', () => {
  assert.equal(htmlText('<div data-x="1"><p>A&nbsp;&amp;&#160;B&#x2019;s <b>C</b></p></div>'), 'A & B’s C');
});

test('splitInstructions handles leading and trailing instruction blocks', () => {
  assert.deepEqual(splitInstructions('Instructions: For the statement, click on True or False. The sky is blue.'),
    { instructions: 'For the statement, click on True or False.', question: 'The sky is blue.' });
  assert.deepEqual(splitInstructions('Pick one: Instructions: Select one answer. Select "Submit".'),
    { question: 'Pick one:', instructions: 'Select one answer. Select "Submit".' });
  assert.deepEqual(splitInstructions('Инструкция: выберите один ответ. Что это?'), { instructions: 'выберите один ответ.', question: 'Что это?' });
  assert.deepEqual(splitInstructions('No instructions here?'), { question: 'No instructions here?', instructions: '' });
});

test('extracts quiz-lesson and knowledge-check items with keys and feedback', () => {
  const data = { course: { lessons: [
    { id: 'L1', title: 'KC', type: 'blocks', items: [{ type: 'text' }, { type: 'knowledgeCheck', items: [{ id: 'q1', type: 'MULTIPLE_CHOICE', title: '<p>Q one?</p>',
      answers: [{ id: 'a', title: '<p>Yes</p>', correct: true }, { id: 'b', title: '<p>No</p>', correct: false }], feedbackCorrect: '<p>Right</p>' }] }] },
    { id: 'L2', title: 'Quiz', type: 'quiz', items: [{ id: 'q2', type: 'MULTIPLE_CHOICE', title: '<p>Q two?</p>', corrects: ['y'],
      answers: [{ id: 'x', title: 'X' }, { id: 'y', title: 'Y', feedback: '<p>because</p>' }], feedback: '<p>Correct!</p>' }] },
  ] } };
  const items = extractItems(data);
  assert.equal(items.length, 2);
  assert.deepEqual(items.map(i => [i.n, i.lesson, i.question]), [[1, 'KC', 'Q one?'], [2, 'Quiz', 'Q two?']]);
  assert.deepEqual(items[0].options.map(o => [o.id, o.correct]), [['A', true], ['B', false]]);
  assert.equal(items[0].feedback_correct, 'Right');
  assert.deepEqual(items[1].options.map(o => o.correct), [false, true]);
  assert.equal(items[1].options[1].feedback, 'because');
});

test('pairs by id, falls back to order, rejects option-count mismatch', () => {
  const mk = (id, n) => ({ n: 1, rise_id: id, options: Array.from({ length: n }, (_, i) => ({ id: 'ABCD'[i] })) });
  assert.equal(pairItems([mk('a', 2)], [mk('a', 2)])[0].paired_by, 'id');
  assert.equal(pairItems([mk('a', 2)], [mk('z', 2)])[0].paired_by, 'order');
  assert.throws(() => pairItems([mk('a', 2)], [mk('a', 3)]), /option count/);
});

test('real FEMA packages: 38 paired items, one key each, same structure', () => {
  const ex = extractPair(path.join(root, 'en_pkg'), path.join(root, 'ru_pkg'));
  assert.equal(ex.source_language, 'en');
  assert.equal(ex.target_language, 'ru');
  assert.equal(ex.pairs.length, 38);
  assert.ok(ex.pairs.every(p => p.paired_by === 'id'));
  for (const p of ex.pairs) {
    assert.equal(p.source.options.filter(o => o.correct).length, 1);
    assert.deepEqual(p.source.options.map(o => o.correct), p.target.options.map(o => o.correct));
  }
  assert.deepEqual([...new Set(ex.pairs.map(p => p.lesson))].length, 3);
});

test('LLM answer parser keeps valid findings, drops malformed, normalizes fields', () => {
  const pair = { id: '1', target: { options: [{ id: 'A' }, { id: 'B' }] } };
  const content = '```json\n' + JSON.stringify({ id: '1', back_translation: { question: 'Q', instructions: '', feedback: '', options: { A: 'yes', option_B: 'no' } },
    findings: [{ category: 'giveaway', severity: 'critical', field: 'optionB', quote: 'x', explanation: 'Hint in stem.', suggested_fix: 'y' },
      { category: 'made_up', severity: 'critical', field: 'question', explanation: 'x' }] }) + '\n```';
  const r = parseScormAnswer(content, pair);
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].field, 'option_B');
  assert.deepEqual(r.back_translation.options, { A: 'yes', B: 'no' });
  assert.equal(parseScormAnswer('not json', pair), null);
});

test('prompt carries only the acronyms used in the item and no answer labels', () => {
  const pair = { id: '7', source: { question: 'What is an MA?', instructions: '', options: [{ id: 'A', text: 'x', correct: true }] }, target: { question: 'Что такое MA?', instructions: '', options: [{ id: 'A', text: 'x', correct: true }] } };
  const m = scormMessages(pair, { source_language: 'English', target_language: 'Russian', glossary: { MA: 'Mission Assignment', OFA: 'Other Federal Agency' } });
  const user = JSON.parse(m.at(-1).content);
  assert.deepEqual(user.course_acronyms, { MA: 'Mission Assignment' });
  assert.ok(m[0].content.includes('Russian') && !m[0].content.includes('{target_language}'));
});
