// 追加した基礎AI・GCPコースのデータ、API、進捗の回帰確認。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { createApp } = require('./lib/app');
const { createFileStorage } = require('./lib/storage-file');
const { AWS_COURSES, GCP_COURSES, AWS_CARDS, GCP_CARDS, QUIZ_CARD_MAP } = require('./lib/content');
const { quizStats } = require('./lib/quiz');

const gcpIds = ['gai','cdl','ace','adp','pca','pcse','psoe','pmle'];
const newDomains = {
  pcse:[50,44,46,38,22], psoe:[26,40,36,40,36,22], pmle:[26,32,42,40,36,24]
};
const normalized = s => s.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
assert.deepEqual(AWS_COURSES.map(c => c.id), ['aif','clf','saa','sap']);
assert.deepEqual(GCP_COURSES.map(c => c.id), gcpIds);
assert.deepEqual(GCP_COURSES.map(c => c.rows.length), [200,200,200,200,200,200,200,200]);
assert.equal(AWS_CARDS.filter(c => c.course === 'aif').length, 200);
assert.equal(GCP_CARDS.length, 1600);
assert.equal([...QUIZ_CARD_MAP.values()].filter(c => ['ipa', 'aws', 'gcp'].includes(c.family)).length, 3450);
assert.deepEqual(GCP_COURSES.map(c => c.domains.reduce((n,d) => n+d.weight,0)), [100,100,100,100,100,100,100,101]);
for (const course of [...GCP_COURSES, AWS_COURSES[0]]) {
  const cards = (course.exam.startsWith('gcp-') ? GCP_CARDS : AWS_CARDS).filter(c => c.exam === course.exam);
  assert.equal(cards.length, course.rows.length);
  if (newDomains[course.id]) {
    assert.deepEqual(course.domains.map(d => cards.filter(c => c.domain === d.id).length), newDomains[course.id]);
    assert(cards.every(c => c.distractors?.length === 3 && new Set([c.answer,...c.distractors].map(normalized)).size === 4));
    assert.equal(new Set(cards.map(c => normalized(c.question))).size, 200);
  }
  assert(cards.every(c => c.question && c.answer && c.explanation && c.url && c.checkedAt && !c.choices));
  assert(cards.every(c => course.domains.some(d => d.id === c.domain) && c.group === `${course.exam}-${c.domain}`));
  assert(course.domains.every(d => cards.some(c => c.domain === d.id)));
  assert.equal(new Set(cards.map(c => c.question)).size, cards.length);
  assert(cards.every(c => c.answer.length <= 160));
  assert(cards.every(c => c.sources.every(u => /^https:\/\/(services\.google\.com|cloud\.google\.com|docs\.cloud\.google\.com|ai\.google\.dev|docs\.aws\.amazon\.com|aws\.amazon\.com)\//.test(u))));
}
assert.equal(quizStats({quizProgress:{}}).all.total,1050,'IPA問題数は変わらない');
assert.equal(quizStats({quizProgress:{}}).aws.total,800);
assert.equal(quizStats({quizProgress:{}}).gcp.total,1600);

const html = fs.readFileSync(path.join(__dirname,'public/index.html'),'utf8');
for (const [pill, values] of [
  ['awsCoursePills',['aif','clf','saa','sap']],
  ['gcpCoursePills',gcpIds]
]) {
  const area = new RegExp(`id="${pill}">([\\s\\S]*?)<\\/div>`).exec(html)?.[1];
  assert(area, pill);
  let last = -1;
  for (const value of values) { const at = area.indexOf(`data-val="${value}"`); assert(at > last, `${pill}: ${value} 順序`); last = at; }
}
assert(/id="catPills">[\s\S]*?data-val="gcp"/.test(html));

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'cloud-courses-'));
  const storage = createFileStorage(dir);
  const server = http.createServer(createApp({mode:'local',storage,publicDir:path.join(__dirname,'public')}));
  await new Promise(r => server.listen(0,'127.0.0.1',r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (route,body) => {
    const r = await fetch(base+route,body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : undefined);
    return {status:r.status,data:await r.json()};
  };
  try {
    const content = (await call('/api/content')).data;
    assert.deepEqual(content.gcp.courses.map(c => c.id),gcpIds);
    assert.equal(content.gcp.stats.total,1600);
    assert.equal(content.aws.stats.total,800);
    assert.equal(content.quiz.stats.all.total,1050);
    for (const exam of ['aws-aif',...GCP_COURSES.map(c => c.exam)]) {
      const deck = (await call(`/api/quiz/deck?exam=${exam}&count=10`)).data.cards;
      assert.equal(deck.length,10);
      assert(deck.every(c => c.exam === exam && c.question && c.answer && c.explanation));
      const choices = (await call(`/api/quiz/deck?exam=${exam}&count=5&format=choice`)).data.cards;
      assert(choices.every(c => c.choices.length === 4 && new Set(c.choices).size === 4 && c.choices.includes(c.answer)));
    }
    for (const [id, counts] of Object.entries(newDomains)) {
      const exam = 'gcp-' + id;
      const course = content.gcp.courses.find(c => c.id === id);
      assert.deepEqual(course.fields.map(f => f.total), counts);
      const {data} = await call('/api/quest/recommend',{minutes:20,category:'gcp',gcpCourse:id,goal:'balance'});
      assert(data.allCandidates.length > 0 && data.allCandidates.every(c => c.quiz?.exam === exam));
      const recall = (await call(`/api/quiz/deck?exam=${exam}&count=100&format=self`)).data.cards;
      assert.equal(recall.length, 100);
      assert.equal(new Set(recall.map(c => c.id)).size, 100);
      assert(recall.every(c => c.exam === exam && !c.choices));
    }
    assert(new Set((await call('/api/quiz/deck?exam=gcp&count=30')).data.cards.map(c => c.exam)).size > 1);
    const card = (await call('/api/quiz/deck?exam=gcp-gai&count=1')).data.cards[0];
    const answer = await call('/api/quiz/answers',{answers:[{id:card.id,correct:false}],title:'GCP基礎AI',format:'self',decisionSource:'manual'});
    assert.equal(answer.status,201);
    assert.equal(answer.data.history.category,'gcp');
    assert.equal(answer.data.stats['gcp-gai'].studied,1);
    assert.equal(answer.data.stats.aws.studied,0);
    assert.equal(answer.data.stats.all.studied,0);
    const history = (await call('/api/history')).data;
    assert.equal(history.gcpCourseStats.gai.studied,1);
    assert.equal(history.courseStats.aif.studied,0);
    const contentAfter = (await call('/api/content')).data;
    const lanesEl = { innerHTML: '' };
    const laneCtx = vm.createContext({
      document: { addEventListener() {}, getElementById: id => id === 'learningLanes' ? lanesEl : null, querySelectorAll: () => [], querySelector: () => null },
      localStorage: { getItem: () => null, setItem() {} },
      window: { scrollTo() {} },
      console
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'public/app.js'), 'utf8'), laneCtx);
    laneCtx.__contentAfter = contentAfter;
    vm.runInContext('renderLearningLanes(__contentAfter)', laneCtx);
    for (const c of GCP_COURSES) {
      assert.ok(lanesEl.innerHTML.includes(`GCP ${c.examCode}（${c.level}）`), `learningLanes に GCP ${c.examCode} がある`);
    }
    assert.match(lanesEl.innerHTML, /GCP Generative AI Leader（基礎AI）<\/div>\s*<div class="learning-lane-progress">1 \/ 200<\/div>/);
    const saved = await storage.load(null);
    assert.equal(saved.quizProgress[card.id].wrong,1);
    saved.quizProgress[card.id].due = '2020-01-01T00:00:00.000Z';
    await storage.save(null,saved);
    const review = (await call('/api/quiz/deck?exam=gcp-gai&mode=review&count=10')).data.cards;
    assert.deepEqual(review.map(c => c.id),[card.id]);
    assert.equal((await call('/api/quiz/deck?exam=aws-aif&mode=review&count=10')).data.cards.length,0);
    assert.equal((await call('/api/quest/recommend',{minutes:20,category:'gcp',gcpCourse:'gai',goal:'balance'})).data.allCandidates.every(c => c.category === 'gcp'),true);
    const adp = content.gcp.courses.find(c => c.id === 'adp');
    assert.deepEqual(adp.domains.map(d => d.weight), [30,27,18,25]);
    assert.deepEqual(adp.fields.map(f => f.total), [60,54,36,50]);
    const adpCards = GCP_CARDS.filter(c => c.exam === 'gcp-adp');
    assert(adpCards.slice(0,20).every(c => !c.distractors));
    assert(adpCards.slice(20).every(c => c.distractors?.length === 3 && new Set([c.answer,...c.distractors]).size === 4));
    assert.equal(new Set(adpCards.map(c => normalized(c.question))).size,200);
    for (const count of [100,20]) {
      const deck = (await call(`/api/quiz/deck?exam=gcp-adp&count=${count}&mode=practice&format=choice`)).data.cards;
      assert.equal(deck.length,count);
      assert.equal(new Set(deck.map(c => c.id)).size,count);
      for (const c of deck) {
        assert(c.family === 'gcp' && c.exam === 'gcp-adp' && c.course === 'adp' && c.group === 'gcp-adp-'+c.domain);
        assert.equal(c.choices.length,4);
        assert.equal(new Set(c.choices.map(normalized)).size,4);
        assert(c.choices.includes(c.answer));
        if (c.distractors) assert.deepEqual(new Set(c.choices),new Set([c.answer,...c.distractors]));
      }
    }
    const adpQuest = (await call('/api/quest/recommend',{minutes:20,category:'gcp',gcpCourse:'adp',goal:'balance'})).data;
    assert(adpQuest.allCandidates.length > 0);
    assert(adpQuest.allCandidates.every(c => c.category === 'gcp' && c.quiz?.exam === 'gcp-adp'));
    console.log('Cloud courses: counts, IDs, domain mapping, order, deck, history and isolated progress passed.');
  } finally { await new Promise(r => server.close(r)); }
})().catch(e => { console.error(e); process.exitCode=1; });
