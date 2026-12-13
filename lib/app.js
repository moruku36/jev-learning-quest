// Jev 学習クエスト: HTTP ハンドラー本体
// ローカル (server.js) と Vercel (api/index.js) の両方から同じハンドラーを使う。
//   - local モード: data/ の JSON ファイルに保存、ログインなし（127.0.0.1 でのみ待ち受け）
//   - cloud モード: Supabase Auth (GitHub ログイン + 許可リスト) と Supabase Postgres に保存
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { HttpError } = require('./supabase');
const { applySecurityHeaders } = require('./security');
const {
  JEV_TIMEOUT_MS,
  callJevSystemOne,
  writtenItemId,
  recommendQuestWithJev,
  evaluateResultWithJev
} = require('./quest-engine');
const { QUIZ_EXAMS, QUIZ_SESSIONS, FIELD_GROUPS, SC_WRITTEN, AWS_COURSES, awsCourseInfo, GCP_COURSES, gcpCourseInfo, CLAUDE_COURSES } = require('./content');
const { ACTIVE_CATEGORIES, ARCHIVED_CATEGORIES, withoutArchived } = require('./categories');
const {
  VALID_EXAMS, ALL_GROUPS, quizStats, fieldStats, buildDeck, applyAnswers, addReport, listReports, MAX_DECK_SIZE, REPORT_REASONS
} = require('./quiz');
const { checkKeywords, isReviewConfigured, reviewAnswer } = require('./review');
const { nwProgress, NW_QUESTION_MAP } = require('./content/nw-exams');
const { gradeNetworkAnswer } = require('./nw-grading');

const APP_NAME = 'Jev 学習クエスト';
const APP_VERSION = '1.6.0';
const MAX_BODY_BYTES = 2 * 1024 * 1024;

// Jev を呼ぶ API の簡易レート制限（ユーザーごと・1分あたり）
const JEV_RATE_LIMIT_PER_MIN = 30;
// Claude の添削は1回あたりの費用が大きいので、1時間あたりの回数を別に制限する
const REVIEW_RATE_LIMIT_PER_HOUR = 20;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

function clip(value, max) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function parseJsonBody(req) {
  // Vercel は JSON ボディを req.body に展開済みのことがある
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return Promise.resolve(req.body ? JSON.parse(req.body) : {});
      } catch (err) {
        return Promise.reject(new HttpError(400, 'JSONの形式が正しくありません'));
      }
    }
    return Promise.resolve(req.body || {});
  }
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        req.destroy();
        reject(new HttpError(413, 'データが大きすぎます'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(new HttpError(400, 'JSONの形式が正しくありません'));
      }
    });
    req.on('error', reject);
  });
}

function wantsGzip(req) {
  return Boolean(req && /gzip/.test(req.headers['accept-encoding'] || ''));
}

