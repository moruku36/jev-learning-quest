// Jev 学習クエスト 自動検証スクリプト (npm test)
// 一時データフォルダとモックの Jev API を用意してサーバーを起動するため、
// 実データ (data/) や本物の Jev API には一切触れません。
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const PORT = 3999;
const MOCK_PORT = 3998;
const BASE = `http://127.0.0.1:${PORT}`;
const VALID_KEY = 'jev_test_valid_key_123456';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jev-lq-test-'));

// AI 新着のモック（RSS と Atom の両方）
const MOCK_FEED_XML = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Mock</title>
<item><title><![CDATA[Mock AI Security Update]]></title><link>https://example.com/ai/security-update</link><description>Summary &amp; details</description><pubDate>Wed, 23 Sep 2026 10:00:00 GMT</pubDate></item>
<item><title>Unsafe link</title><link>javascript:alert(1)</link><pubDate>Wed, 23 Sep 2026 09:00:00 GMT</pubDate></item>
</channel></rss>`;

// Claude API のモック（/v1/messages）。受け取ったリクエストを記録して、添削結果を返す
const CLAUDE_TEST_KEY = 'sk-ant-test-key';
const claudeRequests = [];

let jevRequests = 0;
// --- モック Jev API: VALID_KEY のみ受け付け、候補の先頭を選ぶ ---
const mockJev = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    if (req.url === '/feed.xml') {
      res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
      res.end(MOCK_FEED_XML);
      return;
    }
    if (req.url.startsWith('/v1/messages')) {
      claudeRequests.push({ headers: req.headers, body: JSON.parse(body) });
      if (req.headers['x-api-key'] !== CLAUDE_TEST_KEY) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5',
        content: [{ type: 'text', text: '## 総合評価\nB（部分点が期待できる）' }],
        stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 }
      }));
      return;
    }
    if (req.headers.authorization !== `Bearer ${VALID_KEY}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end('{"error":"invalid api key"}');
      return;
    }
    jevRequests++;
    const { questions } = JSON.parse(body);
    const answers = {};
    for (const [name, q] of Object.entries(questions)) {
      if (q.type === 'choice') answers[name] = { choice: Object.keys(q.criteria)[0], confidence: 0.9 };
      // 実際の Jev と同じ形式: score は 0〜3 の連続値、noul は「はい」の確率
      if (q.type === 'score') answers[name] = { type: 'score', score: 2.67, confidence: 0.67 };
      if (q.type === 'noul') answers[name] = { type: 'noul', noul: 0.44 };
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ answers }));
  });
});

