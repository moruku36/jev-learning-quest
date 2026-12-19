const assert = require('node:assert/strict');
const { QUIZ_CARDS, QUIZ_EXAMS } = require('./lib/content');
const { makeQuizIndex, examMatches } = require('./lib/quiz-index');
const { fieldStats, buildDeck } = require('./lib/quiz');

const aliases = { all: 'ipa', aws: 'aws', gcp: 'gcp', claude: 'claude' };
const reference = (card, exam) => Object.hasOwn(aliases, exam)
  ? card.family === aliases[exam] : card.exam === exam;
const examKeys = [...Object.keys(aliases), ...Object.keys(QUIZ_EXAMS), 'not-an-exam', '__proto__'];
const index = makeQuizIndex(QUIZ_CARDS);
const now = Date.parse('2026-12-19T00:00:00Z');
const store = { quizProgress: Object.fromEntries(QUIZ_CARDS.filter((_, i) => i % 7 === 0)
  .map(c => [c.id, { box: 0, correct: 2, wrong: 4, due: new Date(now - 1).toISOString() }])) };
for (const exam of examKeys) {
  const ordered = QUIZ_CARDS.filter(c => reference(c, exam));
  assert.deepEqual(index.forExam(exam), ordered);
  assert(Object.isFrozen(index.forExam(exam)));
  assert(QUIZ_CARDS.every(c => examMatches(c, exam) === reference(c, exam)));
  const rated = ordered.filter(c => store.quizProgress[c.id]);
  const before = fieldStats({}, { exam });
  const stats = fieldStats(store, { exam });
  assert.deepEqual(before.map(s => s.id), stats.map(s => s.id));
  assert.equal(before.reduce((s, g) => s + g.studied, 0), 0, 'Progress does not leak between users');
  assert.equal(stats.reduce((s, g) => s + g.total, 0), ordered.length);
  assert.equal(stats.reduce((s, g) => s + g.studied, 0), rated.length);
  assert.deepEqual(buildDeck(store, { exam, mode: 'review', count: 100 }, now), rated.slice(0, 100));
}
const keys = new Map();
for (const c of QUIZ_CARDS) keys.set(JSON.stringify([c.group, c.exam]), c);
for (const c of keys.values()) {
  assert.deepEqual(index.choicePools(c), [
    QUIZ_CARDS.filter(x => x.group === c.group && x.exam === c.exam),
    QUIZ_CARDS.filter(x => x.group === c.group),
    QUIZ_CARDS.filter(x => x.exam === c.exam)
  ]);
}
const edge = [{ family: 'ipa', exam: 'ap', group: 'shared' }, { family: 'other', exam: 'all', group: 'shared' }];
const edgeIndex = makeQuizIndex(edge);
assert.deepEqual(edgeIndex.forExam('all'), [edge[0]]);
assert.deepEqual(edgeIndex.choicePools(edge[1]), [[edge[1]], edge, [edge[1]]]);
assert.deepEqual(edgeIndex.choicePools({ group: 'missing', exam: 'missing' }), [[], [], []]);
console.log('Ordered quiz index:', examKeys.length, 'exam selectors;', keys.size, 'group/exam buckets;', QUIZ_CARDS.length, 'cards');