// 大きな JSON は gzip で返す（転送量が起動・画面切替の待ち時間に直結するため）
function sendBody(req, res, statusCode, body, headers) {
  if (wantsGzip(req) && body.length > 1024) {
    res.writeHead(statusCode, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
    res.end(zlib.gzipSync(body));
    return;
  }
  res.writeHead(statusCode, headers);
  res.end(body);
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  sendBody(res.req, res, statusCode, body, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
}

function maskKey(key) {
  if (!key) return '';
  return key.length <= 8 ? '••••' : `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function describeJevError(result) {
  if (result.reason === 'TIMEOUT') return `タイムアウトしました（${JEV_TIMEOUT_MS / 1000}秒）。ネットワーク環境を確認してください。`;
  if (result.reason === 'NETWORK_ERROR') return `Jev に接続できませんでした: ${result.detail || ''}`;
  if (result.httpStatus === 401 || result.httpStatus === 403) return 'APIキーが無効です。キーをもう一度確認してください。';
  if (result.httpStatus) return `Jev API エラー (HTTP ${result.httpStatus}) ${result.detail || ''}`;
  return 'Jev から想定外の応答がありました。';
}

async function testJevKey(apiKey) {
  const startTime = Date.now();
  const result = await callJevSystemOne({
    apiKey,
    state: 'ユーザーが Jev 学習クエストの接続テストを実行中。',
    questions: {
      ping_check: { type: 'noul', instructions: '接続は正常ですか？' }
    }
  });
  const elapsedMs = Date.now() - startTime;
  if (result.success) {
    return { success: true, elapsedMs, message: `Jev に接続できました（応答 ${elapsedMs}ms）` };
  }
  const errorType = (result.httpStatus === 401 || result.httpStatus === 403) ? 'auth'
    : (result.reason === 'TIMEOUT' || result.reason === 'NETWORK_ERROR') ? 'network' : 'other';
  return { success: false, elapsedMs, errorType, error: describeJevError(result) };
}

/**
 * @param {object} options
 * @param {'local'|'cloud'} options.mode
 * @param {object|null} options.storage  createFileStorage() / createSupabaseBackend() の戻り値。null は設定不備
 * @param {string} [options.publicDir]   local モードで配信する静的ファイルのフォルダ
 * @param {object} [options.publicConfig] ブラウザに渡してよい設定（Supabase URL と公開キー）
 * @param {string} [options.configError]  cloud モードで設定が足りない場合の説明
 */
function createApp({ mode, storage, publicDir, publicConfig = {}, configError }) {
  const isCloud = mode === 'cloud';
  const rateBuckets = new Map();

  function getJevKeyInfo() {
    const envKey = (process.env.JEV_API_KEY || '').trim();
    if (envKey) return { key: envKey, source: 'env' };
    const savedKey = storage && storage.keyStore ? storage.keyStore.get() : '';
    if (savedKey) return { key: savedKey, source: 'saved' };
    return { key: '', source: 'none' };
  }

  function jevStatusPayload() {
    const info = getJevKeyInfo();
    return {
      jevConfigured: Boolean(info.key),
      keySource: info.source, // 'env' | 'saved' | 'none'
      keyEditable: Boolean(storage && storage.keyStore) && info.source !== 'env',
      maskedKey: maskKey(info.key)
    };
  }

  function checkRateLimit(userKey) {
    const now = Date.now();
    const bucket = rateBuckets.get(userKey) || [];
    const recent = bucket.filter(t => now - t < 60 * 1000);
    if (recent.length >= JEV_RATE_LIMIT_PER_MIN) {
      throw new HttpError(429, '短時間にリクエストが多すぎます。1分ほど待ってから再度お試しください');
    }
    recent.push(now);
    rateBuckets.set(userKey, recent);
  }

  function checkReviewRateLimit(userKey) {
    const key = `review:${userKey}`;
    const now = Date.now();
    const recent = (rateBuckets.get(key) || []).filter(t => now - t < 60 * 60 * 1000);
    if (recent.length >= REVIEW_RATE_LIMIT_PER_HOUR) {
      throw new HttpError(429, `添削は1時間に${REVIEW_RATE_LIMIT_PER_HOUR}回までです。しばらく待ってから再度お試しください`);
    }
    recent.push(now);
    rateBuckets.set(key, recent);
  }

  const GZIP_STATIC = new Set(['.html', '.css', '.js', '.json', '.svg', '.webmanifest']);
  function serveStatic(req, res, pathname) {
    const filePath = path.resolve(publicDir, '.' + (pathname === '/' ? '/index.html' : decodeURIComponent(pathname)));
    if (!filePath.startsWith(publicDir + path.sep) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      sendJson(res, 404, { error: 'Not Found' });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const stat = fs.statSync(filePath);
    const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
    // 画像アセットは内容が変わらないので長くキャッシュし、画面資産は ETag で再検証だけにする
    const cacheControl = ext === '.webp' || ext === '.png'
      ? 'public, max-age=604800, immutable'
      : 'no-cache';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': cacheControl });
      res.end();
      return;
    }
    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      ETag: etag,
      'Cache-Control': cacheControl
    };
    if (GZIP_STATIC.has(ext) && wantsGzip(req) && stat.size > 1024) {
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
      res.end(zlib.gzipSync(fs.readFileSync(filePath)));
      return;
    }
    res.writeHead(200, headers);
    res.end(fs.readFileSync(filePath));
  }

  return async function handler(req, res) {
    res.req = req; // sendJson / 静的配信が gzip 可否と再検証を見られるようにする
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    applySecurityHeaders(res);

    try {
      // ブラウザに渡す公開設定（ログイン前に必要なので認証不要）
      if (req.method === 'GET' && pathname === '/api/config') {
        sendJson(res, 200, {
          appName: APP_NAME,
          version: APP_VERSION,
          mode,
          configError: configError || null,
          supabaseUrl: publicConfig.supabaseUrl || null,
          supabaseAnonKey: publicConfig.supabaseAnonKey || null
        });
        return;
      }

      if (!pathname.startsWith('/api/')) {
        // Vercel では静的ファイルは CDN が配信するので、ここに来るのはローカル実行時のみ
        if (publicDir && req.method === 'GET') {
          serveStatic(req, res, pathname);
          return;
        }
        sendJson(res, 404, { error: 'Not Found' });
        return;
      }

      if (!storage) {
        throw new HttpError(503, configError || 'サーバーの設定が完了していません');
      }

      // 書き込み系APIは JSON のみ受け付ける（フォームを使ったクロスサイト送信を防ぐ）
      if (req.method === 'POST' && !(req.headers['content-type'] || '').includes('application/json')) {
        throw new HttpError(415, 'Content-Type は application/json を指定してください');
      }

      // cloud モードでは全 API にログインと許可リストを要求する
      const ctx = { user: null, token: null };
      if (isCloud) {
        const authHeader = req.headers.authorization || '';
        ctx.token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        ctx.user = await storage.authenticate(ctx.token);
      }
      const userKey = ctx.user ? ctx.user.id : 'local';

      // 1. アプリ / Jev の状態 (キーそのものは返さない)
      if (req.method === 'GET' && pathname === '/api/status') {
        sendJson(res, 200, {
          appName: APP_NAME,
          version: APP_VERSION,
          mode,
          user: ctx.user ? { email: ctx.user.email } : null,
          reviewConfigured: isReviewConfigured(),
          ...jevStatusPayload()
        });
        return;
      }

      // 1-b. Jev APIキーの保存 / 削除（local モードのみ）
      if (req.method === 'POST' && pathname === '/api/settings/jev-key') {
        const body = await parseJsonBody(req);
        const status = jevStatusPayload();
        if (!status.keyEditable) {
          sendJson(res, 409, {
            success: false,
            error: isCloud
              ? 'クラウド版では、APIキーを Vercel の環境変数 JEV_API_KEY に設定してください（画面からは変更できません）。'
              : '環境変数 JEV_API_KEY が設定されているため、画面からは変更できません。',
            ...status
          });
          return;
        }
        const apiKey = clip(body.apiKey, 500);
        storage.keyStore.set(apiKey);
        sendJson(res, 200, {
          success: true,
          message: apiKey ? 'Jev APIキーを保存しました' : 'Jev APIキーを削除しました（ルールで動作します）',
          ...jevStatusPayload()
        });
        return;
      }

      // 1-c. Jev API 接続テスト（cloud モードでは設定済みのキーのみテスト可能）
      if (req.method === 'POST' && pathname === '/api/settings/test-jev') {
        const body = await parseJsonBody(req);
        checkRateLimit(userKey);
        const inputKey = isCloud ? '' : clip(body.apiKey, 500);
        const testKey = inputKey || getJevKeyInfo().key;
        if (!testKey) {
          sendJson(res, 400, { success: false, error: isCloud ? 'JEV_API_KEY が設定されていません。' : 'APIキーを入力してください。' });
          return;
        }
        sendJson(res, 200, await testJevKey(testKey));
        return;
      }

      // 2. 今日のクエスト推薦 (Jev Choice or ルールベース)
      if (req.method === 'POST' && pathname === '/api/quest/recommend') {
        const body = await parseJsonBody(req);
        const apiKey = getJevKeyInfo().key;
        if (apiKey) checkRateLimit(userKey);
        const store = await storage.load(ctx);
        const minutes = Math.min(Math.max(parseInt(body.minutes, 10) || 20, 5), 180);
        // 旧分野（ai / cloud / security）は選べない。古い画面から届いた場合は「すべて」として扱う
        const category = ACTIVE_CATEGORIES.concat('all').includes(body.category) ? body.category : 'all';
        const goal = ['balance', 'weakness', 'exercise', 'input'].includes(body.goal) ? body.goal : 'balance';
        const awsCourse = ['all', ...AWS_COURSES.map(c => c.id)].includes(body.awsCourse) ? body.awsCourse : 'all';
        const gcpCourse = ['all', ...GCP_COURSES.map(c => c.id)].includes(body.gcpCourse) ? body.gcpCourse : 'all';

        const claudeCourse = ['all', ...CLAUDE_COURSES.map(c => c.id)].includes(body.claudeCourse) ? body.claudeCourse : 'all';
        const count = Math.min(Math.max(parseInt(body.count, 10) || 20, 1), MAX_DECK_SIZE);
        const format = body.format === 'choice' ? 'choice' : 'self';
        const result = await recommendQuestWithJev({ store, category, minutes, goal, apiKey, awsCourse, gcpCourse, claudeCourse, count:body.count == null ? undefined : count, quickStudy:body.quickStudy === true });
        if (result.quest && result.quest.quiz) {
          result.cards = buildDeck(store, { ...result.quest.quiz, format });
          result.cardsFormat = format;
        }
        sendJson(res, 200, result);
        return;
      }

      // 3. クエスト結果の保存
      if (req.method === 'POST' && pathname === '/api/history') {
        const body = await parseJsonBody(req);
        const apiKey = getJevKeyInfo().key;
        if (apiKey) checkRateLimit(userKey);
        const store = await storage.load(ctx);
        const nwQuestion = NW_QUESTION_MAP.get(clip(body.itemId, 100));
        const nwGrade = nwQuestion ? gradeNetworkAnswer(nwQuestion, body) : null;
        const isCorrect = nwGrade ? nwGrade.isCorrect : body.isCorrect === true || body.isCorrect === 'true';

        const resultData = {
          title: clip(body.title, 300),
          category: nwQuestion ? 'nw' : clip(body.category, 20),
          isCorrect,
          mistakeReason: clip(body.mistakeReason, 50),
          mistakeDetail: clip(body.mistakeDetail, 2000),
          notes: clip(body.notes, 2000),
          userAnswer: nwGrade ? nwGrade.userAnswer : clip(body.userAnswer, 10000)
        };

        // 解答例のキーワードとの照合（記述式の採点補助）
        const item = store.items.find(i => i.id === clip(body.itemId, 100));
        const keywords = clip(body.keywords, 1000) || (item && item.keywords) || '';
        const keywordResult = checkKeywords(resultData.userAnswer, keywords);
        if (keywordResult && keywordResult.missing.length) {
          resultData.mistakeDetail = `${resultData.mistakeDetail}（解答例のキーワードで答案に無かったもの: ${keywordResult.missing.join('、')}）`.trim();
        }

        // Jev Score / Noul または ルールベースで判定
        const evalRes = await evaluateResultWithJev({ resultData, apiKey: nwQuestion ? '' : apiKey });

        const newHistory = {
          id: `hist_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          itemId: clip(body.itemId, 100) || null,
          retryOf: clip(body.retryOf, 100) || null,
          category: resultData.category || 'sc',
          questType: clip(body.questType, 50) || '演習',
          title: resultData.title || '完了クエスト',
          minutes: parseInt(body.minutes, 10) || 15,
          reason: clip(body.reason, 1000),
          criteria: clip(body.criteria, 1000),
          decisionSource: clip(body.decisionSource, 30) || evalRes.decisionSource,
          userAnswer: resultData.userAnswer,
          ...(nwGrade ? { nwAnswers:nwGrade.answers, gradingMode:nwGrade.mode, nwScore:nwGrade.score } : {}),
          isCorrect,
          mistakeReason: resultData.mistakeReason, // 読み落とし / 知識不足 / 設問要求とのずれ / 時間不足
          mistakeDetail: resultData.mistakeDetail,
          notes: resultData.notes,
          questionText: clip(body.questionText, 5000),
          keywords,
          keywordResult,
          understandingScore: evalRes.understandingScore,
          noulNeedsReview: evalRes.needsReview,
          reviewIntervalDays: evalRes.needsReview ? (isCorrect ? 7 : 3) : 14,
          nextReviewDate: evalRes.needsReview
            ? new Date(Date.now() + (isCorrect ? 7 : 3) * 86400000).toISOString()
            : null,
          isSample: false,
          completedAt: new Date().toISOString()
        };

        // 再挑戦で正解できたら、元の誤答を「克服済み」にして復習リストから外す
        let resolvedHistoryId = null;
        if (newHistory.retryOf) {
          const original = store.history.find(h => h.id === newHistory.retryOf);
          if (original) {
            if (isCorrect) {
              original.resolved = true;
              original.resolvedAt = newHistory.completedAt;
              resolvedHistoryId = original.id;
            } else {
              // 再び誤答した場合は数日後にもう一度出題する
              original.nextReviewDate = new Date(Date.now() + 3 * 86400000).toISOString();
            }
          }
        }

        // Repeated failures on one NW question are preserved as history, but a
        // successful retry resolves every outstanding failure for that unit.
        if (isCorrect && NW_QUESTION_MAP.has(newHistory.itemId)) {
          for (const previous of store.history) {
            if (previous.itemId === newHistory.itemId && !previous.isCorrect && !previous.resolved) {
              previous.resolved = true;
              previous.resolvedAt = newHistory.completedAt;
              resolvedHistoryId = resolvedHistoryId || previous.id;
            }
          }
        }

        store.history.unshift(newHistory);
        await storage.save(ctx, store);

        // 演習後に初めて解答ポイントを見せる
        sendJson(res, 201, {
          success: true,
          history: newHistory,
          evaluation: evalRes,
          resolvedHistoryId,
          keywordResult,
          answerNotes: item ? item.notes || '' : ''
        });
        return;
      }

      // 3-a. Claude による記述答案の添削（ANTHROPIC_API_KEY が設定されている場合のみ）
      if (req.method === 'POST' && pathname === '/api/review') {
        const body = await parseJsonBody(req);
        if (!isReviewConfigured()) {
          sendJson(res, 503, { success: false, error: '添削機能が設定されていません（管理者が環境変数 ANTHROPIC_API_KEY を設定すると使えます）' });
          return;
        }
        const store = await storage.load(ctx);
        const target = store.history.find(h => h.id === clip(body.historyId, 100));
        if (!target || !target.userAnswer || target.kind === 'quiz') {
          sendJson(res, 404, { success: false, error: '添削する答案が見つかりません' });
          return;
        }
        checkReviewRateLimit(userKey);
        const item = store.items.find(i => i.id === target.itemId);
        const questionText = clip(body.questionText, 5000) || target.questionText || (item && item.questionText) || '';
        const modelAnswer = clip(body.modelAnswer, 5000) || target.keywords || (item && item.notes) || '';
        const result = await reviewAnswer({ title: target.title, questionText, modelAnswer, userAnswer: target.userAnswer });
        if (!result.ok) {
          sendJson(res, result.status, { success: false, error: result.error });
          return;
        }
        target.review = { feedback: result.feedback, model: result.model, reviewedAt: new Date().toISOString() };
        await storage.save(ctx, store);
        sendJson(res, 200, { success: true, review: target.review });
        return;
      }

      // 3-b. 同梱教材の一覧（一問一答の進捗・分野別の正答率・報告、AI レポートと午後/科目B の状況）
      if (req.method === 'GET' && pathname === '/api/content') {
        const store = await storage.load(ctx);
        const readDone = new Set(store.history.filter(h => h.isCorrect && h.itemId).map(h => h.itemId));
        const attempted = new Set(store.history.filter(h => h.itemId).map(h => h.itemId));
        const stats = quizStats(store);
        sendJson(res, 200, {
          quiz: {
            // exams / stats / fields は従来どおり IPA（応用情報・支援士）のみ。AWS は aws にコース別で返す
            exams: Object.fromEntries(Object.entries(QUIZ_EXAMS).filter(([, e]) => e.family === 'ipa')
              .map(([key, e]) => [key, { name: e.name, description: e.description, site: e.site }])),
            sessions: QUIZ_SESSIONS,
            groups: FIELD_GROUPS.map(g => ({ id: g.id, name: g.name, area: g.area })),
            stats,
            fields: fieldStats(store),
            reports: listReports(store),
            reportReasons: REPORT_REASONS
          },
          aws: {
            courses: awsCourseInfo().map(c => ({
              ...c,
              stats: stats[c.exam],
              fields: fieldStats(store, { exam: c.exam })
            })),
            stats: stats.aws
          },
          claude: { courses: CLAUDE_COURSES.map(c => ({...c, stats:stats[c.exam], fields:fieldStats(store,{exam:c.exam})})), stats: stats.claude, fields: fieldStats(store, {exam:'claude'}) },
          gcp: {
            courses: gcpCourseInfo().map(c => ({ ...c, stats: stats[c.exam], fields: fieldStats(store, { exam: c.exam }) })),
            stats: stats.gcp
          },
          // 画面が使う項目だけ返す（出典メタ等の未使用項目を落として転送量を減らす）
          network: nwProgress(store.history).map(q => ({
            id: q.id, itemId: q.itemId, year: q.year, session: q.session, part: q.part, no: q.no,
            title: q.title, sourceLabel: q.sourceLabel, sourcePage: q.sourcePage,
            questionPdf: q.questionPdf, answerPdf: q.answerPdf, pdfPage: q.pdfPage, pdfPages: q.pdfPages,
            answerImages: q.answerImages, answerPages: q.answerPages, images: q.images,
            correctChoice: q.correctChoice, sections: q.sections,
            minutes: q.minutes, note: q.note, kind: q.kind,
            attempted: q.attempted, done: q.done, historyId: q.historyId
          })),
          written: SC_WRITTEN.map(w => ({
            ...w,
            itemId: writtenItemId(w),
            attempted: attempted.has(writtenItemId(w)),
            done: readDone.has(writtenItemId(w))
          })),
          reviewConfigured: isReviewConfigured()
        });
        return;
      }

      // 3-c. 一問一答の出題（答えも一緒に返し、画面側で「答えを見る」まで隠す）
      if (req.method === 'GET' && pathname === '/api/quiz/deck') {
        const store = await storage.load(ctx);
        const q = url.searchParams;
        // exam: all=IPA全体（従来どおり）/ aws=AWS全コース / sc・ap・aws-clf・aws-saa・aws-sap=個別
        const exam = VALID_EXAMS.includes(q.get('exam')) ? q.get('exam') : 'all';
        const session = QUIZ_SESSIONS.some(s => s.session === q.get('session')) ? q.get('session') : 'all';
        const group = ALL_GROUPS.some(g => g.id === q.get('group')) ? q.get('group') : 'all';
        const mode = ['mix', 'new', 'review', 'weak', 'practice'].includes(q.get('mode')) ? q.get('mode') : 'mix';
        const format = q.get('format') === 'choice' ? 'choice' : 'self';
        const count = Math.min(Math.max(parseInt(q.get('count'), 10) || 10, 1), MAX_DECK_SIZE);
        sendJson(res, 200, { cards: buildDeck(store, { exam, session, group, mode, count, format }) });
        return;
      }

      // 3-e. 「この問題おかしい？」の報告と削除
      if (req.method === 'POST' && pathname === '/api/quiz/reports') {
        const body = await parseJsonBody(req);
        const store = await storage.load(ctx);
        const report = addReport(store, { cardId: clip(body.cardId, 60), reason: clip(body.reason, 50), note: clip(body.note, 500) });
        if (!report) {
          sendJson(res, 400, { success: false, error: '該当する問題がありません' });
          return;
        }
        await storage.save(ctx, store);
        sendJson(res, 201, { success: true, report });
        return;
      }
      if (req.method === 'POST' && pathname === '/api/quiz/reports/delete') {
        const body = await parseJsonBody(req);
        const store = await storage.load(ctx);
        const before = Array.isArray(store.quizReports) ? store.quizReports.length : 0;
        store.quizReports = (store.quizReports || []).filter(r => r.id !== clip(body.reportId, 100));
        await storage.save(ctx, store);
        sendJson(res, 200, { success: true, removed: before - store.quizReports.length });
        return;
      }

      // 3-d. 一問一答の結果を保存（カードごとの進捗 + 学習記録1件）
      if (req.method === 'POST' && pathname === '/api/quiz/answers') {
        const body = await parseJsonBody(req);
        if (!Array.isArray(body.answers) || body.answers.length === 0 || body.answers.length > MAX_DECK_SIZE) {
          sendJson(res, 400, { error: `answers は1〜${MAX_DECK_SIZE}件で指定してください` });
          return;
        }
        const apiKey = getJevKeyInfo().key;
        if (apiKey) checkRateLimit(userKey);
        const store = await storage.load(ctx);
        const answers = body.answers.map(a => ({
          id: clip(a && a.id, 60),
          correct: Boolean(a && a.correct === true),
          confidence: ['high', 'medium', 'low'].includes(a && a.confidence) ? a.confidence : null,
          mistakeReason: clip(a && a.mistakeReason, 50)
        }));
        const results = applyAnswers(store, answers);
        if (results.length === 0) {
          sendJson(res, 400, { error: '該当する問題がありません' });
          return;
        }

        // 同じ資格の結果は分野別に記録し、従来の IPA / 混在結果は sc に記録する。
        const firstFamily = results[0].card.family;
        const family = results.every(r => r.card.family === firstFamily) ? firstFamily : 'ipa';
        const historyCategory = family === 'ipa' ? 'sc' : family;
        const courses = [...new Set(results.map(r => r.card.exam))];
        const correctCount = results.filter(r => r.correct).length;
        const wrongResults = results.filter(r => !r.correct);
        const wrong = wrongResults.map(r => ({ ...r.card, mistakeReason: r.mistakeReason }));
        const lowConfidenceCorrect = results.filter(r => r.correct && r.confidence === 'low').length;
        const mistakeCounts = {};
        wrongResults.forEach(r => { mistakeCounts[r.mistakeReason] = (mistakeCounts[r.mistakeReason] || 0) + 1; });
        const leadingMistake = Object.entries(mistakeCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
        const rate = correctCount / results.length;
        const isCorrect = rate >= 0.8;
        const title = clip(body.title, 300) || '一問一答';
        const summary = `${results.length}問中${correctCount}問正解（正答率${Math.round(rate * 100)}%）`;
        const wrongList = wrong.slice(0, 10).map(c => `・${c.sourceLabel} ${c.topic}`).join('\n');

        const evalRes = await evaluateResultWithJev({
          apiKey,
          resultData: {
            title,
            category: historyCategory,
            isCorrect,
            mistakeReason: leadingMistake || (isCorrect ? '' : '知識不足'),
            mistakeDetail: wrong.length ? `${summary}。間違えたテーマ:\n${wrongList}` : summary,
            userAnswer: summary
          }
        });
        // ルール判定のときは正答率から理解度を決める（9割以上: 4 / 8割以上: 3 / 5割以上: 2 / それ未満: 1）
        if (evalRes.decisionSource !== 'jev') {
          evalRes.understandingScore = rate >= 0.9 ? 4 : rate >= 0.8 ? 3 : rate >= 0.5 ? 2 : 1;
          evalRes.needsReview = wrong.length > 0;
        }

        const newHistory = {
          id: `hist_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          kind: 'quiz',
          itemId: null,
          retryOf: null,
          category: historyCategory,
          questType: '一問一答',
          title,
          minutes: parseInt(body.minutes, 10) || results.length,
          reason: clip(body.reason, 1000),
          criteria: clip(body.criteria, 1000),
          decisionSource: clip(body.decisionSource, 30) || evalRes.decisionSource,
          userAnswer: summary,
          isCorrect,
          mistakeReason: leadingMistake || (isCorrect ? '' : '知識不足'),
          mistakeDetail: wrong.length
            ? `間違えた問題: ${wrong.map(c => `${c.topic}${c.mistakeReason ? `（${c.mistakeReason}）` : ''}`).slice(0, 10).join('、')}`
            : '',
          notes: '',
          quizResult: {
            total: results.length,
            correct: correctCount,
            wrongIds: wrong.map(c => c.id),
            courses,
            lowConfidenceCorrect,
            mistakeCounts,
            format: body.format === 'choice' ? 'choice' : 'self'
          },
          understandingScore: evalRes.understandingScore,
          noulNeedsReview: evalRes.needsReview,
          reviewIntervalDays: null,
          nextReviewDate: null, // 復習はカードごとの間隔反復で行う
          isSample: false,
          completedAt: new Date().toISOString()
        };
        store.history.unshift(newHistory);
        await storage.save(ctx, store);

        sendJson(res, 201, {
          success: true,
          history: newHistory,
          evaluation: evalRes,
          summary,
          wrongCards: wrong,
          stats: quizStats(store),
          weakFields: fieldStats(store, { exam: family === 'ipa' ? 'all' : family }).filter(f => f.weak)
        });
        return;
      }

      // 4. 学習履歴一覧の取得
      if (req.method === 'GET' && pathname === '/api/history') {
        const store = await storage.load(ctx);
        // 旧分野（AI・クラウド・セキュリティ）の履歴はデータに残すが、画面向けの一覧・集計には出さない
        const stats = quizStats(store);
        sendJson(res, 200, {
          history: withoutArchived(store.history),
          quizStats: stats.all,
          awsStats: stats.aws,
          gcpStats: stats.gcp,
          claudeStats: stats.claude,
          courseStats: Object.fromEntries(AWS_COURSES.map(c => [c.id, stats[c.exam]])),
          gcpCourseStats: Object.fromEntries(GCP_COURSES.map(c => [c.id, stats[c.exam]])),
          archivedCategories: ARCHIVED_CATEGORIES
        });
        return;
      }

      // 5. 登録アイテム（過去問・キャッチアップ）の一覧取得
      if (req.method === 'GET' && pathname === '/api/registered-items') {
        const store = await storage.load(ctx);
        sendJson(res, 200, { items: withoutArchived(store.items), archivedCategories: ARCHIVED_CATEGORIES });
        return;
      }

      // 6. 新規アイテムの登録（過去問 または 技術情報キャッチアップ）
      if (req.method === 'POST' && pathname === '/api/registered-items') {
        const body = await parseJsonBody(req);
        const title = clip(body.title, 300);
        const category = ACTIVE_CATEGORIES.includes(body.category) ? body.category : '';
        if (!title || !category) {
          sendJson(res, 400, { error: 'タイトルと分野は必須です' });
          return;
        }
        const itemUrl = clip(body.url, 1000);

        const store = await storage.load(ctx);
        const newItem = {
          id: `item_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          type: body.type === 'sc_past_paper' ? 'sc_past_paper' : 'catchup',
          category,
          title,
          source: clip(body.source, 300),
          // javascript: などの危険なスキームは保存しない
          url: /^https?:\/\//i.test(itemUrl) ? itemUrl : '',
          publishedDate: clip(body.publishedDate, 20),
          questionText: clip(body.questionText, 5000),
          userAnswer: clip(body.userAnswer, 10000),
          notes: clip(body.notes, 5000),
          keywords: clip(body.keywords, 1000), // 解答例の採点キーワード（「、」区切り）
          practicalValue: ['high', 'medium', 'low'].includes(body.practicalValue) ? body.practicalValue : 'medium',
          needsReview: body.needsReview === true || body.needsReview === 'true',
          nextAction: clip(body.nextAction, 50) || '既存知識と比較する', // 試す, 設定を確認する, 既存知識と比較する, チーム向けに説明する
          isSample: false,
          createdAt: new Date().toISOString()
        };

        store.items.unshift(newItem);
        await storage.save(ctx, store);

        sendJson(res, 201, { success: true, item: newItem });
        return;
      }

      // 8. データのエクスポート / バックアップ (APIキーは含めない)
      if (req.method === 'GET' && pathname === '/api/backup') {
        const store = await storage.load(ctx);
        const date = new Date().toISOString().slice(0, 10);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="jev_learning_quest_backup_${date}.json"`,
          'Cache-Control': 'no-store'
        });
        res.end(JSON.stringify(store, null, 2));
        return;
      }

      // 9. データのインポート
      if (req.method === 'POST' && pathname === '/api/backup') {
        const body = await parseJsonBody(req);
        if (!Array.isArray(body.items) || !Array.isArray(body.history)) {
          sendJson(res, 400, { error: 'バックアップファイルの形式が正しくありません' });
          return;
        }
        const restored = { items: body.items, history: body.history };
        if (body.quizProgress && typeof body.quizProgress === 'object' && !Array.isArray(body.quizProgress)) {
          restored.quizProgress = body.quizProgress;
        }
        if (Array.isArray(body.quizReports)) restored.quizReports = body.quizReports.slice(0, 200);
        await storage.save(ctx, restored);
        sendJson(res, 200, { success: true, message: `データを復元しました（素材 ${body.items.length}件 / 記録 ${body.history.length}件）` });
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { success: false, error: err.message });
        return;
      }
      console.error('Server Error:', err);
      // 内部エラーの詳細はクライアントに返さない
      sendJson(res, 500, { success: false, error: 'サーバー内部でエラーが発生しました' });
    }
  };
}

module.exports = { createApp, APP_NAME, APP_VERSION };