async function post(p, body, headers = { 'Content-Type': 'application/json' }) {
  const res = await fetch(BASE + p, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function get(p) {
  const res = await fetch(BASE + p);
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${BASE}/api/status`);
      return;
    } catch (e) {
      await new Promise(r => setTimeout(r, 100));
    }
  }
  throw new Error('サーバーが起動しませんでした');
}

async function runVerification() {
  console.log('=== [1] キー未設定時の動作 ===');
  const { data: status } = await get('/api/status');
  assert.strictEqual(status.appName, 'Jev 学習クエスト');
  assert.strictEqual(status.jevConfigured, false);
  assert.strictEqual(status.keySource, 'none');
  console.log('✔ JEV_API_KEY 未設定でも起動し、ルール動作と認識される');

  console.log('\n=== [1-b] 以前のサンプルデータは表示しない ===');
  const { data: emptyItems } = await get('/api/registered-items');
  assert.deepStrictEqual(emptyItems.items, [], '初回は空のデータで始まる');
  fs.writeFileSync(path.join(dataDir, 'store.json'), JSON.stringify({
    items: [{ id: 'sample_sc_01', type: 'sc_past_paper', category: 'sc', title: '【サンプル】古いサンプル', isSample: true }],
    history: [{ id: 'sample_hist_01', itemId: 'sample_sc_01', category: 'sc', title: '【サンプル】古い記録', isCorrect: false, isSample: true }]
  }));
  const { data: afterSamples } = await get('/api/registered-items');
  assert.strictEqual(afterSamples.items.length, 0, '保存済みのサンプル素材は取り除かれる');
  const { data: histAfterSamples } = await get('/api/history');
  assert.strictEqual(histAfterSamples.history.length, 0, '保存済みのサンプル記録は取り除かれる');
  assert.strictEqual((await post('/api/seed', { action: 'add_samples' })).status, 404, 'サンプル追加の API は廃止');
  console.log('✔ 初回は空で始まり、以前のサンプルは自動で取り除かれる');

  console.log('\n=== [2] 学習素材の登録 ===');
  const regSC = await post('/api/registered-items', {
    type: 'sc_past_paper',
    category: 'sc',
    title: '令和6年春期 支援士 科目B 問3 (DNSSEC)',
    source: 'IPA 過去問題 令和6年春期',
    questionText: '設問2: DNSSECが提供するセキュリティ機能を2つ答えよ。',
    notes: 'データの完全性と発信元認証'
  });
  assert.strictEqual(regSC.data.success, true);
  const scItemId = regSC.data.item.id;

  // 旧分野（AI・クラウド・セキュリティ）への新規登録はできない（既存データは残すが、新しくは増やさない）
  for (const archived of ['ai', 'cloud', 'security']) {
    const regOld = await post('/api/registered-items', { type: 'catchup', category: archived, title: '旧分野の記事' });
    assert.strictEqual(regOld.status, 400, `${archived} は新規登録できない`);
  }
  const regCU = await post('/api/registered-items', {
    type: 'catchup',
    category: 'sc',
    title: 'ゼロトラストにおけるmTLS運用設計ガイド',
    source: 'セキュリティ専門機関 レポート',
    nextAction: '設定を確認する'
  });
  assert.strictEqual(regCU.data.item.nextAction, '設定を確認する');
  console.log('✔ 過去問と記事（出典・次の行動付き）を登録できる');

  console.log('\n=== [3] ルールでのクエスト推薦 ===');
  const rec = await post('/api/quest/recommend', { minutes: 30, category: 'sc', goal: 'exercise' });
  assert.ok(rec.data.quest);
  assert.strictEqual(rec.data.decisionSource, 'rule');
  console.log('✔ 推薦:', rec.data.quest.title);

  console.log('\n=== [4] 誤答の記録と再挑戦クエスト ===');
  const miss = await post('/api/history', {
    itemId: scItemId,
    category: 'sc',
    questType: '過去問を解く',
    title: 'DNSSEC 初回演習',
    userAnswer: 'データの暗号化とアクセス制御',
    isCorrect: false,
    mistakeReason: '知識不足'
  });
  assert.strictEqual(miss.status, 201);
  assert.strictEqual(miss.data.evaluation.needsReview, true);
  assert.strictEqual(miss.data.answerNotes, 'データの完全性と発信元認証', '完了後に解答ポイントが返る');
  const missId = miss.data.history.id;

  // 復習期限を過去にして、再挑戦が最優先になることを確認
  const storeFile = path.join(dataDir, 'store.json');
  const store = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  store.history.find(h => h.id === missId).nextReviewDate = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(storeFile, JSON.stringify(store));

  const recReview = await post('/api/quest/recommend', { minutes: 20, category: 'sc', goal: 'weakness' });
  assert.strictEqual(recReview.data.quest.type, '誤答を直す');
  assert.strictEqual(recReview.data.quest.historyId, missId);
  console.log('✔ 誤答が再挑戦クエストとして最優先で推薦される');

  console.log('\n=== [5] 再挑戦に正解すると克服済みになる ===');
  const retry = await post('/api/history', {
    itemId: scItemId,
    retryOf: missId,
    category: 'sc',
    questType: '誤答を直す',
    title: '【再挑戦】DNSSEC',
    userAnswer: 'データの完全性と発信元認証',
    isCorrect: true
  });
  assert.strictEqual(retry.data.resolvedHistoryId, missId);
  const { data: hist } = await get('/api/history');
  assert.strictEqual(hist.history.find(h => h.id === missId).resolved, true);
  const recAfter = await post('/api/quest/recommend', { minutes: 20, category: 'sc', goal: 'weakness' });
  assert.notStrictEqual(recAfter.data.quest.historyId, missId, '克服済みは再出題されない');
  console.log('✔ 克服済みの誤答は復習リストと推薦から外れる');

  console.log('\n=== [5-b] 一問一答（過去問5年分）===');
  const { data: content } = await get('/api/content');
  assert.strictEqual(content.quiz.stats.ap.total, 800, '応用情報 午前 80問×10回');
  assert.strictEqual(content.quiz.stats.sc.total, 250, '支援士 午前II 25問×10回');
  assert.strictEqual(content.quiz.sessions.length, 10);
  assert.strictEqual(content.quiz.sessions[0].label, '令和7年秋期', '新しい回が先頭');
  console.log('✔ 応用情報 800問 + 支援士 250問が同梱されている');

  const recQuiz = await post('/api/quest/recommend', { minutes: 10, category: 'sc', goal: 'balance' });
  const quizCand = recQuiz.data.allCandidates.find(c => c.id === 'quiz_sc');
  assert.ok(quizCand, '支援士の一問一答が候補に入る');
  assert.deepStrictEqual(quizCand.quiz, { exam: 'sc', mode: 'mix', count: 10 }, '10分なら10問');
  assert.ok(recQuiz.data.allCandidates.some(c => c.id === 'quiz_ap'));
  assert.ok(!recQuiz.data.allCandidates.some(c => c.type === 'レポートを読む'), '支援士を選んだときはAIレポートを出さない');
  console.log('✔ 一問一答がクエスト候補になる（出題数は使える時間から決まる）');

  const { data: deck } = await get('/api/quiz/deck?exam=sc&session=07_aki&count=5');
  assert.strictEqual(deck.cards.length, 5);
  assert.ok(deck.cards.every(c => c.exam === 'sc' && c.session === '07_aki' && c.question && c.answer));
  assert.match(deck.cards[0].url, /^https:\/\/www\.sc-siken\.com\/kakomon\/07_aki\/am2_\d+\.html$/);
  const { data: apDeck } = await get('/api/quiz/deck?exam=ap&count=3');
  assert.match(apDeck.cards[0].url, /^https:\/\/www\.ap-siken\.com\/kakomon\/\d{2}_(haru|aki)\/q\d+\.html$/);
  console.log('✔ 試験・回を指定して出題でき、元の過去問ページへのリンクが付く');

  const answers = deck.cards.map((c, i) => ({ id: c.id, correct: i >= 2 }));
  const quizRes = await post('/api/quiz/answers', { answers, title: '一問一答テスト', decisionSource: 'rule' });
  assert.strictEqual(quizRes.status, 201);
  assert.strictEqual(quizRes.data.summary, '5問中3問正解（正答率60%）');
  assert.deepStrictEqual(quizRes.data.wrongCards.map(c => c.id), [deck.cards[0].id, deck.cards[1].id]);
  assert.strictEqual(quizRes.data.history.kind, 'quiz');
  assert.strictEqual(quizRes.data.stats.sc.studied, 5);
  assert.strictEqual((await post('/api/quiz/answers', { answers: [] })).status, 400);
  assert.strictEqual((await post('/api/quiz/answers', { answers: [{ id: 'no-such-card', correct: true }] })).status, 400);
  console.log('✔ 結果を保存するとカードごとの進捗と学習記録が残る / 不正な入力は400');

  const recAfterQuiz = await post('/api/quest/recommend', { minutes: 20, category: 'sc', goal: 'weakness' });
  assert.ok(!recAfterQuiz.data.allCandidates.some(c => c.historyId === quizRes.data.history.id), '一問一答の記録は記述の再挑戦にしない');
  const newDeck = await get('/api/quiz/deck?exam=sc&session=07_aki&mode=new&count=30');
  assert.strictEqual(newDeck.data.cards.length, 20, '解いた5問は「新しい問題」から外れる');

  // 間違えた問題の復習期限を過去にすると、復習として先に出る
  const quizStore = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  for (const c of deck.cards.slice(0, 2)) quizStore.quizProgress[c.id].due = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(storeFile, JSON.stringify(quizStore));
  const reviewDeck = await get('/api/quiz/deck?mode=review&count=10');
  assert.deepStrictEqual(reviewDeck.data.cards.map(c => c.id).sort(), [deck.cards[0].id, deck.cards[1].id].sort());
  const recQuizReview = await post('/api/quest/recommend', { minutes: 20, category: 'sc', goal: 'balance' });
  assert.ok(recQuizReview.data.allCandidates.some(c => c.id === 'quiz_review'), '復習期限が来たら復習の一問一答が候補に入る');
  const { data: histWithQuiz } = await get('/api/history');
  assert.strictEqual(histWithQuiz.quizStats.wrongDue, 2);
  console.log('✔ 間違えた問題は翌日以降に復習として優先して出題される');

  console.log('\n=== [5-c] 旧分野（AI・クラウド・セキュリティ）の読み物は出さず、データは残す ===');
  assert.strictEqual(content.readings, undefined, 'レポート・論文の一覧は返さない');
  assert.strictEqual((await get('/api/ai-feed')).status, 404, 'AI の新着の取得口は閉じている');
  for (const old of ['ai', 'cloud', 'security']) {
    const recOld = await post('/api/quest/recommend', { minutes: 20, category: old, goal: 'input' });
    assert.ok(recOld.data.allCandidates.every(c => !['ai', 'cloud', 'security'].includes(c.category)), `${old} を指定しても旧分野の候補は出ない`);
    assert.ok(!recOld.data.allCandidates.some(c => c.type === 'レポートを読む'));
  }
  // 旧分野の履歴・教材を保存データへ直接入れ、削除されず、画面・集計・推薦に出ないことを確認する
  const legacy = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  const legacyBase = { isCorrect: false, mistakeReason: '知識不足', nextReviewDate: '2020-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:00:00.000Z' };
  for (const cat of ['ai', 'cloud', 'security']) {
    legacy.items.push({ id: `legacy-${cat}-item`, type: 'catchup', category: cat, title: `旧${cat}の記事`, nextAction: '試す' });
    legacy.history.push({ id: `legacy-${cat}-hist`, itemId: `legacy-${cat}-item`, category: cat, title: `旧${cat}の演習`, ...legacyBase });
  }
  fs.writeFileSync(storeFile, JSON.stringify(legacy));
  const rawBefore = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  const { data: histLegacy } = await get('/api/history');
  assert.ok(!histLegacy.history.some(h => ['ai', 'cloud', 'security'].includes(h.category)), '履歴一覧（復習・進捗・ホーム）に旧分野は出ない');
  assert.deepStrictEqual(histLegacy.archivedCategories, ['ai', 'cloud', 'security']);
  const { data: itemsLegacy } = await get('/api/registered-items');
  assert.ok(!itemsLegacy.items.some(i => ['ai', 'cloud', 'security'].includes(i.category)), '教材一覧に旧分野は出ない');
  for (const goal of ['balance', 'weakness', 'input', 'exercise']) {
    const recLegacy = await post('/api/quest/recommend', { minutes: 120, category: 'all', goal });
    assert.ok(!recLegacy.data.allCandidates.some(c => String(c.historyId || '').startsWith('legacy') || String(c.itemId || '').startsWith('legacy')), `${goal}: 旧分野の再挑戦・教材は出ない`);
    assert.ok(!['ai', 'cloud', 'security'].includes(recLegacy.data.quest.category));
  }
  const { data: rawBackup } = await get('/api/backup');
  for (const cat of ['ai', 'cloud', 'security']) {
    assert.ok(rawBackup.items.some(i => i.id === `legacy-${cat}-item`), `${cat} の教材は物理削除されずバックアップに残る`);
    assert.ok(rawBackup.history.some(h => h.id === `legacy-${cat}-hist`), `${cat} の履歴は物理削除されずバックアップに残る`);
  }
  // 通常の保存でも、旧分野のデータが書き換わったり消えたりしない
  await post('/api/history', { category: 'sc', title: '旧分野データ保全の確認', userAnswer: 'x', isCorrect: true });
  const rawAfter = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  for (const id of ['legacy-ai-hist', 'legacy-cloud-hist', 'legacy-security-hist']) {
    assert.deepStrictEqual(rawAfter.history.find(h => h.id === id), rawBefore.history.find(h => h.id === id), `${id} は変更されない`);
  }
  // 後続のテストが件数に依存しないよう、確認用に入れた旧データだけ取り除く
  rawAfter.items = rawAfter.items.filter(i => !i.id.startsWith('legacy-'));
  rawAfter.history = rawAfter.history.filter(h => !h.id.startsWith('legacy-'));
  fs.writeFileSync(storeFile, JSON.stringify(rawAfter));
  console.log('✔ 旧分野のレポート・記事・履歴は画面・おすすめ・集計から外れ、保存データには残る');

  const { data: fullBackup } = await get('/api/backup');
  assert.ok(fullBackup.quizProgress && Object.keys(fullBackup.quizProgress).length === 5);
  await post('/api/backup', fullBackup);
  const { data: content3 } = await get('/api/content');
  assert.strictEqual(content3.quiz.stats.sc.studied, 5, 'バックアップから一問一答の進捗も復元される');
  console.log('✔ 一問一答の進捗もバックアップ・復元される');

  console.log('\n=== [5-d] 分野別の正答率と弱点分野 ===');
  const { QUIZ_CARDS } = require('./lib/content');
  assert.ok(QUIZ_CARDS.every(c => c.field && c.group), 'すべての問題に分野（中分類）がある');
  const netCards = QUIZ_CARDS.filter(c => c.group === 'network').slice(0, 6);
  await post('/api/quiz/answers', { answers: netCards.map((c, i) => ({ id: c.id, correct: i === 0 })), title: '弱点テスト' });
  const { data: content4 } = await get('/api/content');
  const net = content4.quiz.fields.find(f => f.id === 'network');
  // [5-b] でランダムに解いた問題にネットワーク分野が含まれることがあるので、6回以上とする
  assert.ok(net.attempts >= 6 && net.attempts <= 11, `ネットワーク分野の解答数: ${net.attempts}`);
  assert.strictEqual(net.weak, true, '正答率 1/6 のネットワークは弱点');
  const { data: weakDeck } = await get('/api/quiz/deck?mode=weak&count=10');
  assert.strictEqual(weakDeck.cards.length, 10);
  assert.ok(weakDeck.cards.every(c => content4.quiz.fields.find(f => f.id === c.group).weak), '弱点分野の問題だけが出る');
  const { data: groupDeck } = await get('/api/quiz/deck?group=database&count=5');
  assert.ok(groupDeck.cards.every(c => c.group === 'database'));
  const recWeak = await post('/api/quest/recommend', { minutes: 20, category: 'sc', goal: 'weakness' });
  assert.ok(recWeak.data.allCandidates.some(c => c.id === 'quiz_weak' && c.quiz.mode === 'weak'), '弱点分野の集中演習が候補に入る');
  console.log('✔ 分野ごとの正答率が集計され、弱点分野だけを出題できる');

  console.log('\n=== [5-e] 4択と「この問題おかしい？」 ===');
  const { data: choiceDeck } = await get('/api/quiz/deck?exam=sc&count=5&format=choice');
  for (const c of choiceDeck.cards) {
    assert.strictEqual(c.choices.length, 4);
    assert.strictEqual(new Set(c.choices).size, 4, '選択肢は重複しない');
    assert.ok(c.choices.includes(c.answer), '正解が選択肢に含まれる');
  }
  const reported = await post('/api/quiz/reports', { cardId: choiceDeck.cards[0].id, reason: '答えが間違っている', note: 'テスト' });
  assert.strictEqual(reported.status, 201);
  assert.strictEqual((await post('/api/quiz/reports', { cardId: 'no-such-card' })).status, 400);
  const { data: content5 } = await get('/api/content');
  assert.strictEqual(content5.quiz.reports.length, 1);
  assert.strictEqual(content5.quiz.reports[0].card.id, choiceDeck.cards[0].id);
  await post('/api/quiz/reports/delete', { reportId: reported.data.report.id });
  assert.strictEqual((await get('/api/content')).data.quiz.reports.length, 0);
  console.log('✔ 4択は正解を含む重複のない4つの選択肢になり、問題の報告・削除ができる');

  console.log('\n=== [5-f] 支援士 午後/科目B と採点補助 ===');
  assert.strictEqual(content5.written.length, 45, '令和3年春期〜令和7年秋期の午後I/午後II/科目B');
  assert.ok(content5.written.every(w => /^https:\/\/www\.ipa\.go\.jp\/.+_qs\.pdf$/.test(w.questionPdf) && /_ans\.pdf$/.test(w.answerPdf)));
  const recWritten = await post('/api/quest/recommend', { minutes: 60, category: 'sc', goal: 'exercise' });
  const writtenCand = recWritten.data.allCandidates.find(c => c.id.startsWith('written_'));
  assert.ok(writtenCand && writtenCand.url && writtenCand.answerUrl, '午後/科目B の過去問が登録なしで候補に入る');
  const writtenRes = await post('/api/history', {
    itemId: writtenCand.itemId, category: 'sc', questType: '過去問を解く', title: writtenCand.title,
    userAnswer: '設問1: HttpOnly属性を付与し、ＸＳＳでのCookie窃取を防ぐ', isCorrect: false, mistakeReason: '知識不足',
    keywords: 'HttpOnly、XSS、SameSite'
  });
  assert.deepStrictEqual(writtenRes.data.keywordResult.matched, ['HttpOnly', 'XSS'], '全角の「ＸＳＳ」も一致する');
  assert.deepStrictEqual(writtenRes.data.keywordResult.missing, ['SameSite']);
  // 復習期限（3日後）を過去にして、再挑戦の候補になることを確認する
  const writtenStore = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  writtenStore.history.find(h => h.id === writtenRes.data.history.id).nextReviewDate = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(storeFile, JSON.stringify(writtenStore));
  const recWritten2 = await post('/api/quest/recommend', { minutes: 60, category: 'sc', goal: 'exercise' });
  assert.ok(!recWritten2.data.allCandidates.some(c => c.id === writtenCand.id), '演習した問題は新規の候補から外れる');
  const retryWritten = recWritten2.data.allCandidates.find(c => c.itemId === writtenCand.itemId && c.type === '誤答を直す');
  assert.ok(retryWritten && retryWritten.url, '「できなかった」問題は問題冊子のリンク付きで再挑戦になる');
  const noReview = await post('/api/review', { historyId: writtenRes.data.history.id });
  assert.strictEqual(noReview.status, 503, 'ANTHROPIC_API_KEY が無いときは添削できない');
  const { data: statusNoReview } = await get('/api/status');
  assert.strictEqual(statusNoReview.reviewConfigured, false);
  console.log('✔ 午後/科目B を登録なしで演習でき、キーワード照合の結果が返る');

  console.log('\n=== [5-g] フィード解析（旧AI新着の部品。画面・APIには出さない） ===');
  const { parseFeed } = require('./lib/feeds');
  const atom = parseFeed('<feed><entry><title>Atom Paper</title><link href="https://arxiv.org/abs/1234.5678v1" rel="alternate"/><published>2026-09-20T00:00:00Z</published><summary>abc</summary></entry></feed>', { id: 'a', name: 'arXiv' });
  assert.deepStrictEqual([atom[0].title, atom[0].url], ['Atom Paper', 'https://arxiv.org/abs/1234.5678v1']);
  console.log('✔ RSS / Atom の解析部品は従来どおり動く');

  console.log('\n=== [5-h] PWA ===');
  const manifestRes = await fetch(`${BASE}/manifest.webmanifest`);
  assert.strictEqual(manifestRes.status, 200);
  assert.match(manifestRes.headers.get('content-type'), /manifest\+json/);
  const manifest = await manifestRes.json();
  assert.ok(manifest.icons.some(i => i.sizes === '512x512'));
  for (const icon of manifest.icons) assert.strictEqual((await fetch(`${BASE}/${icon.src}`)).status, 200, icon.src);
  const swText = await (await fetch(`${BASE}/sw.js`)).text();
  assert.match(swText, /\/api\//, 'Service Worker は /api/ をキャッシュしない');
  assert.match(swText, /jlq-shell-v13/, 'Service Worker のキャッシュ版が v13 になっている');
  assert.ok(!swText.includes('jlq-shell-v12'), '古い v12 キャッシュを参照しない');
  assert.ok(!swText.includes('cache.put(url.pathname'), 'ナビゲーションを "/" キーで保存して /index.html と不整合にしない');
  assert.match(swText, /cacheKeyFor/);
  const cssBuf = fs.readFileSync(path.join(__dirname, 'public/styles.css'));
  const cssText = cssBuf.toString('utf8');
  assert.ok(Buffer.from(cssText, 'utf8').equals(cssBuf) && !cssText.includes('\uFFFD'), 'styles.css が正当な UTF-8 である');
  assert.ok(cssText.includes('.grass-frame') && cssText.includes('.grass-cell.lv1 { background: #0e4429;') && cssText.includes('.grass-cell.lv4 { background: #39d353;'), '草の配色が GitHub の緑系になっている');
  console.log('✔ マニフェスト・アイコン・Service Worker が配信される');

  console.log('\n=== [5-i] 学習の草（ヒートマップ） ===');
  const homeHtml = await (await fetch(`${BASE}/`)).text();
  for (const id of ['btnHomeLogo', 'activityCard', 'activityScroll', 'activityGrass', 'activitySummary', 'activityDetail']) {
    assert.ok(homeHtml.includes(`id="${id}"`), `トップHTMLに ${id} がある`);
  }
  assert.ok(homeHtml.includes('class="grass-frame"'), 'GitHub 風の外枠クラスがある');
  assert.ok(homeHtml.includes('<option value="1">1問</option>'), '1問の選択肢がある');
  assert.ok(homeHtml.includes('緑') && !homeHtml.includes('青く濃くなります') && !homeHtml.includes('grass-cell lv5'), '草の説明文・凡例が GitHub 緑系 5段階になっている');
  const oneRec = await post('/api/quest/recommend', { category: 'claude', quickStudy: true, count: 1 });
  assert.strictEqual(oneRec.data.quest.quiz.count, 1, '1問指定で1問のクエストが作られる');
  const grassNodes = new Map([
    ['activityGrass', { innerHTML: '', addEventListener() {} }],
    ['activityScroll', { scrollWidth: 980, scrollLeft: 0 }],
    ['activitySummary', { textContent: '' }],
    ['activityDetail', { textContent: '' }],
    ['activityCard', { hidden: false }],
    ['questRunCard', { hidden: true }],
    ['quizRunCard', { hidden: true }],
    ['completionBanner', { hidden: true }],
    ['questHeroCard', { hidden: false }],
    ['appShell', { dataset: {} }],
    ['btnCompleteQuest', { disabled: false }],
    ['inputAnswer', { value: '' }],
    ['inputMistakeDetail', { value: '' }],
    ['inputQuestionText', { value: '' }]
  ]);
  const grassCtx = vm.createContext({
    document: { addEventListener() {}, getElementById: id => grassNodes.get(id) || null, querySelectorAll: () => [], querySelector: () => null },
    localStorage: { getItem: () => null, setItem() {} },
    window: { scrollTo() {} },
    console
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'public/app.js'), 'utf8'), grassCtx);
  const gToday = new Date();
  const gYesterday = new Date(gToday.getFullYear(), gToday.getMonth(), gToday.getDate() - 1, gToday.getHours(), gToday.getMinutes());
  grassCtx.__hist = [
    { kind: 'quiz', category: 'sc', quizResult: { total: 1 }, completedAt: gToday.toISOString() },
    { kind: 'quest', category: 'nw', nwAnswers: [{ id: '1' }, { id: '2' }, { id: '3' }], completedAt: gToday.toISOString() },
    { kind: 'quiz', category: 'ai', quizResult: { total: 50 }, completedAt: gToday.toISOString() },
    { kind: 'quiz', category: 'sc', quizResult: { total: 40 }, completedAt: 'not-a-date' },
    { kind: 'quiz', category: 'aws', quizResult: { total: 25 }, completedAt: gYesterday.toISOString() }
  ];
  vm.runInContext("renderActivityGrass(document.getElementById('activityGrass'), __hist)", grassCtx);
  const grassHtml = grassNodes.get('activityGrass').innerHTML;
  assert.strictEqual((grassHtml.match(/class="grass-week"/g) || []).length, 53, '53週分の列が連続して並ぶ');
  const monthLabels = grassHtml.match(/<span class="grass-month">\d+月<\/span>/g) || [];
  assert.ok(monthLabels.length >= 11 && monthLabels.length <= 13, '月ラベルが重ならず月ごとに並ぶ');
  assert.strictEqual((grassHtml.match(/class="grass-cell [^"]*today/g) || []).length, 1, '今日セルが1つだけ強調される');
  const todayLabel = `${gToday.getFullYear()}年${gToday.getMonth() + 1}月${gToday.getDate()}日: 4問`;
  const yestLabel = `${gYesterday.getFullYear()}年${gYesterday.getMonth() + 1}月${gYesterday.getDate()}日: 25問`;
  assert.ok(grassHtml.includes(`class="grass-cell lv1 today" data-label="${todayLabel}"`), '今日(4問)が相対的に少ない日として lv1 + today で描画される');
  assert.ok(grassHtml.includes(`class="grass-cell lv4" data-label="${yestLabel}"`), '昨日(25問)が lv4 で描画される');
  assert.strictEqual(grassNodes.get('activitySummary').textContent, '直近1年で 29問・2日学習（今日 4問）');
  assert.strictEqual(grassNodes.get('activityScroll').scrollLeft, 980, '表示時に右端（今日側）へスクロールされる');
  const dayAt = offset => new Date(gToday.getFullYear(), gToday.getMonth(), gToday.getDate() - offset, 12, 0);
  const labelFor = (d, n) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日: ${n}問`;
  const cellLv = (html, d, n) => {
    const label = labelFor(d, n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = html.match(new RegExp(`class="grass-cell lv([0-4])(?: today)?" data-label="${label}"`));
    return m ? Number(m[1]) : null;
  };
  // 1) 20/40/60/80問の4日分布では、20問は lv1 になり 80問だけが lv4 になる
  grassCtx.__spread = [20, 40, 60, 80].map((n, i) => ({ kind: 'quiz', category: 'sc', quizResult: { total: n }, completedAt: dayAt(i).toISOString() }));
  vm.runInContext("renderActivityGrass(document.getElementById('activityGrass'), __spread)", grassCtx);
  const spreadHtml = grassNodes.get('activityGrass').innerHTML;
  assert.deepStrictEqual([20, 40, 60, 80].map((n, i) => cellLv(spreadHtml, dayAt(i), n)), [1, 2, 3, 4], '20/40/60/80問が lv1〜lv4 に相対配分される');
  // 2) 全日同じ20問ならすべて lv1 に揃う
  grassCtx.__tied = [0, 1, 2].map(i => ({ kind: 'quiz', category: 'sc', quizResult: { total: 20 }, completedAt: dayAt(i).toISOString() }));
  vm.runInContext("renderActivityGrass(document.getElementById('activityGrass'), __tied)", grassCtx);
  const tiedHtml = grassNodes.get('activityGrass').innerHTML;
  assert.deepStrictEqual([0, 1, 2].map(i => cellLv(tiedHtml, dayAt(i), 20)), [1, 1, 1], '同数の20問が続く場合はすべて lv1 になる');
  // 3) 1日だけ極端に多い日(200問)があっても95パーセンタイルで通常日の濃さが潰れない
  const outlierCounts = [1, 10, 20, 20, 20, 20, 20, 40, 40, 60, 200];
  grassCtx.__outlier = outlierCounts.map((n, i) => ({ kind: 'quiz', category: 'sc', quizResult: { total: n }, completedAt: dayAt(i).toISOString() }));
  vm.runInContext("renderActivityGrass(document.getElementById('activityGrass'), __outlier)", grassCtx);
  const outlierHtml = grassNodes.get('activityGrass').innerHTML;
  assert.deepStrictEqual(
    outlierCounts.map((n, i) => cellLv(outlierHtml, dayAt(i), n)),
    [1, 1, 2, 2, 2, 2, 2, 3, 3, 4, 4],
    '200問の外れ値があっても20/40/60問が lv2/lv3/lv4 に分かれる'
  );
  // 4) 表示範囲外(2年前)の500問は直近1年の濃さ基準に影響しない
  const twoYearsAgo = new Date(gToday.getFullYear() - 2, gToday.getMonth(), gToday.getDate(), 12, 0);
  grassCtx.__oldOutlier = [
    { kind: 'quiz', category: 'sc', quizResult: { total: 20 }, completedAt: dayAt(0).toISOString() },
    { kind: 'quiz', category: 'sc', quizResult: { total: 40 }, completedAt: dayAt(1).toISOString() },
    { kind: 'quiz', category: 'sc', quizResult: { total: 500 }, completedAt: twoYearsAgo.toISOString() }
  ];
  vm.runInContext("renderActivityGrass(document.getElementById('activityGrass'), __oldOutlier)", grassCtx);
  const oldOutlierHtml = grassNodes.get('activityGrass').innerHTML;
  assert.strictEqual(cellLv(oldOutlierHtml, dayAt(0), 20), 1, '範囲外の500問を無視して20問は lv1');
  assert.strictEqual(cellLv(oldOutlierHtml, dayAt(1), 40), 4, '範囲外の500問を無視して40問は lv4');
  grassCtx.__one = [{ kind: 'quest', category: 'nw', completedAt: gToday.toISOString() }];
  vm.runInContext("renderActivityGrass(document.getElementById('activityGrass'), __one)", grassCtx);
  const oneLabel = `${gToday.getFullYear()}年${gToday.getMonth() + 1}月${gToday.getDate()}日: 1問`;
  assert.ok(grassNodes.get('activityGrass').innerHTML.includes(`class="grass-cell lv1 today" data-label="${oneLabel}"`), '1問の日も lv1 の草が生える');
  vm.runInContext("STATE.quiz = { practice: false, answers: [{ id: 'c1', correct: true }] }; renderActivityGrass(document.getElementById('activityGrass'), [])", grassCtx);
  assert.ok(grassNodes.get('activityGrass').innerHTML.includes(`class="grass-cell lv1 today" data-label="${oneLabel}"`), '1問解答中から即座に今日の草が緑(lv1)になる');
  assert.strictEqual(grassNodes.get('activitySummary').textContent, '直近1年で 1問・1日学習（今日 1問）');
  vm.runInContext("STATE.quiz = { practice: true, answers: [{ id: 'c1', correct: true }] }; renderActivityGrass(document.getElementById('activityGrass'), [])", grassCtx);
  const zeroLabel = `${gToday.getFullYear()}年${gToday.getMonth() + 1}月${gToday.getDate()}日: 0問`;
  assert.ok(grassNodes.get('activityGrass').innerHTML.includes(`class="grass-cell lv0 today" data-label="${zeroLabel}"`), '練習モードの解答では草が増えない');
  vm.runInContext('STATE.quiz = null', grassCtx);
  vm.runInContext("setHidden('quizRunCard', false)", grassCtx);
  assert.strictEqual(grassNodes.get('activityCard').hidden, true, '一問一答の実行中は学習の草を隠す');
  grassNodes.get('activityScroll').scrollLeft = 0;
  vm.runInContext("setHidden('quizRunCard', true); setHidden('completionBanner', false)", grassCtx);
  assert.strictEqual(grassNodes.get('activityCard').hidden, true, '完了画面では学習の草を隠す');
  vm.runInContext("setHidden('completionBanner', true); setHidden('questHeroCard', false)", grassCtx);
  assert.strictEqual(grassNodes.get('activityCard').hidden, false, 'ホーム画面に戻ると学習の草が再表示される');
  assert.strictEqual(grassNodes.get('activityScroll').scrollLeft, 980, '再表示時に右端（今日側）へ再スクロールされる');
  vm.runInContext("setHidden('questRunCard', false)", grassCtx);
  assert.strictEqual(grassNodes.get('activityCard').hidden, true, 'クエスト実行中は学習の草を隠す');
  await vm.runInContext(`(async () => {
    STATE.activeTab = 'review';
    STATE.currentQuest = { id: 'q1' };
    STATE.stopped = false;
    loadRecommendedQuest = () => {};
    updateReviewBadge = () => {};
    loadActivityGrass = () => {};
    stopTimer = () => { STATE.stopped = true; };
    await goHome();
  })()`, grassCtx);
  assert.strictEqual(vm.runInContext('STATE.stopped', grassCtx), true, 'goHome でタイマーが止まる');
  assert.strictEqual(grassNodes.get('questRunCard').hidden, true, 'goHome で問題画面が閉じる');
  assert.strictEqual(grassNodes.get('questHeroCard').hidden, false, 'goHome でホームカードが表示される');
  assert.strictEqual(grassNodes.get('activityCard').hidden, false, 'goHome で学習の草が表示される');
  assert.strictEqual(vm.runInContext('STATE.activeTab', grassCtx), 'quest', 'goHome で学ぶタブに戻る');
  console.log('✔ 学習の草（53週連続・GitHub緑5段階・除外・スクロール・表示制御・ホーム復帰）が正しく動作する');

  console.log('\n=== [6] Jev APIキーの保存・マスク・削除 ===');
  const badTest = await post('/api/settings/test-jev', { apiKey: 'jev_wrong_key_000000' });
  assert.strictEqual(badTest.data.success, false);
  assert.match(badTest.data.error, /無効/);
  assert.strictEqual(badTest.data.errorType, 'auth');
  console.log('✔ 無効なキーの接続テストは分かりやすいエラーになる');

  const saved = await post('/api/settings/jev-key', { apiKey: `  ${VALID_KEY}  ` });
  assert.strictEqual(saved.data.success, true);
  assert.strictEqual(saved.data.keySource, 'saved');
  assert.strictEqual(saved.data.maskedKey, 'jev_••••3456');
  assert.ok(!JSON.stringify(saved.data).includes(VALID_KEY), 'キー全体はレスポンスに含めない');
  const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  assert.strictEqual(config.jevApiKey, VALID_KEY);
  console.log('✔ キーは data/config.json に保存され、画面にはマスク表示のみ');

  const goodTest = await post('/api/settings/test-jev', {});
  assert.strictEqual(goodTest.data.success, true);
  console.log('✔ 保存済みキーで接続テストが成功する');

  const recJev = await post('/api/quest/recommend', { minutes: 20, category: 'all' });
  assert.strictEqual(recJev.data.decisionSource, 'jev');
  const evalJev = await post('/api/history', { category: 'sc', title: 'Jev評価テスト', userAnswer: 'x', isCorrect: true });
  assert.strictEqual(evalJev.data.evaluation.decisionSource, 'jev');
  assert.strictEqual(evalJev.data.evaluation.understandingScore, 4, 'score 2.67 は 4段階の4');
  assert.strictEqual(evalJev.data.evaluation.needsReview, false, 'noul 0.44 (<0.5) は復習不要');
  console.log('✔ キー保存後はクエスト選定と評価に Jev が使われる');

  let jevBefore = jevRequests;
  const recAws20 = await post('/api/quest/recommend', { category: 'aws', awsCourse: 'saa', count: 20, quickStudy: true, format: 'self' });
  assert.strictEqual(recAws20.status, 200);
  assert.strictEqual(recAws20.data.decisionSource, 'jev');
  assert.strictEqual(jevRequests - jevBefore, 1, '開始時の推薦で Jev を1回だけ呼ぶ');
  assert.ok(Array.isArray(recAws20.data.cards) && recAws20.data.cards.length === 20, '20問のデッキを推薦レスポンスで一括返却する');
  assert.strictEqual(recAws20.data.cardsFormat, 'self');
  assert.ok(recAws20.data.cards.every(c => c.exam === 'aws-saa'));

  const recAwsChoice = await post('/api/quest/recommend', { category: 'aws', awsCourse: 'saa', count: 5, quickStudy: true, format: 'choice' });
  assert.strictEqual(recAwsChoice.status, 200);
  assert.strictEqual(recAwsChoice.data.cardsFormat, 'choice');
  assert.strictEqual(recAwsChoice.data.cards.length, 5);
  assert.ok(recAwsChoice.data.cards.every(c => Array.isArray(c.choices) && new Set(c.choices).size === 4 && c.choices.includes(c.answer)));

  jevBefore = jevRequests;
  const awsBatchRes = await post('/api/quiz/answers', {
    answers: recAws20.data.cards.map((c, i) => ({ id: c.id, correct: i % 2 === 0 })),
    title: 'AWS SAA 20問',
    decisionSource: 'jev'
  });
  assert.strictEqual(awsBatchRes.status, 201);
  assert.strictEqual(awsBatchRes.data.evaluation.decisionSource, 'jev');
  assert.strictEqual(jevRequests - jevBefore, 1, '20問まとめ保存でも終了時に Jev を1回だけ呼ぶ');
  console.log('✔ クエスト開始時にN問を一括返却し、Jev は開始時と終了時の1回ずつだけ呼ばれる');

  const { data: backup } = await get('/api/backup');
  assert.ok(!JSON.stringify(backup).includes(VALID_KEY), 'バックアップにキーを含めない');
  console.log('✔ バックアップにAPIキーは含まれない');

  const cleared = await post('/api/settings/jev-key', { apiKey: '' });
  assert.strictEqual(cleared.data.jevConfigured, false);
  const recRule = await post('/api/quest/recommend', { minutes: 20, category: 'all' });
  assert.strictEqual(recRule.data.decisionSource, 'rule');
  console.log('✔ キーを削除するとルール動作に戻る');

  console.log('\n=== [7] 安全性 ===');
  const formPost = await post('/api/settings/jev-key', 'apiKey=evil', { 'Content-Type': 'text/plain' });
  assert.strictEqual(formPost.status, 415);
  const statusRes = await fetch(`${BASE}/api/status`);
  assert.strictEqual(statusRes.headers.get('access-control-allow-origin'), null);
  const traversal = await fetch(`${BASE}/..%2fserver.js`);
  assert.strictEqual(traversal.status, 404);
  const badJson = await post('/api/history', '{broken', { 'Content-Type': 'application/json' });
  assert.strictEqual(badJson.status, 400);
  console.log('✔ JSON以外のPOST拒否 / CORS無効 / public外のファイル非公開 / 不正JSONは400');

  const { SECURITY_HEADERS } = require('./lib/security');
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    assert.strictEqual(statusRes.headers.get(key), value, `${key} ヘッダー`);
  }
  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, 'vercel.json'), 'utf8'));
  const vercelHeaders = Object.fromEntries(vercel.headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value]));
  assert.deepStrictEqual(vercelHeaders, SECURITY_HEADERS, 'vercel.json のセキュリティヘッダーが lib/security.js と一致');
  console.log('✔ セキュリティヘッダー (CSP / HSTS / X-Frame-Options など) がローカル・Vercel で同一');
}

