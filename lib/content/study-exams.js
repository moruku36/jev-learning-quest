// 発行元の資料を出典にした独自問題、または再利用が確認された公開問題。
const STUDY_EXAMS = {
  fe: {
    family: 'fe',
    name: '基本情報技術者試験',
    shortName: '基本情報',
    description: '基本情報技術者試験の練習問題',
    site: 'https://www.ipa.go.jp/shiken/kubun/fe.html',
    questionUrl: null
  },
  'g-kentei': {
    family: 'g-kentei',
    name: 'G検定',
    shortName: 'G検定',
    description: 'G検定の練習問題',
    site: 'https://www.jdla.org/certificate/general/',
    questionUrl: null
  }
};

function normalizeStudyCards(exam, rows) {
  if (typeof exam !== 'string' || exam.trim() === '') {
    throw new Error('exam must be a nonempty string');
  }

  if (!Array.isArray(rows)) {
    throw new Error('rows must be an array');
  }

  const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const idPrefix = exam + '-';
  const groupNames = new Map();
  const seenIds = new Set();
  const cards = [];

  function requireString(value, label, rowId) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new Error(`${rowId || 'row'}: ${label} must be a nonempty string`);
    }
    return value.trim();
  }

  function requireSlug(value, label, rowId) {
    if (typeof value !== 'string' || !slugPattern.test(value)) {
      throw new Error(`${rowId || 'row'}: ${label} must be a lowercase ASCII slug`);
    }
    return value;
  }

  function requireHttpsUrl(value, rowId) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new Error(`${rowId || 'row'}: url must be a nonempty string`);
    }

    let parsed;
    try {
      parsed = new URL(value.trim());
    } catch {
      throw new Error(`${rowId || 'row'}: url must be a valid URL`);
    }

    if (parsed.protocol !== 'https:') {
      throw new Error(`${rowId || 'row'}: url must use https`);
    }

    if (!parsed.hostname) {
      throw new Error(`${rowId || 'row'}: url must include a host`);
    }

    if (parsed.username || parsed.password) {
      throw new Error(`${rowId || 'row'}: url must not include userinfo`);
    }

    return parsed.toString();
  }

  function requireDate(value, rowId) {
    if (typeof value !== 'string' || !datePattern.test(value)) {
      throw new Error(`${rowId || 'row'}: checkedAt must be YYYY-MM-DD`);
    }

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));

    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      throw new Error(`${rowId || 'row'}: checkedAt must be a valid date`);
    }

    return value;
  }

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];

    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error(`row ${index}: must be an object`);
    }

    const id = requireString(row.id, 'id', `row ${index}`);

    if (!id.startsWith(idPrefix)) {
      throw new Error(`row ${index}: id must start with ${idPrefix}`);
    }

    if (id.length > 60) {
      throw new Error(`row ${index}: id must be 60 characters or fewer`);
    }

    const idSuffix = id.slice(idPrefix.length);
    requireSlug(idSuffix, 'id suffix', `row ${index}`);

    if (seenIds.has(id)) {
      throw new Error(`row ${index}: duplicate id ${id}`);
    }
    seenIds.add(id);

    const groupId = requireSlug(row.groupId, 'groupId', id);
    const groupName = requireString(row.groupName, 'groupName', id);

    const existingGroupName = groupNames.get(groupId);
    if (existingGroupName === undefined) {
      groupNames.set(groupId, groupName);
    } else if (existingGroupName !== groupName) {
      throw new Error(`${id}: groupId ${groupId} has inconsistent groupName`);
    }

    const topic = requireString(row.topic, 'topic', id);
    const question = requireString(row.question, 'question', id);
    const answer = requireString(row.answer, 'answer', id);
    const explanation = requireString(row.explanation, 'explanation', id);
    const sourceLabel = requireString(row.sourceLabel, 'sourceLabel', id);
    const url = requireHttpsUrl(row.url, id);

    const isFeOfficial = exam === 'fe' && row.sourceKind === 'official';
    const maxDistractors = isFeOfficial ? 9 : 3;
    if (!Array.isArray(row.distractors) || row.distractors.length < 3 || row.distractors.length > maxDistractors) {
      throw new Error(`${id}: distractors must contain ${isFeOfficial ? '3 to 9' : 'exactly 3'} items`);
    }

    const distractors = row.distractors.map((distractor, distractorIndex) =>
      requireString(distractor, `distractors[${distractorIndex}]`, id)
    );

    const choices = [answer, ...distractors];
    const uniqueChoices = new Set(choices);

    if (uniqueChoices.size !== choices.length) {
      throw new Error(`${id}: answer and distractors must be unique after trim`);
    }

    if (row.sourceKind !== 'official' && row.sourceKind !== 'original') {
      throw new Error(`${id}: sourceKind must be official or original`);
    }

    const checkedAt = requireDate(row.checkedAt, id);
    let figures;
    if (row.figures !== undefined) {
      if (!isFeOfficial || !Array.isArray(row.figures) || row.figures.length === 0) {
        throw new Error(`${id}: figures must be a nonempty array on official FE cards only`);
      }

      // The card ID is already restricted to ASCII slug characters.
      const pattern = new RegExp(`^/fe-assets/${id}(?:-\\d+)?\\.png$`);
      figures = Array.from(row.figures, (figure, index) => {
        const src = requireString(figure?.src, `figures[${index}].src`, id);
        const alt = requireString(figure?.alt, `figures[${index}].alt`, id);
        if (!pattern.test(src)) {
          throw new Error(`${id}: figures[${index}].src must be a local PNG belonging to this card`);
        }
        return { src, alt };
      });
    }

    cards.push({
      exam,
      family: exam,
      group: exam + '-' + groupId,
      field: groupName,
      id,
      groupId,
      groupName,
      topic,
      question,
      answer,
      distractors,
      explanation,
      sourceLabel,
      url,
      sourceKind: row.sourceKind,
      checkedAt,
      ...(figures ? { figures } : {})
    });
  }

  return cards;
}

// Vercel が教材も同梱できるよう、JSON は静的に読み込む。
const STUDY_EXAM_CARDS = [
  ...normalizeStudyCards('fe', require('./study-exams/fe.json')),
  ...normalizeStudyCards('g-kentei', require('./study-exams/g-kentei.json'))
];
const STUDY_EXAM_GROUPS = [...new Map(STUDY_EXAM_CARDS.map(card => [
  card.group, { id: card.group, name: card.field, area: STUDY_EXAMS[card.exam].shortName }
])).values()];

module.exports = { STUDY_EXAMS, STUDY_EXAM_CARDS, STUDY_EXAM_GROUPS };
