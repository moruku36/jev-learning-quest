// Shared immutable-card indexes. Keep catalog order: tied priorities and seeded
// shuffles depend on it. Per-user progress is never cached here.
const FAMILIES = new Map([['all', 'ipa'], ['aws', 'aws'], ['gcp', 'gcp'], ['claude', 'claude']]);
const EMPTY = Object.freeze([]);

function examMatches(card, exam) {
  return FAMILIES.has(exam) ? card.family === FAMILIES.get(exam) : card.exam === exam;
}

function bucket(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

function makeQuizIndex(cards) {
  const byFamily = new Map();
  const byExam = new Map();
  const byGroup = new Map();
  const byGroupExam = new Map();
  for (const card of cards) {
    bucket(byFamily, card.family, card);
    bucket(byExam, card.exam, card);
    bucket(byGroup, card.group, card);
    if (!byGroupExam.has(card.group)) byGroupExam.set(card.group, new Map());
    bucket(byGroupExam.get(card.group), card.exam, card);
  }
  for (const map of [byFamily, byExam, byGroup, ...byGroupExam.values()]) {
    for (const rows of map.values()) Object.freeze(rows);
  }
  return {
    forExam(exam) {
      return (FAMILIES.has(exam) ? byFamily.get(FAMILIES.get(exam)) : byExam.get(exam)) || EMPTY;
    },
    choicePools({ group, exam }) {
      return [byGroupExam.get(group)?.get(exam) || EMPTY, byGroup.get(group) || EMPTY, byExam.get(exam) || EMPTY];
    }
  };
}

module.exports = { examMatches, makeQuizIndex };