// --- クラウド版 (Supabase) のモック ---
// 本物の Supabase と同じく「トークンの持ち主」と「許可リスト」で行レベルのアクセスを制限する
const SB_ANON_KEY = 'sb_publishable_test_anon_key';
const SB_USERS = {
  'token-alice': { id: 'u-alice', email: 'Alice@Example.com' },
  'token-mallory': { id: 'u-mallory', email: 'mallory@example.com' }
};
const SB_ALLOWED = new Set(['alice@example.com']);
const sbRows = new Map(); // user_id -> data

const mockSupabase = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const user = SB_USERS[(req.headers.authorization || '').replace('Bearer ', '')];
  const send = (status, obj) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (req.headers.apikey !== SB_ANON_KEY) return send(401, { message: 'invalid apikey' });
  if (!user) return send(401, { message: 'invalid JWT' });
  const allowed = SB_ALLOWED.has(user.email.toLowerCase());

  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    if (u.pathname === '/auth/v1/user') return send(200, user);
    if (u.pathname === '/rest/v1/allowed_users') {
      const email = (u.searchParams.get('email') || '').replace('eq.', '');
      // RLS: 自分のメールアドレスの行だけ見える
      return send(200, allowed && email === user.email.toLowerCase() ? [{ email }] : []);
    }
    if (u.pathname === '/rest/v1/user_data' && req.method === 'GET') {
      const id = (u.searchParams.get('user_id') || '').replace('eq.', '');
      return send(200, allowed && id === user.id && sbRows.has(id) ? [{ data: sbRows.get(id) }] : []);
    }
    if (u.pathname === '/rest/v1/user_data' && req.method === 'POST') {
      const row = JSON.parse(body);
      if (!allowed || row.user_id !== user.id) return send(403, { message: 'new row violates row-level security policy' });
      sbRows.set(row.user_id, row.data);
      res.writeHead(201);
      return res.end();
    }
    send(404, {});
  });
});

async function runCloudVerification(base) {
  const call = async (p, { token, body, method } = {}) => {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + p, { method: method || (body !== undefined ? 'POST' : 'GET'), headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  console.log('\n=== [8] クラウド版: 公開設定 ===');
  const config = await call('/api/config');
  assert.strictEqual(config.data.mode, 'cloud');
  assert.strictEqual(config.data.supabaseAnonKey, SB_ANON_KEY);
  assert.ok(!JSON.stringify(config.data).includes(VALID_KEY), 'Jev キーはブラウザに渡さない');
  console.log('✔ ブラウザには Supabase の公開情報だけを渡し、Jev キーは渡さない');

  console.log('\n=== [9] クラウド版: ログインと許可リスト ===');
  assert.strictEqual((await call('/api/status')).status, 401);
  assert.strictEqual((await call('/api/history', { token: 'forged-token' })).status, 401);
  const mallory = await call('/api/registered-items', { token: 'token-mallory' });
  assert.strictEqual(mallory.status, 403);
  assert.match(mallory.data.error, /許可されていません/);
  console.log('✔ 未ログイン・偽トークンは 401、許可リスト外のユーザーは 403');

  const status = await call('/api/status', { token: 'token-alice' });
  assert.strictEqual(status.status, 200);
  assert.strictEqual(status.data.user.email, 'Alice@Example.com');
  assert.strictEqual(status.data.keySource, 'env');
  assert.strictEqual(status.data.keyEditable, false);
  console.log('✔ 許可されたユーザーはログインでき、Jev キーは環境変数から読み込まれる');

  console.log('\n=== [10] クラウド版: データ保存と Jev ===');
  const reg = await call('/api/registered-items', {
    token: 'token-alice',
    body: { type: 'catchup', category: 'sc', title: 'クラウド版テスト記事', source: 'テスト', url: 'javascript:alert(1)' }
  });
  assert.strictEqual(reg.status, 201);
  assert.strictEqual(reg.data.item.url, '', 'javascript: URL は保存しない');
  assert.ok(sbRows.get('u-alice').items.some(i => i.title === 'クラウド版テスト記事'), 'Supabase のユーザー本人の行に保存');
  assert.ok(!sbRows.has('u-mallory'));
  const rec = await call('/api/quest/recommend', { token: 'token-alice', body: { minutes: 20, category: 'all' } });
  assert.strictEqual(rec.data.decisionSource, 'jev');
  console.log('✔ データはユーザー本人の行に保存され、Jev がクエストを選ぶ');

  const setKey = await call('/api/settings/jev-key', { token: 'token-alice', body: { apiKey: 'jev_other' } });
  assert.strictEqual(setKey.status, 409);
  const testOther = await call('/api/settings/test-jev', { token: 'token-alice', body: { apiKey: 'jev_wrong_key_000000' } });
  assert.strictEqual(testOther.data.success, true, '入力されたキーは無視し、環境変数のキーだけをテストする');
  console.log('✔ クラウド版では画面からキーを変更できず、任意のキーでの外部呼び出しもできない');
}

async function runMisconfiguredVerification(base) {
  console.log('\n=== [11] クラウド版: 設定不足時は安全側に倒す ===');
  const config = await (await fetch(`${base}/api/config`)).json();
  assert.strictEqual(config.mode, 'cloud');
  assert.match(config.configError, /SUPABASE_URL/);
  const res = await fetch(`${base}/api/registered-items`);
  assert.strictEqual(res.status, 503);
  console.log('✔ Supabase 未設定の Vercel 環境では、ログインなしで使えてしまうことはなく全 API が 503');
}

// Claude による添削（@anthropic-ai/sdk がインストールされている環境 = CI / Vercel でのみ実行）
async function runReviewVerification(base) {
  console.log('\n=== [12] Claude による記述答案の添削 ===');
  const call = async (p, body) => {
    const res = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const status = await (await fetch(`${base}/api/status`)).json();
  assert.strictEqual(status.reviewConfigured, true);
  const saved = await call('/api/history', {
    itemId: 'written:sc-07_aki-pm-1', category: 'sc', questType: '過去問を解く', title: '令和7年秋期 科目B 問1',
    userAnswer: '設問1: 多要素認証を導入する', isCorrect: true, keywords: '多要素認証、条件付きアクセス',
    questionText: '設問1 不正ログインを防ぐ対策を述べよ。'
  });
  const reviewed = await call('/api/review', { historyId: saved.data.history.id });
  assert.strictEqual(reviewed.status, 200, JSON.stringify(reviewed.data));
  assert.match(reviewed.data.review.feedback, /総合評価/);
  const sent = claudeRequests[claudeRequests.length - 1];
  assert.strictEqual(sent.body.model, 'claude-opus-5');
  assert.strictEqual(sent.body.fallbacks, 'default');
  assert.match(sent.headers['anthropic-beta'] || '', /server-side-fallback-2026-07-01/);
  assert.deepStrictEqual(sent.body.thinking, { type: 'adaptive' });
  const userText = JSON.stringify(sent.body.messages);
  assert.ok(userText.includes('多要素認証を導入する') && userText.includes('不正ログインを防ぐ対策'), '答案と設問を送る');
  const notFound = await call('/api/review', { historyId: 'no-such-history' });
  assert.strictEqual(notFound.status, 404);
  console.log('✔ Claude（claude-opus-5・フォールバック有効）で添削し、結果を学習記録に保存する');
}

function hasAnthropicSdk() {
  try {
    require.resolve('@anthropic-ai/sdk');
    return true;
  } catch (e) {
    return false;
  }
}

function startServer(port, env) {
  const proc = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: {
      ...process.env,
      PORT: String(port),
      JEV_API_URL: `http://127.0.0.1:${MOCK_PORT}/v1/systemone`,
      LQ_TEST_FEED_URL: `http://127.0.0.1:${MOCK_PORT}/feed.xml`,
      ANTHROPIC_API_KEY: '',
      ...env
    },
    stdio: ['ignore', 'ignore', 'inherit']
  });
  return proc;
}

async function waitFor(base) {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${base}/api/config`);
      return;
    } catch (e) {
      await new Promise(r => setTimeout(r, 100));
    }
  }
  throw new Error(`サーバーが起動しませんでした: ${base}`);
}

const MOCK_SB_PORT = 3997;
const CLOUD_PORT = 3996;
const BROKEN_PORT = 3995;
const REVIEW_PORT = 3994;
const reviewDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jev-lq-review-'));
const procs = [];

mockJev.listen(MOCK_PORT, '127.0.0.1', () => mockSupabase.listen(MOCK_SB_PORT, '127.0.0.1', async () => {
  const clearCloudEnv = { SUPABASE_URL: '', SUPABASE_ANON_KEY: '', VERCEL: '' };
  procs.push(startServer(PORT, { ...clearCloudEnv, LQ_DATA_DIR: dataDir, JEV_API_KEY: '' }));
  procs.push(startServer(CLOUD_PORT, {
    SUPABASE_URL: `http://127.0.0.1:${MOCK_SB_PORT}`,
    SUPABASE_ANON_KEY: SB_ANON_KEY,
    LQ_ALLOW_INSECURE_SUPABASE: '1',
    JEV_API_KEY: VALID_KEY,
    VERCEL: ''
  }));
  procs.push(startServer(BROKEN_PORT, { ...clearCloudEnv, VERCEL: '1', JEV_API_KEY: '' }));
  const reviewEnabled = hasAnthropicSdk();
  if (reviewEnabled) {
    procs.push(startServer(REVIEW_PORT, {
      ...clearCloudEnv,
      LQ_DATA_DIR: reviewDataDir,
      JEV_API_KEY: '',
      ANTHROPIC_API_KEY: CLAUDE_TEST_KEY,
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`
    }));
  }

  let exitCode = 0;
  try {
    await waitForServer();
    await runVerification();
    await waitFor(`http://127.0.0.1:${CLOUD_PORT}`);
    await runCloudVerification(`http://127.0.0.1:${CLOUD_PORT}`);
    await waitFor(`http://127.0.0.1:${BROKEN_PORT}`);
    await runMisconfiguredVerification(`http://127.0.0.1:${BROKEN_PORT}`);
    if (reviewEnabled) {
      await waitFor(`http://127.0.0.1:${REVIEW_PORT}`);
      await runReviewVerification(`http://127.0.0.1:${REVIEW_PORT}`);
    } else {
      console.log('\n（@anthropic-ai/sdk が未インストールのため、Claude 添削のテスト [12] は省略しました。CI では npm install 後に実行されます）');
    }

    console.log('\n=========================================');
    console.log('🎉 すべての自動検証をパスしました');
    console.log('=========================================');
  } catch (err) {
    console.error('❌ 検証失敗:', err);
    exitCode = 1;
  } finally {
    procs.forEach(p => p.kill());
    mockJev.close();
    mockSupabase.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(reviewDataDir, { recursive: true, force: true });
    process.exit(exitCode);
  }
}));
