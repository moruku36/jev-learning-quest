// Jev 学習クエスト - フロントエンド

const STATE = {
  activeTab: 'quest',
  currentQuest: null,
  questRequestId: 0,
  allCandidates: [],
  jev: { jevConfigured: false, keySource: 'none', maskedKey: '' },
  conditions: {
    minutes: 20,
    count: 20,
    quickStudy: true,
    category: 'all',
    awsCourse: 'all',
    gcpCourse: 'all',
    claudeCourse: 'all',
    goal: 'balance'
  },
  timer: {
    intervalId: null,
    totalSeconds: 20 * 60,
    remainingSeconds: 20 * 60,
    isRunning: false
  },
  isCorrect: true,
  mistakeReason: '読み落とし',
  // 一問一答の実行状態
  quiz: null,
  library: null,
  libraryRendered: false,
  libraryPromise: null,
  jevChecked: false,
  badgeAt: 0,
  reviewLoadedAt: 0,
  historyData: null,
  historyAt: 0,
  historyPromise: null
};

// 旧分野（AI・クラウド・セキュリティ）は、学習履歴などのデータには残すが画面・おすすめ・集計には出さない。
// lib/categories.js の ARCHIVED_CATEGORIES と同じ内容にすること（test_aws_courses.js が一致を確認する）。
const ARCHIVED_CATEGORIES = ['ai', 'cloud', 'security'];
function isArchivedCategory(category) {
  return ARCHIVED_CATEGORIES.includes(category);
}

// 名前は、過去の記録を表示するときに参照切れにならないよう旧分野も残している（分野の選択肢には出さない）
const CATEGORY_NAMES = {
  nw: 'ネットワークスペシャリスト',
  sc: '支援士',
  aws: 'AWS',
  gcp: 'GCP',
  claude: 'Claude',
  fe: '基本情報',
  'g-kentei': 'G検定',
  ai: 'AI',
  cloud: 'クラウド',
  security: 'セキュリティ'
};

const AWS_COURSE_UI = [
  { id: 'aif', exam: 'aws-aif', label: '基礎AI AIF-C01' },
  { id: 'clf', exam: 'aws-clf', label: '基礎 CLF-C02' },
  { id: 'saa', exam: 'aws-saa', label: '設計・中級 SAA-C03' },
  { id: 'sap', exam: 'aws-sap', label: '設計・上級 SAP-C02' }
];
const GCP_COURSE_UI = [
  { id: 'gai', exam: 'gcp-gai', label: '基礎AI Generative AI Leader' },
  { id: 'cdl', exam: 'gcp-cdl', label: '基礎 Cloud Digital Leader' },
  { id: 'ace', exam: 'gcp-ace', label: '管理・中級 Associate Cloud Engineer' },
  { id: 'adp', exam: 'gcp-adp', label: 'データ・中級 Associate Data Practitioner' },
  { id: 'pca', exam: 'gcp-pca', label: '設計・上級 Professional Cloud Architect' },
  { id: 'pcse', exam: 'gcp-pcse', label: 'Professional Cloud Security Engineer' },
  { id: 'psoe', exam: 'gcp-psoe', label: 'Professional Security Operations Engineer' },
  { id: 'pmle', exam: 'gcp-pmle', label: 'Professional Machine Learning Engineer' }
];

const SCORE_LABELS = ['-', '基礎から見直し', '要復習', '概ね理解', 'しっかり理解'];

const DECISION_LABELS = {
  jev: { text: '🧠 Jev が選定', cls: 'jev' },
  rule: { text: '📋 ルールで選定', cls: 'rule' },
  rule_fallback: { text: '⚠️ Jev 接続失敗 → ルールで選定', cls: 'warn' },
  manual: { text: '👆 自分で選択', cls: 'rule' }
};

const STUDY_EXAM_IDS = ['fe', 'g-kentei'];
const SETUP_DISMISS_KEY = 'jlq.setupDismissed';

// クラウド版のログイン (Supabase Auth)。バージョン固定 + SRI で改ざんされたスクリプトを読み込まない
const SUPABASE_JS = {
  src: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.0/dist/umd/supabase.js',
  integrity: 'sha384-xPW3QHswsICVC2mW6BFNwMbhpLkbZ133fKOhxNx3QGGgAOJfL3O9t8r2aWn1aez6'
};

const AUTH = {
  mode: 'local',
  client: null,
  session: null
};

document.addEventListener('DOMContentLoaded', async () => {
  initTabs();
  initFilterPills();
  initHeroActions();
  initRunMode();
  initSettings();
  initAuthButtons();
  initQuiz();
  initLibrary();
  initActivityGrass();
  initOffline();
  registerServiceWorker();

  const ready = await initAuth();
  if (ready) await startApp();
});

function scheduleIdle(fn) {
  if ('requestIdleCallback' in window) requestIdleCallback(() => fn(), { timeout: 2000 });
  else setTimeout(fn, 300);
}

async function startApp() {
  setHidden('authScreen', true);
  setHidden('appShell', false);
  STATE.offline = false;
  updateOfflineUi();
  // ヒーロー（今日のクエスト）を最優先し、独立した取得は並列に行う
  await Promise.all([checkJevStatus(), loadRecommendedQuest(), updateReviewBadge(), loadActivityGrass()]);
  // オフラインで解いた結果を送り、次のオフラインに備えて問題を取っておく
  await flushPendingQuizResults();
  // 教材一覧は必要になってから取得し、オフライン用の問題だけ先に用意する。
  scheduleIdle(refreshOfflineDeck);
}

// --- 認証 (クラウド版のみ) ---
function loadScript({ src, integrity }) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.integrity = integrity;
    script.crossOrigin = 'anonymous';
    script.referrerPolicy = 'no-referrer';
    script.onload = resolve;
    script.onerror = () => reject(new Error('ログイン用スクリプトを読み込めませんでした'));
    document.head.appendChild(script);
  });
}

function showAuthScreen(message, { canSwitchAccount = false } = {}) {
  setHidden('appShell', true);
  setHidden('authScreen', false);
  const msg = document.getElementById('authMessage');
  msg.textContent = message || '';
  msg.hidden = !message;
  setHidden('btnLogin', canSwitchAccount);
  setHidden('btnAuthLogout', !canSwitchAccount);
}

async function initAuth() {
  let config;
  try {
    const res = await fetch('/api/config');
    config = await res.json();
  } catch (e) {
    // 通信できないときは、保存しておいた一問一答だけ使えるオフラインモードにする
    if (loadOfflineDeck().length > 0) {
      enterOfflineMode();
      return false;
    }
    showAuthScreen('サーバーに接続できませんでした。時間をおいて再度お試しください。');
    return false;
  }

  AUTH.mode = config.mode || 'local';
  if (AUTH.mode !== 'cloud') return true;

  if (config.configError || !config.supabaseUrl || !config.supabaseAnonKey) {
    showAuthScreen(`サーバーの設定が完了していません。${config.configError || ''}`);
    setHidden('btnLogin', true);
    return false;
  }

  try {
    await loadScript(SUPABASE_JS);
  } catch (e) {
    showAuthScreen(e.message);
    return false;
  }

  AUTH.client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  AUTH.client.auth.onAuthStateChange((_event, session) => {
    AUTH.session = session;
  });

  const { data } = await AUTH.client.auth.getSession();
  AUTH.session = data.session;
  // OAuth から戻ってきた直後の ?code= を URL から消す
  if (window.location.search.includes('code=')) {
    window.history.replaceState({}, '', window.location.pathname);
  }

  if (!AUTH.session) {
    showAuthScreen('');
    return false;
  }

  // 許可リストの確認を兼ねて状態を取得
  const status = await api('/api/status');
  if (status.success === false) return false;
  document.getElementById('userEmail').textContent = status.user ? status.user.email : '';
  setHidden('userMenu', false);
  return true;
}

function initAuthButtons() {
  document.getElementById('btnLogin').addEventListener('click', async () => {
    if (!AUTH.client) return;
    const { error } = await AUTH.client.auth.signInWithOAuth({
      provider: 'github',
      options: { redirectTo: window.location.origin + '/' }
    });
    if (error) showAuthScreen(`ログインを開始できませんでした: ${error.message}`);
  });

  const logout = async () => {
    if (AUTH.client) await AUTH.client.auth.signOut();
    AUTH.session = null;
    setHidden('userMenu', true);
    showAuthScreen('ログアウトしました。');
  };
  document.getElementById('btnLogout').addEventListener('click', logout);
  document.getElementById('btnAuthLogout').addEventListener('click', logout);
}

async function authHeaders() {
  if (AUTH.mode !== 'cloud' || !AUTH.client) return {};
  // 期限切れ間近なら supabase-js が自動で更新したトークンを返す
  const { data } = await AUTH.client.auth.getSession();
  AUTH.session = data.session;
  return AUTH.session ? { Authorization: `Bearer ${AUTH.session.access_token}` } : {};
}

// --- 共通ユーティリティ ---
async function api(path, options = {}) {
  const init = { ...options, headers: { ...(await authHeaders()), ...(options.headers || {}) } };
  if (options.body !== undefined) {
    init.method = options.method || 'POST';
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok && data.success === undefined) {
    data.success = false;
  }
  if (AUTH.mode === 'cloud' && res.status === 401) {
    showAuthScreen(data.error || 'もう一度ログインしてください。');
  } else if (AUTH.mode === 'cloud' && res.status === 403) {
    showAuthScreen(data.error || 'このアカウントは利用を許可されていません。', { canSwitchAccount: true });
  }
  return data;
}

async function downloadBackup() {
  const res = await fetch('/api/backup', { headers: await authHeaders() });
  if (!res.ok) {
    showToast('バックアップを取得できませんでした', 'error');
    return;
  }
  const blob = await res.blob();
  const match = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = match ? match[1] : 'jev_learning_quest_backup.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(link.href);
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.classList.add('hide'), 3200);
  setTimeout(() => toast.remove(), 3600);
}

function syncActivityCardVisibility() {
  const card = document.getElementById('activityCard');
  if (!card) return;
  const runHidden = document.getElementById('questRunCard')?.hidden !== false;
  const quizHidden = document.getElementById('quizRunCard')?.hidden !== false;
  const compHidden = document.getElementById('completionBanner')?.hidden !== false;
  const shouldHide = !(runHidden && quizHidden && compHidden);
  const wasHidden = card.hidden;
  card.hidden = shouldHide;
  if (wasHidden && !shouldHide) {
    const scrollEl = document.getElementById('activityScroll');
    if (scrollEl && typeof scrollEl.scrollWidth === 'number') scrollEl.scrollLeft = scrollEl.scrollWidth;
  }
}

function setHidden(id, hidden) {
  document.getElementById(id).hidden = hidden;
  if (id === 'questRunCard' || id === 'quizRunCard' || id === 'completionBanner' || id === 'questHeroCard') {
    syncActivityCardVisibility();
  }
}

function storageGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}

function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* 保存できなくても動作に影響なし */ }
}

function escapeHtml(str) {
  if (str === undefined || str === null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function categoryName(cat) {
  return CATEGORY_NAMES[cat] || (cat ? String(cat).toUpperCase() : '-');
}

// --- 1. タブナビゲーション ---
function initTabs() {
  document.querySelectorAll('.nav-tab').forEach(tab => {
    tab.addEventListener('click', () => switchTab(tab.getAttribute('data-tab')));
  });
  document.getElementById('jevChip').addEventListener('click', () => switchTab('settings'));
  document.getElementById('btnHomeLogo')?.addEventListener('click', goHome);
}

function switchTab(tabName) {
  STATE.activeTab = tabName;
  document.querySelectorAll('.nav-tab').forEach(t => {
    const active = t.getAttribute('data-tab') === tabName;
    t.classList.toggle('active', active);
    if (active) t.setAttribute?.('aria-current', 'page');
    else t.removeAttribute?.('aria-current');
  });
  document.querySelectorAll('.view-panel').forEach(p => {
    p.classList.toggle('active', p.id === `view-${tabName}`);
  });

  if (tabName === 'review') {
    loadReviewList();
  } else if (tabName === 'library') {
    loadLibrary();
  } else if (tabName === 'settings') {
    checkJevStatus();
  } else if (tabName === 'quest') {
    updateReviewBadge();
    loadActivityGrass();
  }
  // 切替の体感遅延を避けるため、スムーズスクロールではなく即時に戻す
  window.scrollTo(0, 0);
}

async function goHome() {
  if (!document.getElementById('quizRunCard').hidden) {
    if (STATE.quiz?.saving) {
      showToast('保存が終わってから移動してください', 'warn');
      return;
    }
    if (STATE.quiz?.answers?.length > 0) {
      switchTab('quest');
      await quitQuiz();
      return;
    }
    STATE.quiz = null;
    refreshActivityGrassDisplay();
    setHidden('quizRunCard', true);
  } else if (!document.getElementById('questRunCard').hidden) {
    if (!canReplaceQuestRun('入力した答案は保存されません。ホーム画面に戻りますか？')) return;
    stopTimer();
    ++STATE.questRequestId;
    setHidden('questRunCard', true);
  }
  const hadCompletion = !document.getElementById('completionBanner').hidden;
  setHidden('completionBanner', true);
  const offlineBoot = document.getElementById('appShell')?.dataset?.offlineBoot === '1';
  if (!offlineBoot) setHidden('questHeroCard', false);
  switchTab('quest');
  if (!STATE.offline && (hadCompletion || !STATE.currentQuest)) {
    loadRecommendedQuest();
  }
}

// --- 2. 条件選択 (分野 / 問題数。旧APIの時間・目的は内部互換用) ---
function initFilterPills() {
  const savedClaudeCourse = storageGet('jlq.claudeCourse');
  STATE.conditions.claudeCourse = ['all', 'ccdvf'].includes(savedClaudeCourse) ? savedClaudeCourse : 'all';
  selectPill('claudeCoursePills', STATE.conditions.claudeCourse);
  const countSelect = document.getElementById('studyCount');
  const savedCount = Number(storageGet('jlq.studyCount'));
  STATE.conditions.count = [1,5,10,20,30,50,100].includes(savedCount) ? savedCount : 20;
  countSelect.value = String(STATE.conditions.count);
  countSelect.addEventListener('change', () => {
    STATE.conditions.count = Number(countSelect.value);
    storageSet('jlq.studyCount', countSelect.value);
    loadRecommendedQuest();
  });
  setupPills('catPills', val => {
    STATE.conditions.category = val;
    setHidden('awsCourseGroup', val !== 'aws');
    setHidden('gcpCourseGroup', val !== 'gcp');
    setHidden('claudeCourseGroup', val !== 'claude');
    loadRecommendedQuest();
  });
  setupPills('awsCoursePills', val => {
    STATE.conditions.awsCourse = val;
    loadRecommendedQuest();
  });
  setupPills('gcpCoursePills', val => {
    STATE.conditions.gcpCourse = val;
    loadRecommendedQuest();
  });
  setupPills('goalPills', val => {
    STATE.conditions.goal = val;
    loadRecommendedQuest();
  });
  setupPills('claudeCoursePills', val => {
    STATE.conditions.claudeCourse = val;
    storageSet('jlq.claudeCourse', val);
    loadRecommendedQuest();
  });
}

function setupPills(containerId, onChange) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const pills = container.querySelectorAll('.pill');
  pills.forEach(p => {
    p.addEventListener('click', () => {
      pills.forEach(item => item.classList.remove('active'));
      p.classList.add('active');
      onChange(p.getAttribute('data-val'));
    });
  });
}

function selectPill(containerId, value) {
  document.querySelectorAll(`#${containerId} .pill`).forEach(p => {
    p.classList.toggle('active', p.getAttribute('data-val') === value);
  });
}

// --- 3. クエスト推薦と表示 ---
async function loadRecommendedQuest() {
  const requestId = ++STATE.questRequestId;
  const titleEl = document.getElementById('heroTitle');
  const heroCard = document.getElementById('questHeroCard');
  titleEl.textContent = STATE.jev.jevConfigured ? 'Jev が今日のクエストを選んでいます...' : '今日のクエストを選んでいます...';
  heroCard.classList.add('loading');
  heroCard.setAttribute?.('aria-busy', 'true');
  document.getElementById('btnStartHero').disabled = true;

  try {
    const data = await api('/api/quest/recommend', { body: { ...STATE.conditions, format: preferredQuizFormat() } });
    if (requestId !== STATE.questRequestId) return;
    if (!canReplaceQuestRun()) return;
    if (!data.quest) {
      stopTimer();
      STATE.currentQuest = null;
      STATE.allCandidates = [];
      STATE.quiz = null;
      for (const id of ['quizRunCard', 'questRunCard', 'completionBanner']) setHidden(id, true);
      setHidden('questHeroCard', false);
      setHidden('heroDetails', true);
      document.getElementById('heroCategory').textContent = categoryName(STATE.conditions.category);
      for (const id of ['heroType', 'heroTime', 'heroDecisionSource', 'heroSource']) document.getElementById(id).textContent = '';
      titleEl.textContent = data.decisionNote || '候補が見つかりませんでした。';
      return;
    }
    STATE.currentQuest = {
      ...data.quest,
      decisionSource: data.decisionSource,
      prefetchedCards: Array.isArray(data.cards) ? data.cards : null,
      prefetchedFormat: data.cardsFormat || null
    };
    STATE.allCandidates = data.allCandidates || [];
    renderHeroQuest(STATE.currentQuest, data.decisionSource, data.decisionNote);
  } catch (err) {
    titleEl.textContent = 'クエストの取得に失敗しました。サーバーが起動しているか確認してください。';
  } finally {
    heroCard.classList.remove('loading');
    heroCard.removeAttribute?.('aria-busy');
    if (requestId === STATE.questRequestId) {
      document.getElementById('btnStartHero').disabled = !STATE.currentQuest;
      if (STATE.currentQuest) titleEl.textContent = STATE.currentQuest.title;
    }
  }
}

function renderHeroQuest(quest, decisionSource, decisionNote) {
  setHidden('heroDetails', false);
  STATE.currentQuest = quest;
  document.getElementById('btnStartHero').disabled = false;
  stopTimer();
  STATE.quiz = null;
  setHidden('quizRunCard', true);
  document.getElementById('heroTitle').textContent = quest.title;
  document.getElementById('heroCategory').textContent = categoryName(quest.category);
  document.getElementById('heroType').textContent = quest.type;
  document.getElementById('heroTime').textContent = quest.quiz ? `${quest.quiz.count}問` : quest.networkSeries ? `${quest.networkSeries.length}問` : quest.networkQuestion?.kind === 'choice' ? '1問' : '記述式演習';
  document.getElementById('heroSource').textContent = quest.sourceRef ? `出典: ${quest.sourceRef}` : '';
  document.getElementById('heroReason').textContent = quest.reason;
  document.getElementById('heroCriteria').textContent = quest.criteria;
  document.getElementById('heroDecisionNote').textContent = decisionNote || '';

  const label = DECISION_LABELS[decisionSource] || DECISION_LABELS.rule;
  const sourceTag = document.getElementById('heroDecisionSource');
  sourceTag.className = `tag tag-source ${label.cls}`;
  sourceTag.textContent = label.text;

  setHidden('questHeroCard', false);
  setHidden('questRunCard', true);
  setHidden('completionBanner', true);
}

// --- 4. クエスト実行 ---
function initHeroActions() {
  document.getElementById('btnStartHero').addEventListener('click', () => {
    if (STATE.currentQuest) startQuestRun(STATE.currentQuest);
  });

  document.getElementById('btnChangeQuest').addEventListener('click', openCandidatesModal);
  document.getElementById('btnCloseQuestList').addEventListener('click', closeCandidatesModal);
  document.getElementById('questListModal').addEventListener('click', e => {
    if (e.target.id === 'questListModal') closeCandidatesModal();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeCandidatesModal();
  });

  document.getElementById('btnCompRetry').addEventListener('click', () => {
    if (STATE.quizRetry?.cards.length) {
      const {quest,cards,format}=STATE.quizRetry;
      if (!canReplaceQuestRun()) return;
      ++STATE.questRequestId;stopTimer();
      STATE.currentQuest=quest;
      STATE.quiz={quest,cards:cards.slice(),index:0,answers:[],startedAt:Date.now(),saving:false,format,confidence:null,practice:true};
      setHidden('completionBanner',true);setHidden('questHeroCard',true);setHidden('questRunCard',true);setHidden('quizRunCard',false);
      document.getElementById('quizTitle').textContent='間違えた問題をもう一度（練習・保存しません）';
      renderQuizCard();
      document.getElementById('quizRunCard').scrollIntoView({behavior:'smooth'});
    } else if(STATE.nwRetry) startNetworkQuestion(STATE.nwRetry.question,STATE.nwRetry.historyId,true);
  });
  document.getElementById('btnCompNext').addEventListener('click', async () => {
    const quest = STATE.currentQuest;
    const series = quest?.networkSeries;
    if (series) {
      const index = (STATE.currentQuest.networkIndex || 0) + 1;
      if (index < series.length) startNetworkQuestion(series[index], null, false, series, index);
      else loadRecommendedQuest();
      return;
    }
    if (quest?.category !== 'nw') return loadRecommendedQuest();
    // NWをホームから直接始めた場合や、保存直後に一覧を無効化した場合にも対応する。
    const tab = STATE.activeTab;
    const requestId = STATE.questRequestId;
    const library = STATE.library || await loadLibrary();
    if (STATE.currentQuest !== quest || STATE.activeTab !== tab || STATE.questRequestId !== requestId) return;
    const questions = library?.network || [];
    const current = questions.find(q=>q.itemId===quest.itemId);
    if (current) {
      const next=questions.find(q=>q.year===current.year&&q.part===current.part&&q.no>current.no&&!q.attempted);
      if(next) startNetworkQuestion(next);
      else switchTab('library');
    } else loadRecommendedQuest();
  });

  document.getElementById('btnSetupKey').addEventListener('click', () => {
    switchTab('settings');
    document.getElementById('txtJevKey').focus();
  });
  document.getElementById('btnDismissSetup').addEventListener('click', () => {
    storageSet(SETUP_DISMISS_KEY, '1');
    setHidden('setupBanner', true);
  });
}

function openCandidatesModal() {
  const container = document.getElementById('questListBody');
  container.innerHTML = '';

  if (STATE.allCandidates.length === 0) {
    container.innerHTML = '<p class="text-muted">ほかの候補がありません</p>';
  } else {
    STATE.allCandidates.forEach(cand => {
      const isCurrent = STATE.currentQuest && STATE.currentQuest.id === cand.id;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `modal-item${isCurrent ? ' current' : ''}`;
      item.innerHTML = `
        <div class="modal-item-tags">
          <span class="tag tag-cat">${escapeHtml(categoryName(cand.category))}</span>
          <span class="tag tag-type">${escapeHtml(cand.type)}</span>
          <span class="tag tag-time">${cand.quiz ? cand.quiz.count + '問' : cand.networkSeries ? cand.networkSeries.length + '問' : cand.networkQuestion?.kind === 'choice' ? '1問' : '記述式演習'}</span>
          ${isCurrent ? '<span class="tag tag-source jev">表示中</span>' : ''}
        </div>
        <h4>${escapeHtml(cand.title)}</h4>
        <p>${escapeHtml(cand.reason)}</p>
      `;
      item.addEventListener('click', () => {
        if (!canReplaceQuestRun()) { closeCandidatesModal(); return; }
        ++STATE.questRequestId;
        STATE.currentQuest = { ...cand, decisionSource: 'manual' };
        renderHeroQuest(STATE.currentQuest, 'manual', 'あなたが候補から選んだクエストです。');
        closeCandidatesModal();
      });
      container.appendChild(item);
    });
  }

  setHidden('questListModal', false);
}

function closeCandidatesModal() {
  setHidden('questListModal', true);
}

// Navigation can hide a running panel without saving its inputs.
function hasUnsavedQuestAnswers() {
  if (!document.getElementById('questRunCard').hidden) {
    if (['inputAnswer','inputMistakeDetail','inputQuestionText'].some(id=>document.getElementById(id).value.trim())) return true;
    if (STATE.currentQuest?.category==='nw' && (STATE.nwGraded ||
      [...document.querySelectorAll('[data-nw-answer], [data-nw-score]')].some(i=>i.value.trim()))) return true;
  }
  return !document.getElementById('quizRunCard').hidden && Boolean(STATE.quiz?.answers.length || STATE.quiz?.confidence);
}
function canReplaceQuestRun(message='未保存の答案があります。破棄して別の課題へ進みますか？') {
  if ((!document.getElementById('questRunCard').hidden && document.getElementById('btnCompleteQuest').disabled) || STATE.quiz?.saving) {
    showToast('保存が終わってから課題を切り替えてください', 'warn');
    return false;
  }
  if (hasUnsavedQuestAnswers() && !confirm(message)) {
    switchTab('quest');
    return false;
  }
  return true;
}
function startQuestRun(quest) {
  if (quest.type === '一問一答') {
    startQuizRun(quest);
    return;
  }
  if (!canReplaceQuestRun()) return;
  ++STATE.questRequestId;
  STATE.quiz = null;
  setHidden('quizRunCard', true);
  STATE.currentQuest = quest;
  STATE.nwGraded = false;
  setHidden('questHeroCard', true);
  setHidden('completionBanner', true);
  setHidden('questRunCard', false);

  document.getElementById('runTitle').textContent = quest.networkSeries
    ? `NW ${quest.networkQuestion.title}（${(quest.networkIndex || 0)+1} / ${quest.networkSeries.length}問）`
    : quest.practice ? quest.title+'（練習・保存しません）' : quest.title;
  document.getElementById('btnCompleteQuest').textContent = quest.practice ? '練習を終了' : '保存して完了 ✅';
  document.getElementById('runCatTag').textContent = categoryName(quest.category);
  document.getElementById('runTypeTag').textContent = quest.type;
  const minutes = quest.recommendedMinutes || STATE.conditions.minutes || 20;

  const promptBox = document.getElementById('runPrompt');
  const link = document.getElementById('runLink');
  link.hidden = !quest.url;
  if (quest.url) link.href = quest.url;

  if (quest.type === 'レポートを読む' || (quest.type === '誤答を直す' && quest.focus)) {
    let text = `【読むもの】\n${quest.title.replace(/^【再挑戦】/, '')}\n\n【読むときの観点】\n${quest.focus || '-'}\n\n【アウトプット】\n${quest.task || quest.criteria || '要点を3行でまとめる'}`;
    if (quest.previousMistake) text = `【前回つまずいた点】\n${quest.previousMistake}\n\n${text}`;
    promptBox.textContent = text;
  } else if (quest.type === '過去問を解く' || quest.type === '誤答を直す') {
    let text = quest.questionText || '過去問の設問に沿って、解説を見ずに答案を作成してください。';
    if (quest.previousMistake) {
      text = `【前回つまずいた点】\n${quest.previousMistake}\n\n【設問】\n${text}`;
    }
    promptBox.textContent = text;
  } else {
    promptBox.textContent = `【やること】\n${quest.nextAction || '実務への影響を整理する'}\n\n【対象】\n${quest.title}\n\n【要点メモ】\n${quest.notes || '公式資料を確認し、実務での活用と次の行動をまとめてください。'}`;
  }

  // 記述式（過去問）はキーワード照合・設問の貼り付け欄を出す
  const isWritten = quest.category==='nw' || quest.type === '過去問を解く' || (quest.type === '誤答を直す' && !quest.focus);
  setHidden('writtenExtra', !isWritten);
  document.getElementById('inputKeywords').value = quest.keywords || '';
  document.getElementById('inputQuestionText').value = '';
  const answerLink = document.getElementById('runAnswerLink');
  answerLink.hidden = !quest.answerUrl;
  if (quest.answerUrl) answerLink.href = quest.answerUrl;

  const answer = document.getElementById('inputAnswer');
  answer.value = '';
  updateCharCount();
  document.getElementById('inputMistakeDetail').value = '';
  selectPill('evalPills', 'true');
  setEvalState(true);
  if (quest.category === 'nw') {
    document.querySelectorAll('#evalPills .pill').forEach(p=>p.classList.remove('active'));
  }

  document.getElementById('questRunCard').classList.toggle('quick-study', Boolean(quest.networkSeries));
  if (quest.networkSeries) stopTimer();
  else startTimer(minutes);
  mountNetworkExercise(quest);
  document.getElementById('questRunCard').scrollIntoView({ behavior: 'smooth' });
  answer.focus({ preventScroll: true });
}

function initRunMode() {
  document.getElementById('btnTimerPlayPause').addEventListener('click', toggleTimer);

  document.getElementById('btnCancelRun').addEventListener('click', () => {
    if (!canReplaceQuestRun('入力した答案は保存されません。中断しますか？')) return;
    ++STATE.questRequestId;
    renderHeroQuest(STATE.currentQuest, STATE.currentQuest.decisionSource || 'manual',
      '中断した課題です。再開始すると答案とタイマーは最初からになります。');
  });

  setupPills('evalPills', val => { STATE.nwGraded = true; setEvalState(val === 'true'); });
  setupPills('mistakePills', val => { STATE.mistakeReason = val; });

  document.getElementById('inputAnswer').addEventListener('input', updateCharCount);
  document.getElementById('inputAnswer').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleCompleteQuest();
  });
  document.getElementById('btnCompleteQuest').addEventListener('click', handleCompleteQuest);
  document.getElementById('btnClaudeReview').addEventListener('click', requestClaudeReview);
}

function updateCharCount() {
  const len = document.getElementById('inputAnswer').value.length;
  document.getElementById('answerCharCount').textContent = `${len} 文字`;
}

function setEvalState(isCorrect) {
  STATE.isCorrect = isCorrect;
  setHidden('mistakeDrawer', isCorrect);
  if (!isCorrect) {
    const active = document.querySelector('#mistakePills .pill.active');
    STATE.mistakeReason = active ? active.getAttribute('data-val') : '読み落とし';
  }
}

function startTimer(minutes) {
  stopTimer();
  STATE.timer.totalSeconds = minutes * 60;
  STATE.timer.remainingSeconds = minutes * 60;
  document.getElementById('timerClock').classList.remove('over');
  updateTimerText();
  resumeTimer();
}

function resumeTimer() {
  STATE.timer.isRunning = true;
  document.getElementById('btnTimerPlayPause').textContent = '⏸';
  STATE.timer.intervalId = setInterval(() => {
    if (STATE.timer.remainingSeconds > 0) {
      STATE.timer.remainingSeconds--;
      updateTimerText();
      if (STATE.timer.remainingSeconds === 0) {
        document.getElementById('timerClock').classList.add('over');
        showToast('⏱ 時間になりました。答案を仕上げて保存しましょう', 'warn');
        stopTimer();
      }
    }
  }, 1000);
}

function toggleTimer() {
  if (STATE.timer.isRunning) {
    stopTimer();
  } else if (STATE.timer.remainingSeconds > 0) {
    resumeTimer();
  }
}

function stopTimer() {
  clearInterval(STATE.timer.intervalId);
  STATE.timer.isRunning = false;
  document.getElementById('btnTimerPlayPause').textContent = '▶';
}

function updateTimerText() {
  const { remainingSeconds, totalSeconds } = STATE.timer;
  const m = Math.floor(remainingSeconds / 60);
  const s = remainingSeconds % 60;
  document.getElementById('timerClock').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  const pct = totalSeconds ? (remainingSeconds / totalSeconds) * 100 : 0;
  document.getElementById('timerBarFill').style.width = `${pct}%`;
}

async function handleCompleteQuest() {
  let nwPayload=null;
  if(STATE.currentQuest?.category==='nw'){
    try{nwPayload=prepareNetworkSubmission();}catch(err){showToast(err.message,'warn');return;}
  }
  if (STATE.currentQuest?.category === 'nw' && !STATE.nwGraded) {
    showToast('公式解答と照合して「できた／できなかった」を選んでから保存してください', 'warn');
    return;
  }
  const ans = nwPayload?.userAnswer || document.getElementById('inputAnswer').value.trim();
  if (!ans) {
    showToast('答案またはメモを入力してください', 'error');
    document.getElementById('inputAnswer').focus();
    return;
  }

  const quest = STATE.currentQuest;
  if(quest.practice && nwPayload) {
    const q=STATE.nwQuestion;
    const answers=nwPayload.nwAnswers || [{isCorrect:nwPayload.isCorrect}];
    renderCompletion({practice:true,history:{id:quest.historyId,isCorrect:nwPayload.isCorrect,
      nwScore:{correct:answers.filter(a=>a.isCorrect).length,total:answers.length},
      gradingMode:q.kind==='choice'?'self-recall':'self-assessment'}});
    stopTimer();return;
  }
  const btn = document.getElementById('btnCompleteQuest');
  btn.disabled = true;
  btn.textContent = (quest.category !== 'nw' && STATE.jev.jevConfigured) ? 'Jev が判定中...' : '保存中...';
  stopTimer();

  const payload = {
    itemId: quest.itemId || null,
    retryOf: quest.historyId || null,
    category: quest.category,
    questType: quest.type,
    title: quest.title,
    minutes: quest.recommendedMinutes || STATE.conditions.minutes,
    reason: quest.reason,
    criteria: quest.criteria,
    decisionSource: quest.decisionSource,
    userAnswer: ans,
    isCorrect: STATE.isCorrect,
    mistakeReason: STATE.isCorrect ? '' : STATE.mistakeReason,
    mistakeDetail: document.getElementById('inputMistakeDetail').value.trim(),
    keywords: document.getElementById('inputKeywords').value.trim(),
    questionText: document.getElementById('inputQuestionText').value.trim() || quest.questionText || '',
    ...(nwPayload || {})
  };

  try {
    const data = await api('/api/history', { body: payload });
    if (!data.success) {
      showToast(data.error || '保存に失敗しました', 'error');
      return;
    }
    renderCompletion(data);
    invalidateLibrary();
    updateReviewBadge();
    loadActivityGrass();
  } catch (err) {
    showToast('保存中に通信エラーが発生しました', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '保存して完了 ✅';
  }
}

function renderCompletion(data) {
  ++STATE.questRequestId;
  setHidden('questRunCard', true);
  setHidden('completionBanner', false);

  STATE.quizRetry=null;STATE.nwRetry=null;setHidden('btnCompRetry',true);
  const ev = data.evaluation || {};
  const network = STATE.currentQuest?.category==='nw' ? (STATE.nwQuestion || STATE.library?.network?.find(q=>q.itemId===STATE.currentQuest?.itemId)) : null;
  if (network && data.history && !data.practice) {
    network.attempted=true;
    network.done=data.history.isCorrect===true;
    network.historyId=data.history.id;
  }
  if(network && !data.history?.isCorrect && data.history) {
    STATE.nwRetry={question:network,historyId:data.history.id};setHidden('btnCompRetry',false);
    document.getElementById('btnCompRetry').textContent='この問題をもう一度';
  }
  document.getElementById('btnCompNext').textContent = network ? '同じ区分の次の問題へ' : '次のクエストへ';
  if (STATE.currentQuest?.networkSeries) {
    const at = (STATE.currentQuest.networkIndex || 0) + 1;
    const total = STATE.currentQuest.networkSeries.length;
    document.getElementById('btnCompNext').textContent = at < total ? `次の問題へ（${at+1} / ${total}）` : '選んだ問題数が完了 · もう一度選ぶ';
  }
  const byJev = ev.decisionSource === 'jev';
  document.getElementById('compTitle').textContent = 'お疲れさまでした！';
  document.getElementById('compScoreTag').textContent = `理解度: ${SCORE_LABELS[ev.understandingScore] || ev.understandingScore}`;
  document.getElementById('compReviewTag').textContent = ev.needsReview ? '復習: 数日後にもう一度' : '復習: 不要';
  document.getElementById('compSourceTag').textContent = byJev ? '判定: 🧠 Jev (Score / Noul)' : '判定: 📋 ルール';

  if(data.history?.nwScore){document.getElementById('compScoreTag').textContent=data.history.gradingMode==='self-recall'?`自己判定: ${data.history.isCorrect?'覚えていた':'覚えていない'}`:`採点: ${data.history.nwScore.correct} / ${data.history.nwScore.total}`;document.getElementById('compSourceTag').textContent=data.history.gradingMode==='official-key'?'判定: IPA公式正解':data.history.gradingMode==='self-recall'?'判定: 自己判定（公式正解との自動採点ではありません）':'判定: 設問別の自己採点';}

  let msg;
  if (data.resolvedHistoryId) {
    msg = data.history?.gradingMode==='self-recall' ? '「覚えていた」の自己判定で、この弱点を「克服済み」にしました。' : '再挑戦に成功！ この弱点は「克服済み」になりました。';
  } else if (!STATE.isCorrect) {
    msg = `つまずき「${STATE.mistakeReason}」を記録しました。数日後に再挑戦クエストとして出題されます。`;
  } else if (ev.needsReview) {
    msg = 'できました！ 定着のため、しばらくしてから復習クエストが出ます。';
  } else {
    msg = 'しっかり理解できています。この調子で進めましょう！';
  }
  document.getElementById('compMessage').textContent = data.practice ? '練習の結果です。最初の回答履歴と復習予定はそのままです。' : msg;

  const notes = network?.kind==='choice'
    ? `正解: ${network.correctChoice}（IPA公式） · 自己判定: ${STATE.isCorrect?'覚えていた':'覚えていない'}
解説本文は未収録です。原本と公式正解表を照らし合わせて覚え直してください。`
    : (data.answerNotes || '');
  setHidden('compAnswerNotes', !notes);
  document.getElementById('compAnswerNotesText').textContent = notes;
  setHidden('compWrongBox', true);

  // キーワード照合の結果
  const kw = data.keywordResult;
  setHidden('compKeywordBox', !kw);
  if (kw) {
    document.getElementById('compKeywordChips').innerHTML =
      `<p class="keyword-rate">${kw.matched.length} / ${kw.matched.length + kw.missing.length} 個のキーワードが答案に含まれています</p>` +
      kw.matched.map(k => `<span class="kw-chip ok">✔ ${escapeHtml(k)}</span>`).join('') +
      kw.missing.map(k => `<span class="kw-chip ng">✖ ${escapeHtml(k)}</span>`).join('');
  }

  // 記述式は解答例へのリンクと Claude の添削
  const quest = STATE.currentQuest || {};
  const isWritten = quest.category==='nw' || quest.type === '過去問を解く' || (quest.type === '誤答を直す' && !quest.focus);
  STATE.lastHistoryId = data.history ? data.history.id : null;
  setHidden('compReviewBox', !isWritten);
  if (isWritten) {
    const link = document.getElementById('compAnswerLink');
    link.hidden = !quest.answerUrl;
    if (quest.answerUrl) link.href = quest.answerUrl;
    setHidden('btnClaudeReview',quest.category==='nw');
    const configured = Boolean(STATE.jev.reviewConfigured);
    document.getElementById('btnClaudeReview').disabled = !configured;
    document.getElementById('claudeReviewHint').textContent = configured
      ? '答案と、入力した設問文・キーワードを Claude に送って、良い点・改善点・書き方の例を返してもらいます。'
      : '添削は管理者が環境変数 ANTHROPIC_API_KEY を設定すると使えるようになります。';
    if(quest.category==='nw')document.getElementById('claudeReviewHint').textContent='公式正解・公式解答例を参照した採点結果と、設問別の答案は「復習」の履歴で確認できます。';
    setHidden('compReviewResult', true);
  }

  document.getElementById('completionBanner').scrollIntoView({ behavior: 'smooth' });
}

function startNetworkQuestion(q, retryOf, practice=false, networkSeries=null, networkIndex=0) {
  switchTab('quest');
  startQuestRun({
    type:'過去問を解く', category:'nw', title:`NW ${q.title}`, sourceRef:q.sourceLabel,
    networkQuestion:q, practice, networkSeries, networkIndex,
    questionText:`${q.sourceLabel}\n原本画像を読み、${q.kind==='choice'?'答えを思い出してから公式正解を見て、自己判定します。':'大問内の全設問に答えて、公式解答例で自己採点します。'}`,
    url:q.questionPdf, answerUrl:q.answerPdf, recommendedMinutes:q.minutes,
    itemId:q.itemId, historyId:retryOf || (q.attempted && !q.done ? q.historyId : null),
    reason:'公式過去問を解き、判断の根拠とつまずきを記録します。',
    criteria:q.kind==='choice'?'原本を見て答えを思い出し、公式正解を見て「覚えていた／覚えていない」を正直に選ぶこと。':'大問内の全設問に答え、公式解答例と自己採点すること。',
    decisionSource:'manual'
  });
}

function renderNetworkList() {
  if(!STATE.library) return;
  const all=STATE.library.network || [];
  document.getElementById('nwCount').textContent=`演習済み ${all.filter(q=>q.attempted).length} / ${all.length}問`;
  const names={am1:'午前Ⅰ',am2:'午前Ⅱ',pm1:'午後Ⅰ',pm2:'午後Ⅱ'};
  document.getElementById('nwProgress').innerHTML=Object.entries(names).map(([part,name])=>{
    const qs=all.filter(q=>q.part===part);
    return `<div class="learning-lane"><div class="learning-lane-name">${name}</div><div class="learning-lane-progress">${qs.filter(q=>q.attempted).length} / ${qs.length}</div><div class="learning-lane-detail">できた ${qs.filter(q=>q.done).length}問</div></div>`;
  }).join('');
  const year=Number(document.getElementById('nwYear').value);
  const part=document.getElementById('nwPart').value;
  const filter=STATE.nwFilter || 'all';
  const qs=all.filter(q=>q.year===year&&q.part===part&&(filter==='all'||filter==='todo'&&!q.attempted||filter==='review'&&q.attempted&&!q.done||filter==='done'&&q.done));
  const list=document.getElementById('nwList');
  const visible=pageRows(qs,'nw',[year,part,filter].join(':'));
  list.innerHTML=qs.length ? visible.map(q=>`<div class="reading-row"><div class="reading-main"><div class="reading-tags"><span class="tag tag-cat">${escapeHtml(q.title)}</span><span class="tag tag-time">${q.minutes}分</span><span class="tag tag-source">${q.done?'できた':q.attempted?'要復習':'未着手'}</span></div><p class="reading-focus">${escapeHtml(q.note)} ・ <a class="run-link" href="${escapeHtml(q.questionPdf)}" target="_blank" rel="noopener noreferrer">公式問題冊子 ↗</a></p></div><button class="btn btn-secondary btn-sm" data-nw="${escapeHtml(q.itemId)}" type="button">${q.attempted?'もう一度解く':'解く'}</button></div>`).join('') : '<p class="text-muted">この条件に該当する問題はありません。</p>';
  list.querySelectorAll('[data-nw]').forEach(btn=>btn.addEventListener('click',()=>startNetworkQuestion(all.find(q=>q.itemId===btn.dataset.nw))));
}

async function requestClaudeReview() {
  if (!STATE.lastHistoryId) return;
  const btn = document.getElementById('btnClaudeReview');
  const box = document.getElementById('compReviewResult');
  btn.disabled = true;
  btn.textContent = '🤖 添削中...（30秒ほどかかります）';
  try {
    const data = await api('/api/review', { body: { historyId: STATE.lastHistoryId } });
    if (!data.success) {
      showToast(data.error || '添削できませんでした', 'error');
      return;
    }
    box.textContent = data.review.feedback;
    box.hidden = false;
  } catch (err) {
    showToast('添削中に通信エラーが発生しました', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '🤖 Claude に添削してもらう';
  }
}

// --- 5. 復習タブ ---
function isPendingReview(h) {
  // 一問一答はカードごとの間隔反復で復習するので、学習記録単位の再挑戦には出さない
  return !h.isCorrect && !h.resolved && h.noulNeedsReview !== false && h.kind !== 'quiz';
}

async function loadReviewList() {
  const container = document.getElementById('reviewItemsContainer');
  const countsRow = document.getElementById('mistakeCountsRow');
  container.innerHTML = '<p class="text-muted">読み込み中...</p>';

  try {
    // 教材データ・履歴はキャッシュ済みの一覧を再利用する（タブ切替ごとの大きな再取得を避ける）
    const [histData, itemData, contentData] = await Promise.all([
      fetchHistory(), api('/api/registered-items'), loadLibrary().catch(() => null)
    ]);
    STATE.reviewLoadedAt = Date.now();
    // サーバーも旧分野を除いて返すが、古い画面や想定外の応答でも旧分野が復習・集計に再出現しないようここでも除く
    const history = (histData.history || []).filter(h => !isArchivedCategory(h.category));
    const items = (itemData.items || []).filter(i => !isArchivedCategory(i.category));
    const pending = history.filter(isPendingReview);
    renderQuizReviewCard(histData.quizStats);
    renderAwsReviewCard(histData.courseStats);
    renderGcpReviewCard(histData.gcpCourseStats);
    renderLearningLanes(contentData);

    if (pending.length === 0) {
      container.innerHTML = '<div class="empty-state">🎉 再挑戦待ちの問題はありません</div>';
    } else {
      const now = Date.now();
      container.innerHTML = pending.map(h => {
        const due = !h.nextReviewDate || new Date(h.nextReviewDate).getTime() <= now;
        const dueLabel = due ? '<span class="due-badge">今日やる</span>' : `<span class="due-badge later">${h.nextReviewDate.slice(5, 10).replace('-', '/')} 以降</span>`;
        return `
        <div class="review-item-card">
          <div class="review-item-main">
            <div class="review-item-tags">
              <span class="tag tag-cat">${escapeHtml(categoryName(h.category))}</span>
              <span class="mistake-badge">原因: ${escapeHtml(h.mistakeReason || '誤答')}</span>
              ${dueLabel}
            </div>
            <h4>${escapeHtml(h.title)}</h4>
            <div class="review-item-meta">
              <span>${escapeHtml(h.mistakeDetail || '詳細メモなし')}</span>
              <span>演習日: ${h.completedAt ? h.completedAt.slice(0, 10) : '-'}</span>
            </div>
          </div>
          <button class="btn btn-primary btn-sm btn-re-try" data-hid="${escapeHtml(h.id)}">再挑戦する</button>
        </div>`;
      }).join('');

      container.querySelectorAll('.btn-re-try').forEach(btn => {
        btn.addEventListener('click', () => {
          const target = history.find(item => item.id === btn.getAttribute('data-hid'));
          if (!target) return;
          const network = contentData?.network?.find(q=>q.itemId===target.itemId);
          if(network) { startNetworkQuestion(network,target.id); return; }
          const item = items.find(i => i.id === target.itemId);
          switchTab('quest');
          startQuestRun({
            type: '誤答を直す',
            category: target.category,
            title: `【再挑戦】${target.title.replace(/^【再挑戦】/, '')}`,
            sourceRef: item ? item.source : '前回の記録',
            questionText: item && item.questionText
              ? item.questionText
              : `【前回のあなたの答案】\n${target.userAnswer || '(なし)'}\n\n解説を見ずに、正しい答案を作成してください。`,
            previousMistake: `${target.mistakeReason || '誤答'}: ${target.mistakeDetail || ''}`,
            recommendedMinutes: 20,
            reason: '前回のつまずきを克服するため、解説を見ずに再挑戦します。',
            criteria: '前回の誤りを修正し、設問の要求を満たす答案が書けること。',
            itemId: target.itemId,
            historyId: target.id,
            decisionSource: 'manual'
          });
        });
      });
    }

    const counts = { '読み落とし': 0, '知識不足': 0, '設問要求とのずれ': 0, '時間不足': 0 };
    history.forEach(h => {
      if (!h.isCorrect && h.mistakeReason && counts[h.mistakeReason] !== undefined) {
        counts[h.mistakeReason]++;
      }
    });
    const max = Math.max(1, ...Object.values(counts));
    countsRow.innerHTML = Object.entries(counts).map(([name, count]) => `
      <div class="mistake-count-box${count === max && count > 0 ? ' top' : ''}">
        <div class="mistake-name">${name}</div>
        <div class="mistake-num">${count}<small>回</small></div>
      </div>
    `).join('');

    renderHistoryList(history);
  } catch (err) {
    container.innerHTML = '<p class="text-muted">読み込みに失敗しました</p>';
  }
}

function renderLearningLanes(content) {
  const host = document.getElementById('learningLanes');
  if (!content?.quiz?.stats) {
    host.innerHTML = '<p class="text-muted">進捗を読み込めませんでした。</p>';
    return;
  }
  const ap = content.quiz.stats.ap;
  const sc = content.quiz.stats.sc;
  const written = content.written || [];
  const attemptedWritten = written.filter(w => w.attempted).length;
  const network = content.network || [];
  const awsLanes = (content.aws?.courses || []).map(c => ({
    name: `AWS ${c.examCode}（${c.level}）`,
    done: c.stats.studied,
    total: c.stats.total,
    detail: `覚えていた定着 ${c.stats.mastered}問・復習待ち ${c.stats.due}問`
  }));
  const gcpLanes = (content.gcp?.courses || []).map(c => ({
    name: `GCP ${c.examCode}（${c.level}）`,
    done: c.stats.studied,
    total: c.stats.total,
    detail: `覚えていた定着 ${c.stats.mastered}問・復習待ち ${c.stats.due}問`
  }));
  const lanes = [
    ...['am1','am2','pm1','pm2'].map(part=>{ const qs=network.filter(q=>q.part===part); return {name:`NW ${{am1:'午前Ⅰ',am2:'午前Ⅱ',pm1:'午後Ⅰ',pm2:'午後Ⅱ'}[part]}`,done:qs.filter(q=>q.attempted).length,total:qs.length,detail:`できた ${qs.filter(q=>q.done).length}・要復習 ${qs.filter(q=>q.attempted&&!q.done).length}`}; }),
    { name: '応用情報 午前 / 科目A-1', done: ap.studied, total: ap.total, detail: `定着 ${ap.mastered}問・復習待ち ${ap.due}問` },
    { name: '支援士 午前II / 科目A-2', done: sc.studied, total: sc.total, detail: `定着 ${sc.mastered}問・復習待ち ${sc.due}問` },
    { name: '支援士 記述 / 科目B', done: attemptedWritten, total: written.length, detail: '答案を書いて採点した問題' },
    ...awsLanes,
    ...gcpLanes,
    ...STUDY_EXAM_IDS.flatMap(id => {
      const stats = content.quiz.stats[id];
      return stats?.total ? [{ name: categoryName(id), done: stats.studied, total: stats.total,
        detail: `定着 ${stats.mastered}問・復習待ち ${stats.due}問` }] : [];
    }),
    ...(content.claude ? [{name:'Claude · CCDV-F',done:content.claude.stats.studied,total:content.claude.stats.total,detail:`定着 ${content.claude.stats.mastered}問・復習待ち ${content.claude.stats.due}問`}] : [])
  ];
  host.innerHTML = lanes.map(lane => `
    <div class="learning-lane">
      <div class="learning-lane-name">${escapeHtml(lane.name)}</div>
      <div class="learning-lane-progress">${lane.done} / ${lane.total}</div>
      <div class="learning-lane-detail">${escapeHtml(lane.detail)}</div>
    </div>`).join('');
}

function renderHistoryList(history) {
  const list = document.getElementById('historyList');
  const recent = history.slice(0, 10);
  if (recent.length === 0) {
    list.innerHTML = '<p class="text-muted">まだ記録がありません。最初のクエストをやってみましょう。</p>';
    return;
  }
  list.innerHTML = recent.map(h => {
    const status = h.isCorrect ? '<span class="hist-ok">⭕</span>' : (h.resolved ? '<span class="hist-ok">✔ 克服</span>' : '<span class="hist-ng">❌</span>');
    const src = h.decisionSource === 'jev' ? '<span class="mini-jev" title="Jev が選定">Jev</span>' : '';
    return `
      <div class="history-row">
        <span class="history-date">${h.completedAt ? h.completedAt.slice(5, 10).replace('-', '/') : '-'}</span>
        ${status}
        <span class="history-title">${escapeHtml(h.title)}</span>
        ${src}
        <span class="history-score">${escapeHtml(SCORE_LABELS[h.understandingScore] || '')}</span>
      </div>
      ${h.nwAnswers?`<details class="nw-history"><summary>${h.gradingMode==='self-recall'?`自己判定: ${h.isCorrect?'覚えていた':'覚えていない'}（公式採点ではありません）`:`${h.gradingMode==='official-key'?'公式正解で採点':'設問別の自己採点'} ${h.nwScore.correct} / ${h.nwScore.total}`}${h.nwScore.excluded?`（無効 ${h.nwScore.excluded}小問を除外）`:''} · 答案を見る</summary>${h.nwAnswers.map(a=>`<p>${escapeHtml(a.id==='choice'?(h.gradingMode==='self-recall'?'想起':'選択回答'):`設問${a.id}`)} · ${a.isCorrect?(h.gradingMode==='self-recall'?'覚えていた':'できた'):(h.gradingMode==='self-recall'?'覚えていない':'できなかった')}${a.correctChoice?` · 正解 ${escapeHtml(a.correctChoice)}`:''}</p><pre>${escapeHtml(a.answer)}</pre>`).join('')}</details>`:''}`;
  }).join('');
}

async function fetchHistory({ force = false } = {}) {
  if (!force && STATE.historyData && Date.now() - STATE.historyAt < 30000) return STATE.historyData;
  if (!force && STATE.historyPromise) return STATE.historyPromise;
  const req = api('/api/history').then(data => {
    STATE.historyData = data;
    STATE.historyAt = Date.now();
    return data;
  }).finally(() => {
    if (STATE.historyPromise === req) STATE.historyPromise = null;
  });
  STATE.historyPromise = req;
  return req;
}

async function updateReviewBadge({ force = false } = {}) {
  // 直近に取得済みなら再取得しない（タブ切替ごとの /api/history を避ける）
  if (!force && STATE.badgeAt && Date.now() - STATE.badgeAt < 30000) return;
  try {
    const data = await fetchHistory({ force });
    STATE.badgeAt = Date.now();
    // 一問一答は「前回間違えて復習期限が来た問題」だけをバッジに数える
    const quizWrongDue = (data.quizStats ? data.quizStats.wrongDue : 0) + (data.awsStats ? data.awsStats.wrongDue : 0) + (data.gcpStats ? data.gcpStats.wrongDue : 0) + (data.claudeStats?.wrongDue || 0);
    const pendingCount = (data.history || []).filter(h => !isArchivedCategory(h.category)).filter(isPendingReview).length + quizWrongDue;
    const badge = document.getElementById('reviewCountBadge');
    badge.textContent = pendingCount;
    badge.hidden = pendingCount === 0;
  } catch (e) { /* バッジ更新失敗は無視 */ }
}

// --- 学習の草（GitHub風ヒートマップ） ---
function localDateKey(date) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function solvedCountOf(historyEntry) {
  if (historyEntry.kind === 'quiz') return Math.max(1, historyEntry.quizResult?.total || 1);
  if (Array.isArray(historyEntry.nwAnswers) && historyEntry.nwAnswers.length) return historyEntry.nwAnswers.length;
  return 1;
}

function computeGrassScale(activeCounts) {
  if (!activeCounts.length) return { min: 0, max: 0, cap: 0 };
  const sorted = [...activeCounts].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const p95 = sorted.length >= 10 ? sorted[Math.floor((sorted.length - 1) * 0.95)] : max;
  const cap = p95 > min ? p95 : max;
  return { min, max, cap };
}

function grassLevel(count, scale) {
  if (!count) return 0;
  if (!scale || scale.min === scale.max) return 1;
  const ratio = (count - scale.min) / (scale.cap - scale.min);
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function initActivityGrass() {
  const host = document.getElementById('activityGrass');
  if (!host || !host.addEventListener) return;
  const showDetail = e => {
    const cell = e.target?.closest?.('.grass-cell[data-label]');
    const detail = cell && document.getElementById('activityDetail');
    if (detail) detail.textContent = cell.getAttribute('data-label');
  };
  host.addEventListener('mouseover', showDetail);
  host.addEventListener('click', showDetail);
}

function refreshActivityGrassDisplay() {
  const host = document.getElementById('activityGrass');
  if (host) renderActivityGrass(host, STATE.historyData?.history || []);
}

async function loadActivityGrass({ force = false } = {}) {
  const host = document.getElementById('activityGrass');
  if (!host) return;
  if (!host.innerHTML) renderActivityGrass(host, STATE.historyData?.history || []);
  if (STATE.offline) return;
  try {
    const data = await fetchHistory({ force });
    renderActivityGrass(host, data.history || []);
  } catch (e) { /* 草の取得失敗は学習の邪魔をしない */ }
}

function renderActivityGrass(host, history) {
  const counts = new Map();
  for (const h of history) {
    if (!h.completedAt || isArchivedCategory(h.category)) continue;
    const date = new Date(h.completedAt);
    if (Number.isNaN(date.getTime())) continue;
    const key = localDateKey(date);
    counts.set(key, (counts.get(key) || 0) + solvedCountOf(h));
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = localDateKey(today);
  const livePending = (!STATE.quiz?.practice && Array.isArray(STATE.quiz?.answers)) ? STATE.quiz.answers.length : 0;
  if (livePending > 0) counts.set(todayKey, (counts.get(todayKey) || 0) + livePending);
  const start = new Date(today);
  start.setDate(today.getDate() - today.getDay() - 52 * 7);

  const activeCounts = [];
  for (let w = 0; w < 53; w++) {
    for (let d = 0; d < 7; d++) {
      const date = new Date(start);
      date.setDate(start.getDate() + w * 7 + d);
      if (date > today) break;
      const count = counts.get(localDateKey(date)) || 0;
      if (count > 0) activeCounts.push(count);
    }
  }
  const scale = computeGrassScale(activeCounts);

  const weekdays = '<div class="grass-weekdays" aria-hidden="true"><span class="grass-month">&nbsp;</span><span></span><span>月</span><span></span><span>水</span><span></span><span>金</span><span></span></div>';
  let totalQuestions = 0;
  let activeDays = 0;
  let prevMonth = null;
  const weeks = [];
  for (let w = 0; w < 53; w++) {
    const weekStart = new Date(start);
    weekStart.setDate(start.getDate() + w * 7);
    const month = weekStart.getMonth();
    let monthLabel = '';
    if (w === 0) {
      const week2 = new Date(start);
      week2.setDate(start.getDate() + 2 * 7);
      if (week2.getMonth() === month) monthLabel = `${month + 1}月`;
    } else if (month !== prevMonth) {
      monthLabel = `${month + 1}月`;
    }
    prevMonth = month;
    const cells = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(weekStart);
      date.setDate(weekStart.getDate() + d);
      if (date > today) {
        cells.push('<span class="grass-cell future" aria-hidden="true"></span>');
        continue;
      }
      const key = localDateKey(date);
      const count = counts.get(key) || 0;
      const isToday = key === todayKey;
      if (count > 0) { totalQuestions += count; activeDays++; }
      const label = `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日: ${count}問`;
      cells.push(`<span class="grass-cell lv${grassLevel(count, scale)}${isToday ? ' today' : ''}" data-label="${label}" title="${label}"></span>`);
    }
    weeks.push(`<div class="grass-week"><span class="grass-month">${monthLabel}</span>${cells.join('')}</div>`);
  }
  host.innerHTML = weekdays + weeks.join('');
  const scrollEl = document.getElementById('activityScroll');
  if (scrollEl && typeof scrollEl.scrollWidth === 'number') scrollEl.scrollLeft = scrollEl.scrollWidth;
  const todayCount = counts.get(todayKey) || 0;
  const summaryEl = document.getElementById('activitySummary');
  if (summaryEl) summaryEl.textContent = `直近1年で ${totalQuestions}問・${activeDays}日学習（今日 ${todayCount}問）`;
}

async function loadItemList() {
  const list = document.getElementById('itemList');
  try {
    const data = await api('/api/registered-items');
    const items = (data.items || []).filter(i => !isArchivedCategory(i.category));
    document.getElementById('itemCount').textContent = `${items.length}件`;
    setHidden('itemCard', items.length === 0);
    if (items.length === 0) {
      list.innerHTML = '';
      return;
    }
    list.innerHTML = items.map(i => `
      <div class="item-row">
        <span class="tag tag-cat">${escapeHtml(categoryName(i.category))}</span>
        <span class="item-title">${escapeHtml(i.title)}</span>
        <span class="item-meta">${i.type === 'sc_past_paper' ? '過去問' : escapeHtml(i.nextAction || '')}</span>
      </div>
    `).join('');
  } catch (e) {
    setHidden('itemCard', false);
    list.innerHTML = '<p class="text-muted">読み込みに失敗しました</p>';
  }
}

// --- 7. 設定 (Jev / データ) ---
function initSettings() {
  const keyInput = document.getElementById('txtJevKey');

  document.getElementById('btnToggleKey').addEventListener('click', () => {
    keyInput.type = keyInput.type === 'password' ? 'text' : 'password';
  });

  keyInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') saveAndTestKey();
  });

  document.getElementById('btnSaveJevKey').addEventListener('click', saveAndTestKey);

  document.getElementById('btnTestJev').addEventListener('click', async () => {
    await runJevTest('');
  });
  document.getElementById('btnTestJevCloud').addEventListener('click', async () => {
    await runJevTest('');
  });

  document.getElementById('btnDeleteJevKey').addEventListener('click', async () => {
    if (!confirm('保存済みの Jev APIキーを削除しますか？（ルールで動作するようになります）')) return;
    const data = await api('/api/settings/jev-key', { body: { apiKey: '' } });
    showToast(data.message || data.error || '削除しました', data.success ? 'info' : 'error');
    setHidden('jevTestResult', true);
    await checkJevStatus({ force: true });
  });

  document.getElementById('btnExportJson').addEventListener('click', downloadBackup);

  document.getElementById('inImportJson').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!confirm(`「${file.name}」で現在のデータを置き換えます。よろしいですか？`)) return;
    try {
      const json = JSON.parse(await file.text());
      const data = await api('/api/backup', { body: json });
      showToast(data.message || data.error, data.success ? 'success' : 'error');
      if (data.success) {
        invalidateLibrary();
        loadRecommendedQuest();
        updateReviewBadge();
        loadActivityGrass();
      }
    } catch (err) {
      showToast('JSONファイルを読み込めませんでした', 'error');
    }
  });
}

async function saveAndTestKey() {
  const keyInput = document.getElementById('txtJevKey');
  const key = keyInput.value.trim();
  if (!key) {
    showToast('APIキーを入力してください', 'error');
    keyInput.focus();
    return;
  }

  const btn = document.getElementById('btnSaveJevKey');
  btn.disabled = true;
  try {
    // 先に接続テストし、キーが無効（認証エラー）なら保存しない
    const test = await runJevTest(key, { saving: true });
    if (!test || (!test.success && test.errorType === 'auth')) return;

    const saved = await api('/api/settings/jev-key', { body: { apiKey: key } });
    if (!saved.success) {
      showToast(saved.error || '保存に失敗しました', 'error');
      return;
    }
    showToast(test.success ? 'Jev APIキーを保存しました' : 'キーを保存しました（接続は後で再確認してください）', test.success ? 'success' : 'warn');
    keyInput.value = '';
    keyInput.type = 'password';
    await checkJevStatus({ force: true });
    if (test.success) loadRecommendedQuest();
  } finally {
    btn.disabled = false;
  }
}

async function runJevTest(key, { saving = false } = {}) {
  const resultBox = document.getElementById('jevTestResult');
  resultBox.hidden = false;
  resultBox.className = 'jev-test-result';
  resultBox.textContent = 'Jev に接続しています...';

  try {
    const data = await api('/api/settings/test-jev', { body: { apiKey: key } });
    if (data.success) {
      resultBox.className = 'jev-test-result success';
      resultBox.innerHTML = `✅ <strong>${escapeHtml(data.message)}</strong><br>これからのクエスト選定と理解度判定に Jev が使われます。`;
    } else {
      let note = 'Jev に接続できない間は、アプリ内ルールで動作します。';
      if (saving && data.errorType === 'auth') note = 'キーは保存していません。正しいキーを入力し直してください。';
      else if (saving) note = 'キーは保存しました。ネットワークが回復すれば Jev が使われます。';
      resultBox.className = 'jev-test-result error';
      resultBox.innerHTML = `⚠️ <strong>接続できませんでした:</strong> ${escapeHtml(data.error || '通信エラー')}<br><small>${note}</small>`;
    }
    return data;
  } catch (err) {
    resultBox.className = 'jev-test-result error';
    resultBox.textContent = `通信エラー: ${err.message}`;
    return null;
  }
}

// --- 8. 一問一答 ---
const QUIZ_FORMAT_KEY = 'jlq.quizFormat';
const OFFLINE_DECK_KEY = 'jlq.offlineDeck';
const PENDING_RESULTS_KEY = 'jlq.pendingQuizResults';
const OFFLINE_DECK_SIZE = 60;

// 形式（自己採点 / 選択肢あり）は端末ごとに覚えておく
function preferredQuizFormat() {
  return storageGet(QUIZ_FORMAT_KEY) === 'choice' ? 'choice' : 'self';
}

function initQuiz() {
  document.getElementById('btnQuizReveal').addEventListener('click', revealQuizAnswer);
  document.querySelectorAll('#quizConfidence .confidence-choice').forEach(btn => {
    btn.addEventListener('click', () => setQuizConfidence(btn.getAttribute('data-confidence')));
  });
  document.getElementById('quizMistakeReason').addEventListener('change', e => {
    const quiz = STATE.quiz;
    if (!quiz || !quiz.answers.length) return;
    quiz.answers[quiz.answers.length - 1].mistakeReason = e.target.value;
  });
  document.getElementById('btnQuizRight').addEventListener('click', () => judgeQuizCard(true));
  document.getElementById('btnQuizWrong').addEventListener('click', () => judgeQuizCard(false));
  document.getElementById('btnQuizNext').addEventListener('click', goNextQuizCard);
  document.getElementById('btnQuizQuit').addEventListener('click', quitQuiz);
  document.getElementById('btnQuizReport').addEventListener('click', () => {
    const form = document.getElementById('quizReportForm');
    form.hidden = !form.hidden;
    if (!form.hidden) document.getElementById('quizReportNote').focus();
  });
  document.getElementById('btnQuizReportSend').addEventListener('click', sendQuizReport);
  document.getElementById('btnQuizReview').addEventListener('click', () => {
    switchTab('quest');
    startQuizRun({
      type: '一問一答',
      category: 'sc',
      title: '【復習】一問一答',
      quiz: { exam: 'all', mode: 'review', count: 20 },
      reason: '間違えた問題と、忘れかけた問題を出し直して記憶を定着させます。',
      criteria: '答えを見る前に自分の答えを言えること。',
      decisionSource: 'manual'
    });
  });

  // キーボード操作
  //   Space/Enter で答えを表示、Y/→ で覚えてた、N/← でまだ、判定後は Enter で次へ
  document.addEventListener('keydown', e => {
    if (!STATE.quiz || document.getElementById('quizRunCard').hidden) return;
    const typing = e.target instanceof Element && e.target.closest('input, textarea, select');
    const confidenceControl = e.target instanceof Element && e.target.closest('#quizConfidence button');
    if (typing || confidenceControl || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    // A focused link/button/summary keeps its own Enter/Space behaviour (open the link, press the button).
    const nativeControl = e.target instanceof Element && e.target.closest('a[href], button:not(:disabled), summary');
    if (nativeControl && (e.key === 'Enter' || e.key === ' ')) return;
    const card = STATE.quiz.cards[STATE.quiz.index];
    const revealed = !document.getElementById('quizAnswerBox').hidden;
    const answered=STATE.quiz.answers.some(a=>a.id===card?.id);
    if(answered && e.key==='Enter') {e.preventDefault();goNextQuizCard();return;}
    if (!revealed && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      revealQuizAnswer();
    } else if (revealed && (e.key === 'y' || e.key === 'Y' || e.key === 'ArrowRight')) {
      e.preventDefault();
      judgeQuizCard(true);
    } else if (revealed && (e.key === 'n' || e.key === 'N' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      judgeQuizCard(false);
    }
  });

  // 報告理由の選択肢（サーバーの定義と同じ）
  const reasonSelect = document.getElementById('quizReportReason');
  ['答えが間違っている', '問題文が分かりにくい', '元の過去問と内容が合っていない', '公式資料と内容が合っていない', 'その他']
    .forEach(r => reasonSelect.add(new Option(r, r)));
}

// クラウド資格の問題はオフライン用の保存（最大60問）の対象外。オフラインでは接続が必要と伝える
const CLOUD_OFFLINE_MESSAGE = 'AWS・GCP・Claudeの問題はオフラインでは使えません。オンラインに接続してからもう一度開いてください';
function isCloudExam(exam) {
  return typeof exam === 'string' && (exam === 'claude' || exam.startsWith('claude-') || exam === 'aws' || exam.startsWith('aws-') || exam === 'gcp' || exam.startsWith('gcp-'));
}

async function startQuizRun(quest) {
  const previousRequestId = STATE.questRequestId;
  const quiz = { format: preferredQuizFormat(), ...(quest.quiz || {}) };
  const studyExam = STUDY_EXAM_IDS.includes(quiz.exam);
  const offlineMessage = studyExam ? `${categoryName(quiz.exam)}の問題を解くには、オンライン接続が必要です。`
    : isCloudExam(quiz.exam) ? CLOUD_OFFLINE_MESSAGE : '';
  let cards;
  if (STATE.offline && offlineMessage) {
    showToast(offlineMessage, 'warn');
    return;
  }
  if (STATE.offline) {
    cards = offlineDeckCards(quiz);
  } else if (Array.isArray(quest.prefetchedCards) && quest.prefetchedFormat === quiz.format) {
    cards = quest.prefetchedCards.slice();
  } else {
    try {
      const params = new URLSearchParams(Object.entries(quiz).map(([k, v]) => [k, String(v)]));
      const data = await api(`/api/quiz/deck?${params}`);
      cards = data.cards || [];
    } catch (err) {
      // 通信できないときは保存しておいた問題で続ける（AWS は保存の対象外なので、接続が必要と伝える）
      enterOfflineMode();
      if (offlineMessage) {
        showToast(offlineMessage, 'warn');
        return;
      }
      cards = offlineDeckCards(quiz);
    }
  }
  if (cards.length === 0) {
    const msg = quiz.mode === 'review' ? '復習期限が来た問題はありません'
      : quiz.mode === 'weak' ? '弱点分野はまだありません（5回以上解いた分野で正答率7割未満のものが弱点になります）'
        : STATE.offline ? 'オフライン用の問題がありません。オンラインのときに一度アプリを開いてください'
          : '出題できる問題がありません（すべて学習済みです）';
    showToast(msg, 'info');
    return;
  }

  if (previousRequestId !== STATE.questRequestId) return;
  if (!canReplaceQuestRun()) return;
  ++STATE.questRequestId;
  stopTimer();
  STATE.currentQuest = quest;
  STATE.quiz = { quest, cards, index: 0, answers: [], startedAt: Date.now(), saving: false, format: quiz.format, confidence: null };
  setHidden('questHeroCard', true);
  setHidden('questRunCard', true);
  setHidden('completionBanner', true);
  setHidden('quizRunCard', false);
  document.getElementById('quizTitle').textContent = quest.title;
  document.getElementById('quizCatTag').textContent = categoryName(studyExam ? quiz.exam : ['aws','gcp','claude'].includes(quest.category) ? quest.category : 'sc');
  const notice = document.getElementById('quizDeckNotice');
  notice.textContent = cards.length < quiz.count ? '希望の' + quiz.count + '問のうち、出題できる' + cards.length + '問で始めます。' : '';
  notice.hidden = !notice.textContent;
  renderQuizCard();
  document.getElementById('quizRunCard').scrollIntoView({ behavior: 'smooth' });
}

function renderQuizCard() {
  const { cards, index, answers } = STATE.quiz;
  const card = cards[index];
  STATE.quiz.confidence = null;
  document.getElementById('quizCounter').textContent = `${index + 1} / ${cards.length}`;
  document.getElementById('quizBarFill').style.width = `${(index / cards.length) * 100}%`;
  document.getElementById('quizSourceTag').textContent = card.sourceLabel;
  document.getElementById('quizTopic').textContent = card.field ? `${card.topic}（${card.field}）` : card.topic;
  const question = document.getElementById('quizQuestion');
  question.textContent = card.question;
  question.classList.toggle('fe-question', card.family === 'fe');
  const figures = document.getElementById('quizFigures');
  figures.replaceChildren();
  for (const figure of card.figures || []) {
    const link = document.createElement('a');
    link.href = figure.src;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const image = document.createElement('img');
    image.src = figure.src;
    image.alt = figure.alt;
    link.append(image);
    figures.append(link);
  }
  figures.hidden = !figures.childElementCount;
  document.getElementById('quizAnswer').textContent = card.answer;
  document.getElementById('quizAnswerLabel').textContent = '正解';
  document.getElementById('quizExplanation').textContent=card.explanation || 'この教材には解説本文は収録されていません。出典リンクで根拠を確認してください。';
  document.getElementById('quizSourceLink').href = card.url;
  const isAws = card.family === 'aws';
  const isGcp = card.family === 'gcp';
  const isClaude = card.family === 'claude';
  const isCloud = isAws || isGcp || isClaude;
  const studyExam = STUDY_EXAM_IDS.includes(card.family);
  // aws.amazon.com は「公式サイト」、docs.aws.amazon.com は「公式ドキュメント」と表記を分ける
  document.getElementById('quizSourceLink').textContent = isAws
    ? `AWS${card.sourceKind === 'site' ? '公式サイト' : '公式ドキュメント'}で確認する ↗`
    : isGcp ? 'Google Cloud公式の試験ガイドで確認する ↗' : isClaude ? '公式資料で根拠を確認する ↗' : studyExam ? '出典を確認する ↗' : '元の過去問と解説を見る ↗';
  const sourceNote = document.getElementById('quizSourceNote');
  const original = isCloud || (studyExam && card.sourceKind === 'original');
  sourceNote.textContent = original ? `オリジナル問題（公式問題ではありません）・${card.checkedAt} 確認`
    : studyExam ? `公式公開資料の問題・${card.checkedAt} 確認` : '';
  sourceNote.hidden = !sourceNote.textContent;
  // 回答・解説が複数の公式資料に基づく問題は、ほかの根拠も並べる
  const more = document.getElementById('quizMoreSources');
  more.replaceChildren();
  const others = (card.sources || []).slice(1);
  if (isCloud && others.length) {
    more.append('ほかの根拠: ');
    others.forEach((href, i) => {
      const a = document.createElement('a');
      a.className = 'run-link';
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = `${i + 1} ↗`;
      more.append(a, ' ');
    });
  }
  more.hidden = !(isCloud && others.length);
  document.getElementById('quizReportNote').value = '';
  document.getElementById('quizMistakeReason').value = '';
  document.querySelectorAll('#quizConfidence .confidence-choice').forEach(btn => {
    btn.disabled = false;
    btn.setAttribute('aria-pressed', 'false');
  });
  setHidden('quizMistakeCheck', true);
  setHidden('quizReportForm', true);
  setHidden('quizAnswerBox', true);
  setHidden('quizJudge', true);
  setHidden('quizNext', true);
  for (const id of ['btnQuizRight', 'btnQuizWrong']) {
    const b = document.getElementById(id);
    b.disabled = false; b.classList.remove('chosen'); b.removeAttribute('aria-pressed');
  }
  syncQuizNext();

  // 選択肢は思い出すためのヒント。選んでも採点せず、答えを見て自己判定する
  const choicesBox = document.getElementById('quizChoices');
  if (card.choices) {
    choicesBox.innerHTML = card.choices.map((c, i) => `
      <li class="quiz-choice"><span class="choice-no">${i + 1}</span><span class="choice-text">${escapeHtml(c)}</span></li>`).join('');
    choicesBox.hidden = false;
  } else {
    choicesBox.hidden = true;
    choicesBox.innerHTML = '';
  }
  setHidden('btnQuizReveal', false);
  const correct = answers.filter(a => a.correct).length;
  document.getElementById('quizScore').textContent = answers.length ? `⭕ ${correct} / ❌ ${answers.length - correct}` : '';
  const quitBtn = document.getElementById('btnQuizQuit');
  if (quitBtn) quitBtn.textContent = (!STATE.quiz.practice && answers.length > 0) ? 'ここまで保存・中断' : '中断する';
}

function revealQuizAnswer() {
  const quiz = STATE.quiz;
  if (!quiz || quiz.saving || !document.getElementById('quizAnswerBox').hidden) return;
  const card = quiz.cards[quiz.index];
  document.querySelectorAll('#quizChoices .quiz-choice').forEach((el, i) => {
    el.classList.toggle('correct', card.choices?.[i] === card.answer);
  });
  setHidden('quizAnswerBox', false);
  setHidden('quizJudge', false);
  setHidden('btnQuizReveal', true);
}

function setQuizConfidence(value) {
  if (!STATE.quiz || !['high', 'medium', 'low'].includes(value)
    || STATE.quiz.answers.some(a => a.id === STATE.quiz.cards[STATE.quiz.index].id)) return;
  STATE.quiz.confidence = value;
  document.querySelectorAll('#quizConfidence .confidence-choice').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.getAttribute('data-confidence') === value));
  });
}

function recordQuizAnswer(correct) {
  const quiz = STATE.quiz;
  if(quiz.answers.some(a=>a.id===quiz.cards[quiz.index]?.id))return false;
  const answer = {
    id: quiz.cards[quiz.index].id,
    correct,
    confidence: quiz.confidence,
    mistakeReason: ''
  };
  quiz.answers.push(answer);
  document.querySelectorAll('#quizConfidence .confidence-choice').forEach(btn => { btn.disabled = true; });
  setHidden('quizMistakeCheck', correct);
  document.getElementById('quizMistakeReason').value = '';
  if (!quiz.practice) {
    const quitBtn = document.getElementById('btnQuizQuit');
    if (quitBtn) quitBtn.textContent = 'ここまで保存・中断';
    const activityCard = document.getElementById('activityCard');
    if (activityCard && !activityCard.hidden) refreshActivityGrassDisplay();
  }
  return true;
}

// "Next" stays disabled only while a save is in flight; card progression itself is immediate and local.
function syncQuizNext() {
  const quiz = STATE.quiz;
  if (!quiz) return;
  const btn = document.getElementById('btnQuizNext');
  const label = document.getElementById('quizNextLabel');
  if (quiz.saving) {
    btn.disabled = true; label.textContent = '保存中…';
  } else {
    btn.disabled = false; label.textContent = '次へ';
  }
}
function goNextQuizCard() {
  const quiz = STATE.quiz;
  if (!quiz || quiz.saving || !quiz.answers.some(a=>a.id===quiz.cards[quiz.index]?.id)) return;
  quiz.index++;
  if (quiz.index < quiz.cards.length) renderQuizCard();
  else finishQuiz();
}

function judgeQuizCard(correct) {
  const quiz = STATE.quiz;
  if (!quiz || quiz.saving) return;
  if(document.getElementById('quizAnswerBox').hidden || !recordQuizAnswer(correct))return;
  document.getElementById('quizAnswerLabel').textContent=correct?'覚えていた · 正解':'覚え直す · 正解';
  // The judge row stays in place (disabled, choice marked) and "next" appears on its own row
  // below, so a double-click or held key on the judge button cannot land on "next".
  for(const [id,ok] of [['btnQuizRight',true],['btnQuizWrong',false]]){
    const b=document.getElementById(id);b.disabled=true;b.classList.toggle('chosen',ok===correct);b.setAttribute('aria-pressed',String(ok===correct));
  }
  setHidden('quizNext',false);
  syncQuizNext();
}

async function sendQuizReport() {
  const quiz = STATE.quiz;
  if (!quiz) return;
  const card = quiz.cards[quiz.index];
  if (STATE.offline) {
    showToast('オフライン中は報告できません。オンラインのときにもう一度お試しください', 'warn');
    return;
  }
  const data = await api('/api/quiz/reports', {
    body: {
      cardId: card.id,
      reason: document.getElementById('quizReportReason').value,
      note: document.getElementById('quizReportNote').value.trim()
    }
  });
  if (data.success) {
    showToast('報告しました。教材タブの「報告した問題」から確認できます', 'success');
    setHidden('quizReportForm', true);
  } else {
    showToast(data.error || '報告できませんでした', 'error');
  }
}

async function quitQuiz() {
  const quiz = STATE.quiz;
  // Quitting mid-save used to drop the quiz state, so a failed save could not be retried.
  if (quiz?.saving) {
    showToast('保存中です。完了するか失敗してから中断してください', 'info');
    return;
  }
  if (quiz && quiz.answers.length > 0) {
    if (confirm(quiz.practice
      ? `ここまでの${quiz.answers.length}問の練習を終了しますか？
この再挑戦は保存されません。`
      : `ここまでの${quiz.answers.length}問の結果を保存して終わりますか？
（キャンセルすると、このまま続けられます）`)) {
      await finishQuiz();
      return;
    }
    // Cancel keeps the quiz, its unsaved answers and the screen. Discarding needs its own confirmation.
    if (!confirm(quiz.practice
      ? 'この練習を保存せずに破棄しますか？'
      : `ここまでの${quiz.answers.length}問の回答を保存せずに破棄しますか？
（キャンセルすると、このまま続けられます）`)) return;
  }
  STATE.quiz = null;
  refreshActivityGrassDisplay();
  setHidden('quizRunCard', true);
  setHidden('questHeroCard', false);
}

async function finishQuiz() {
  const quiz = STATE.quiz;
  if (quiz.saving) return;
  if(quiz.practice) {
    STATE.quiz=null;setHidden('quizRunCard',true);
    renderQuizCompletion({summary:'覚え直しの練習完了',evaluation:{decisionSource:'practice'},
      wrongCards:quiz.cards.filter(c=>quiz.answers.some(a=>a.id===c.id&&!a.correct)),
      message:'練習の結果です。最初の回答履歴と復習予定はそのままです。'},quiz);
    return;
  }
  quiz.saving = true;
  document.getElementById('quizBarFill').style.width = '100%';
  syncQuizNext();
  const payload = {
    answers: quiz.answers,
    title: quiz.quest.title,
    minutes: Math.max(1, Math.round((Date.now() - quiz.startedAt) / 60000)),
    reason: quiz.quest.reason,
    criteria: quiz.quest.criteria,
    decisionSource: quiz.quest.decisionSource,
    format: quiz.format
  };
  try {
    if (STATE.offline) {
      queueQuizResult(payload, quiz);
      return;
    }
    const data = await api('/api/quiz/answers', { body: payload });
    if (!data.success) {
      const retryHint=quiz.index>=quiz.cards.length
        ? '「次へ」で再送できます。'
        : '回答を続けるか、「中断する」でここまでの結果を再送できます。';
      showToast(`${data.error || '結果を保存できませんでした'} · ${retryHint}`, 'error');
      // Only a completed deck has moved beyond the rendered card. A partial quit
      // must keep its current question so continuing and retrying stay aligned.
      if(quiz.index>=quiz.cards.length)quiz.index=Math.max(0,quiz.cards.length-1);
      return;
    }
    STATE.quiz = null;
    setHidden('quizRunCard', true);
    renderQuizCompletion(data,quiz);
    invalidateLibrary();
    updateReviewBadge();
    loadActivityGrass();
  } catch (err) {
    // 通信が切れていたら、あとで送る
    enterOfflineMode();
    queueQuizResult(payload, quiz);
  } finally {
    quiz.saving = false;
    syncQuizNext();
  }
}

function renderQuizCompletion(data,quiz) {
  const wrongIds=new Set((quiz?.answers || []).filter(a=>!a.correct).map(a=>a.id));
  STATE.nwRetry=null;
  STATE.quizRetry=quiz ? {quest:quiz.quest,cards:quiz.cards.filter(c=>wrongIds.has(c.id)),format:quiz.format} : null;
  setHidden('btnCompRetry',!STATE.quizRetry?.cards.length);
  document.getElementById('btnCompRetry').textContent='間違えた問題だけもう一度';
  document.getElementById('btnCompNext').textContent = '次のクエストへ';
  setHidden('completionBanner', false);
  const ev = data.evaluation || {};
  document.getElementById('compTitle').textContent = data.summary;
  document.getElementById('compScoreTag').textContent = `理解度: ${SCORE_LABELS[ev.understandingScore] || '-'}`;
  const lowConfidenceCorrect = data.history?.quizResult?.lowConfidenceCorrect || 0;
  const reviewParts = [];
  if (data.wrongCards.length) reviewParts.push(`誤答 ${data.wrongCards.length}問は明日`);
  if (lowConfidenceCorrect) reviewParts.push(`自信なし正解 ${lowConfidenceCorrect}問は3日以内`);
  document.getElementById('compReviewTag').textContent = reviewParts.length
    ? `復習: ${reviewParts.join('・')}` : '復習: 間隔をあけて再確認';
  document.getElementById('compSourceTag').textContent = ev.decisionSource === 'jev' ? '判定: 🧠 Jev (Score / Noul)'
    : ev.decisionSource === 'offline' ? '判定: 📴 オンライン復帰後に保存' : '判定: 📋 ルール';
  const cloud = ['aws','gcp','claude'].includes(data.history?.category) ? data.history.category : null;
  const studyExam = STUDY_EXAM_IDS.includes(data.history?.category) ? data.history.category : null;
  const all = data.stats && data.stats[studyExam || cloud || 'all'];
  const weak = (data.weakFields || []).map(f => `${f.name}（${Math.round(f.accuracy * 100)}%）`).join('、');
  document.getElementById('compMessage').textContent = data.message || (all
    ? `${studyExam ? `${categoryName(studyExam)} 一問一答` : cloud === 'claude' ? 'Claude · CCDV-F' : cloud ? `${cloud.toUpperCase()}一問一答（全コース）` : '一問一答'}の学習済み: ${all.studied} / ${all.total}問（定着 ${all.mastered}問）。${weak ? `弱点の${cloud ? '領域' : '分野'}: ${weak}。` : ''}覚えていた問題も 3日後・7日後…と間隔をあけて再確認します。`
    : '');
  setHidden('compAnswerNotes', true);
  setHidden('compKeywordBox', true);
  setHidden('compReviewBox', true);

  document.getElementById('compWrongList').innerHTML = data.wrongCards.map(c => `
    <li>
      <span class="wrong-q">${escapeHtml(c.question)}</span>
      <span class="wrong-a">→ ${escapeHtml(c.answer)}</span>
      ${c.explanation ? `<span class="wrong-e">${escapeHtml(c.explanation)}</span>` : ''}
      <a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.sourceLabel)} ↗</a>
    </li>`).join('');
  setHidden('compWrongBox', data.wrongCards.length === 0);
  document.getElementById('completionBanner').scrollIntoView({ behavior: 'smooth' });
}

function renderQuizReviewCard(stats) {
  const due = stats ? stats.due : 0;
  setHidden('quizReviewCard', due === 0);
  if (due > 0) {
    document.getElementById('quizReviewText').textContent = stats.wrongDue
      ? `復習期限が来た問題が ${due}問あります（うち前回間違えた問題 ${stats.wrongDue}問）。`
      : `復習期限が来た問題が ${due}問あります。`;
  }
}

// --- 9. 教材タブ ---
function libraryCount() { return Number(document.getElementById('libraryCount').value) || 20; }
function showLibrarySection(value, focus = false) {
  document.querySelectorAll('[data-library-section]').forEach(el => { el.hidden = el.dataset.librarySection !== value; });
  storageSet('jlq.librarySection', value);
  if (focus) document.querySelector('[data-library-section="'+value+'"] .card-heading')?.focus();
}
function pageRows(rows, key, resetKey) {
  STATE.libraryPages ||= {};
  let page = STATE.libraryPages[key] || { index:0, filter:resetKey };
  if (page.filter !== resetKey) page = { index:0, filter:resetKey };
  const size=2, pages=Math.max(1,Math.ceil(rows.length/size));
  page.index=Math.max(0,Math.min(page.index,pages-1)); STATE.libraryPages[key]=page;
  document.getElementById(key+'PageStatus').textContent = rows.length ? (page.index*size+1)+'–'+Math.min((page.index+1)*size,rows.length)+' / '+rows.length+'件（'+(page.index+1)+' / '+pages+'ページ）' : '0件';
  document.getElementById(key+'Prev').disabled=page.index===0;
  document.getElementById(key+'Next').disabled=page.index>=pages-1;
  return rows.slice(page.index*size,(page.index+1)*size);
}
function initLibrary() {
  const section=document.getElementById('librarySection');
  const saved=storageGet('jlq.librarySection');
  if ([...section.options].some(o=>o.value===saved)) section.value=saved;
  document.querySelectorAll('[data-library-section] .card-heading').forEach(h=>h.tabIndex=-1);
  showLibrarySection(section.value);
  section.addEventListener('change',()=>showLibrarySection(section.value,true));
  const savedCount=Number(storageGet('jlq.libraryCount'));
  const countSelect=document.getElementById('libraryCount');
  countSelect.value=String([1,5,10,20,30,50,100].includes(savedCount)?savedCount:STATE.conditions.count);
  countSelect.addEventListener('change',()=>storageSet('jlq.libraryCount',countSelect.value));
  for (const cloud of ['aws','gcp']) document.getElementById(cloud+'LibraryCourse').addEventListener('change',()=>renderCloudCourses(cloud,STATE.library?.[cloud]));
  for (const key of ['nw','written']) for (const [suffix,delta] of [['Prev',-1],['Next',1]]) {
    document.getElementById(key+suffix).addEventListener('click',()=>{
      if(!STATE.libraryPages?.[key])return;
      STATE.libraryPages[key].index+=delta;
      if(key==='nw')renderNetworkList();else renderWrittenList();
      document.getElementById(key+'PageStatus').focus();
    });
  }
  ['nwYear','nwPart'].forEach(id=>document.getElementById(id).addEventListener('change',renderNetworkList));
  setupPills('nwFilterPills', val=>{ STATE.nwFilter=val; renderNetworkList(); });
  const formatSelect = document.getElementById('libFormat');
  formatSelect.value = preferredQuizFormat();
  formatSelect.addEventListener('change', () => storageSet(QUIZ_FORMAT_KEY, formatSelect.value));

  document.getElementById('btnLibStartQuiz').addEventListener('click', () => {
    const sessionSelect = document.getElementById('libSession');
    const groupSelect = document.getElementById('libGroup');
    const exam = document.getElementById('libExam').value;
    const session = sessionSelect.value;
    const group = groupSelect.value;
    const mode = document.getElementById('libMode').value;
    const format = formatSelect.value;
    const count = libraryCount();
    const examName = { all: '応用情報 午前 + 支援士 午前II', sc: '支援士 午前II', ap: '応用情報 午前' }[exam];
    const labels = [session === 'all' ? '過去5年分' : sessionSelect.selectedOptions[0].textContent];
    if (mode === 'weak') labels.push('弱点分野');
    else if (group !== 'all') labels.push(groupSelect.selectedOptions[0].textContent);
    if (format === 'choice') labels.push('選択肢つき');
    switchTab('quest');
    startQuizRun({
      type: '一問一答',
      category: 'sc',
      title: `一問一答: ${examName}（${labels.join('・')}・${count}問）`,
      quiz: { exam, session, group, mode, count, format },
      reason: '試験問題から選んだ一問一答です。',
      criteria: '答えを見る前に自分の答えを思い浮かべ、正直に採点すること。',
      decisionSource: 'manual'
    });
  });

  document.getElementById('btnWeakQuiz').addEventListener('click', () => {
    switchTab('quest');
    startQuizRun({
      type: '一問一答',
      category: 'sc',
      title: '一問一答: 弱点分野を集中演習（20問）',
      quiz: { exam: 'all', mode: 'weak', count: 20 },
      reason: '正答率の低い分野を重点的に解いて、弱点を埋めます。',
      criteria: '弱点分野の正答率を上げること。',
      decisionSource: 'manual'
    });
  });

  document.getElementById('btnCopyReports').addEventListener('click', copyReports);

  setupPills('writtenFilterPills', val => {
    STATE.writtenFilter = val;
    renderWrittenList();
  });
}

function invalidateLibrary() {
  STATE.library = null;
  STATE.libraryRendered = false;
  STATE.libraryPromise = null;
  STATE.reviewLoadedAt = 0;
  STATE.historyData = null;
  STATE.historyAt = 0;
  STATE.historyPromise = null;
  STATE.badgeAt = 0;
  if (STATE.currentQuest) {
    STATE.currentQuest.prefetchedCards = null;
    STATE.currentQuest.prefetchedFormat = null;
  }
}

async function loadLibrary({ force = false } = {}) {
  if (STATE.offline) {
    showToast('オフライン中は教材の一覧を読み込めません', 'warn');
    return STATE.library;
  }
  if (!force && STATE.library && STATE.libraryRendered) return STATE.library;
  if (!force && STATE.libraryPromise) return STATE.libraryPromise;
  STATE.libraryPromise = (async () => {
  try {
    // NW演習などが先にデータだけ取得済みの場合は、取得を省略して描画だけ行う
    const data = (!force && STATE.library) ? STATE.library : await api('/api/content');
    if (!data.quiz) return STATE.library;
    STATE.library = data;

    const sessionSelect = document.getElementById('libSession');
    if (sessionSelect.options.length === 1) {
      data.quiz.sessions.forEach(s => sessionSelect.add(new Option(s.label, s.session)));
    }
    const groupSelect = document.getElementById('libGroup');
    if (groupSelect.options.length === 1) {
      data.quiz.groups.forEach(g => groupSelect.add(new Option(`${g.name}（${g.area}）`, g.id)));
    }

    const stats = data.quiz.stats;
    document.getElementById('quizStatsGrid').innerHTML = Object.entries(data.quiz.exams).map(([key, exam]) => {
      const s = stats[key];
      const pct = s.total ? Math.round((s.studied / s.total) * 100) : 0;
      return `
        <div class="quiz-stat-box">
          <div class="quiz-stat-name">${escapeHtml(exam.name)}</div>
          <div class="quiz-stat-num">${s.studied}<small> / ${s.total}問</small></div>
          <div class="quiz-stat-bar"><div data-pct="${pct}"></div></div>
          <div class="quiz-stat-meta">定着 ${s.mastered}問 ・ 復習待ち ${s.due}問</div>
        </div>`;
    }).join('');

    renderFieldStats(data.quiz.fields);
    renderReports(data.quiz.reports);
    renderWrittenList();
    renderNetworkList();
    renderAwsCourses(data.aws);
    renderGcpCourses(data.gcp);
    if (data.claude) {
      const s = data.claude.stats;
      document.getElementById('claudeStats').textContent = `学習済み ${s.studied} / ${s.total}問 · 復習待ち ${s.due}問`;
      for (const [id,mode] of [['btnClaudeStudy','practice'],['btnCcdvfReview','review']]) {
        document.getElementById(id).onclick = () => {
          switchTab('quest');
          startQuizRun({type:'一問一答',category:'claude',title:'Claude · CCDV-F',quiz:{exam:'claude-ccdvf',mode,count:libraryCount()},decisionSource:'manual'});
        };
      }
    }
    applyBarWidths();
    loadItemList();
    STATE.libraryRendered = true;
    return STATE.library;
  } catch (e) {
    if (!STATE.library) showToast('教材を読み込めませんでした', 'error');
    return STATE.library;
  } finally {
    STATE.libraryPromise = null;
  }
  })();
  return STATE.libraryPromise;
}

// CSP でインライン style 属性は使えないので、棒グラフの幅は DOM から設定する
function applyBarWidths() {
  document.querySelectorAll('#view-library [data-pct]').forEach(bar => {
    bar.style.width = `${bar.getAttribute('data-pct')}%`;
  });
}

function renderFieldStats(fields) {
  const list = document.getElementById('fieldStatsList');
  const judged = fields.filter(f => f.accuracy !== null);
  setHidden('btnWeakQuiz', !fields.some(f => f.weak));
  if (judged.length === 0) {
    list.innerHTML = '<p class="text-muted">まだ判定できるほど解いていません。一問一答を解くと、分野ごとの正答率がここに表示されます。</p>';
    return;
  }
  // 判定済みの分野を正答率の低い順に、未判定の分野は後ろにまとめる
  const sorted = [...judged].sort((a, b) => a.accuracy - b.accuracy);
  const pending = fields.filter(f => f.accuracy === null && f.attempts > 0);
  list.innerHTML = sorted.map(f => {
    const pct = Math.round(f.accuracy * 100);
    return `
      <div class="field-row${f.weak ? ' weak' : ''}">
        <div class="field-name">${f.weak ? '⚠ ' : ''}${escapeHtml(f.name)} <small>${escapeHtml(f.area)}</small></div>
        <div class="field-bar"><div data-pct="${pct}"></div></div>
        <div class="field-pct">${pct}%<small> ${f.correct}/${f.attempts}回</small></div>
      </div>`;
  }).join('') + (pending.length
    ? `<p class="field-hint">判定前（5回未満）: ${pending.map(f => escapeHtml(f.name)).join('、')}</p>`
    : '');
}

function renderReports(reports) {
  STATE.reports = reports;
  setHidden('emptyReports', reports.length !== 0);
  setHidden('reportCard', reports.length === 0);
  document.getElementById('reportCount').textContent = `${reports.length}件`;
  const list = document.getElementById('reportList');
  list.innerHTML = reports.map(r => `
    <div class="report-row">
      <div class="reading-main">
        <div class="reading-tags">
          <span class="tag tag-type">${escapeHtml(r.card.sourceLabel)}</span>
          <span class="mistake-badge">${escapeHtml(r.reason)}</span>
        </div>
        <p class="report-q">${escapeHtml(r.card.question)}</p>
        <p class="report-a">→ ${escapeHtml(r.card.answer)}</p>
        ${r.note ? `<p class="report-note">メモ: ${escapeHtml(r.note)}</p>` : ''}
      </div>
      <button class="btn btn-ghost btn-sm" data-report="${escapeHtml(r.id)}" type="button">削除</button>
    </div>`).join('');
  list.querySelectorAll('button[data-report]').forEach(btn => {
    btn.addEventListener('click', async () => {
      await api('/api/quiz/reports/delete', { body: { reportId: btn.getAttribute('data-report') } });
      loadLibrary({ force: true });
    });
  });
}

// 報告を、Issue や修正依頼にそのまま貼れる Markdown にしてコピーする
async function copyReports() {
  const reports = STATE.reports || [];
  const text = [
    '## 一問一答の問題報告',
    '',
    ...reports.map(r => [
      `### ${r.card.id}（${r.card.sourceLabel}）`,
      `- 理由: ${r.reason}${r.note ? ` / ${r.note}` : ''}`,
      `- 問題: ${r.card.question}`,
      `- 現在の答え: ${r.card.answer}`,
      `- 元の過去問: ${r.card.url}`,
      ''
    ].join('\n'))
  ].join('\n');
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${reports.length}件の報告をコピーしました`, 'success');
  } catch (e) {
    showToast('コピーできませんでした（ブラウザの設定を確認してください）', 'error');
  }
}

function renderWrittenList() {
  if (!STATE.library) return;
  const written = STATE.library.written;
  const filter = STATE.writtenFilter || 'todo';
  document.getElementById('writtenCount').textContent = `演習済み ${written.filter(w => w.attempted).length} / ${written.length}問`;
  const filtered = written.filter(w => filter === 'all' || (filter === 'done' ? w.attempted : !w.attempted));
  const list = document.getElementById('writtenList');
  const visible = pageRows(filtered, 'written', filter);
  if (filtered.length === 0) {
    list.innerHTML = `<p class="text-muted">${filter === 'done' ? 'まだ演習した問題はありません' : 'すべて演習しました 🎉'}</p>`;
    return;
  }
  list.innerHTML = visible.map(w => `
    <div class="reading-row">
      <div class="reading-main">
        <div class="reading-tags">
          <span class="tag tag-cat">${escapeHtml(w.title.split('「')[0].trim())}</span>
          <span class="tag tag-time">⏱ ${w.minutes}分</span>
          ${w.done ? '<span class="tag tag-source jev">✔ できた</span>' : (w.attempted ? '<span class="tag tag-source warn">要復習</span>' : '')}
        </div>
        <span class="reading-title">${escapeHtml(w.theme)}</span>
        <p class="reading-focus">
          <a class="run-link" href="${escapeHtml(w.questionPdf)}" target="_blank" rel="noopener noreferrer">問題冊子（IPA）↗</a>
          ・ ${escapeHtml(w.note)}
        </p>
      </div>
      <button class="btn btn-secondary btn-sm" data-wid="${escapeHtml(w.id)}" type="button">${w.attempted ? 'もう一度' : '演習する'}</button>
    </div>`).join('');

  list.querySelectorAll('button[data-wid]').forEach(btn => {
    btn.addEventListener('click', () => {
      const w = written.find(x => x.id === btn.getAttribute('data-wid'));
      if (!w) return;
      switchTab('quest');
      startQuestRun({
        type: '過去問を解く',
        category: 'sc',
        title: `過去問記述演習: 支援士 ${w.title}`,
        sourceRef: 'IPA 過去問題',
        questionText: `IPA の問題冊子（PDF）を開き、${w.title.replace(/「.*」$/, '')}を解いてください。\n目安: ${w.minutes}分（本試験は${w.note}）\n\n答案は設問ごとに「設問1(1): …」の形で書きます。解き終わったら解答例と照らし合わせて自己採点してください。`,
        url: w.questionPdf,
        answerUrl: w.answerPdf,
        recommendedMinutes: w.minutes,
        reason: '支援士の午後/科目Bの本番の問題で、記述力と設問の読解力を鍛えます。',
        criteria: '時間内に全設問の答案を書き、解答例のキーワードと照らし合わせて自己採点すること。',
        itemId: w.itemId,
        decisionSource: 'manual'
      });
    });
  });
}

// --- AWS コース（基礎 / SAA / SAP）---
const AWS_MODE_LABELS = { mix: '新しい問題', review: '復習', weak: '弱点の領域' };

function startCloudQuiz(cloud, exam, label, mode, count = 10) {
  const name = cloud.toUpperCase();
  switchTab('quest');
  startQuizRun({
    type: '一問一答',
    category: cloud,
    title: `${name}一問一答: ${label}（${AWS_MODE_LABELS[mode] || '演習'}・${count}問）`,
    quiz: { exam, mode, count },
    reason: mode === 'review'
      ? '覚えていなかった問題と、忘れかける頃の問題を出し直して記憶を定着させます。'
      : `${name}の公式試験ガイドに沿ったオリジナル問題で知識を確認します。`,
    criteria: '答えを見る前に自分の答えを思い出し、「覚えていた／覚えていない」を正直に選ぶこと。',
    decisionSource: 'manual'
  });
}

function startAwsQuiz(exam, label, mode, count = 10) { return startCloudQuiz('aws', exam, label, mode, count); }

function renderCloudCourses(cloud, data) {
  const name = cloud.toUpperCase();
  const grid = document.getElementById(`${cloud}CourseGrid`);
  if (!data || !data.courses?.length) {
    grid.innerHTML = `<p class="text-muted">${name}の問題を読み込めませんでした。</p>`;
    return;
  }
  document.getElementById(`${cloud}Count`).textContent = `学習済み ${data.stats.studied} / ${data.stats.total}問`;
  const select=document.getElementById(cloud+'LibraryCourse');
  const selected=select.value;
  select.innerHTML=data.courses.map(c=>'<option value="'+escapeHtml(c.id)+'">'+escapeHtml(c.examCode+' · '+c.level)+'</option>').join('');
  if(data.courses.some(c=>c.id===selected))select.value=selected;
  grid.innerHTML = data.courses.filter(c=>c.id===select.value).map(c => {
    const pct = c.stats.total ? Math.round((c.stats.studied / c.stats.total) * 100) : 0;
    const weak = c.fields.filter(f => f.weak);
    const domains = c.fields.map(f => {
      const w = c.domains.find(d => `${c.exam}-${d.id}` === f.id)?.weight;
      const rate = f.accuracy === null ? '判定前' : `${Math.round(f.accuracy * 100)}%`;
      return `<li class="${f.weak ? 'weak' : ''}"><span>${escapeHtml(f.name)}${w ? `（配分${w}%）` : ''}</span><span>${f.studied}/${f.total}問・覚えていた割合 ${rate}${f.weak ? ' ⚠弱点' : ''}</span></li>`;
    }).join('');
    return `
      <div class="aws-course" data-course="${escapeHtml(c.id)}">
        <div class="aws-course-head">
          <div><strong>${escapeHtml(c.level)}</strong><span class="aws-code"> ${escapeHtml(c.examCode)}</span></div>
          <span class="count-label">${c.stats.studied} / ${c.stats.total}問</span>
        </div>
        <p class="aws-course-name">${escapeHtml(c.name)}</p>
        ${c.notice ? `<details class="library-details"><summary>試験範囲の注意</summary><p class="field-hint">${escapeHtml(c.notice)}</p></details>` : ''}
        <div class="quiz-stat-bar"><div data-pct="${pct}"></div></div>
        <div class="quiz-stat-meta">定着 ${c.stats.mastered}問 ・ 復習待ち ${c.stats.due}問（うち覚えていない ${c.stats.wrongDue}問）</div>
        <details class="library-details"><summary>領域ごとの進捗・出典</summary><ul class="aws-domains">${domains}</ul><a class="run-link" href="${escapeHtml(c.guideUrl)}" target="_blank" rel="noopener noreferrer">公式試験ガイド ↗</a></details>
        <div class="aws-course-actions">
          <button class="btn btn-primary btn-sm" type="button" data-mode="practice">▶ はじめる</button>
          <button class="btn btn-secondary btn-sm" type="button" data-mode="review"${c.stats.due ? '' : ' disabled'}>復習 ${c.stats.due}問</button>
          <button class="btn btn-secondary btn-sm" type="button" data-mode="weak"${weak.length ? '' : ' disabled'}>弱点の領域</button>
        </div>
        <a class="run-link" href="${escapeHtml(c.guideUrl)}" target="_blank" rel="noopener noreferrer">${name}公式の試験ガイド ↗</a>
      </div>`;
  }).join('');
  grid.querySelectorAll('.aws-course').forEach(card => {
    const course = data.courses.find(c => c.id === card.getAttribute('data-course'));
    card.querySelectorAll('button[data-mode]').forEach(btn => {
      btn.addEventListener('click', () => startCloudQuiz(cloud, course.exam, `${course.examCode} ${course.level}`, btn.getAttribute('data-mode'),libraryCount()));
    });
  });
}

function renderAwsCourses(data) { renderCloudCourses('aws', data); }
function renderGcpCourses(data) { renderCloudCourses('gcp', data); }

function renderCloudReviewCard(cloud, courseStats) {
  const rows = (cloud === 'aws' ? AWS_COURSE_UI : GCP_COURSE_UI).map(c => ({ ...c, stats: courseStats?.[c.id] })).filter(r => r.stats && r.stats.due > 0);
  setHidden(`${cloud}ReviewCard`, rows.length === 0);
  if (rows.length === 0) return;
  document.getElementById(`${cloud}ReviewText`).textContent = rows
    .map(r => `${r.label}: ${r.stats.due}問${r.stats.wrongDue ? `（覚えていない ${r.stats.wrongDue}問）` : ''}`).join(' ／ ') + ' の復習期限が来ています。';
  const box = document.getElementById(`${cloud}ReviewButtons`);
  box.innerHTML = rows.map(r => `<button class="btn btn-primary btn-sm" type="button" data-exam="${escapeHtml(r.exam)}">${escapeHtml(r.label)} を復習</button>`).join('');
  box.querySelectorAll('button').forEach(btn => {
    const row = rows.find(r => r.exam === btn.getAttribute('data-exam'));
    btn.addEventListener('click', () => startCloudQuiz(cloud, row.exam, row.label, 'review', 20));
  });
}

function renderAwsReviewCard(courseStats) { renderCloudReviewCard('aws', courseStats); }
function renderGcpReviewCard(courseStats) { renderCloudReviewCard('gcp', courseStats); }

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => { /* 登録できなくても通常どおり使える */ });
}

function initOffline() {
  document.getElementById('btnOfflineQuiz').addEventListener('click', () => {
    startQuizRun({
      type: '一問一答',
      category: 'sc',
      title: '一問一答（オフライン）',
      quiz: { exam: 'all', mode: 'mix', count: 10 },
      reason: 'オフラインでも、保存しておいた問題で一問一答を続けられます。',
      criteria: '答えを見る前に自分の答えを思い浮かべ、正直に採点すること。',
      decisionSource: 'offline'
    });
  });
  window.addEventListener('offline', () => enterOfflineMode());
  window.addEventListener('online', async () => {
    if (!STATE.offline) return;
    showToast('オンラインに戻りました', 'success');
    // ログイン前にオフラインで起動していた場合は、画面を読み込み直して通常どおり始める
    if (document.getElementById('appShell').dataset.offlineBoot === '1') {
      window.location.reload();
      return;
    }
    STATE.offline = false;
    updateOfflineUi();
    await flushPendingQuizResults();
    loadRecommendedQuest();
  });
}

function loadOfflineDeck() {
  try {
    const deck = JSON.parse(storageGet(OFFLINE_DECK_KEY) || '[]');
    return Array.isArray(deck) ? deck : [];
  } catch (e) {
    return [];
  }
}

function loadPendingResults() {
  try {
    const list = JSON.parse(storageGet(PENDING_RESULTS_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

// オンラインのうちに、次に解く問題をまとめて端末に保存しておく（問題は公開教材のみ、個人情報は含まない）
async function refreshOfflineDeck() {
  try {
    const data = await api(`/api/quiz/deck?mode=mix&count=30`);
    const more = await api(`/api/quiz/deck?mode=new&count=30`);
    const seen = new Set();
    const cards = [...(data.cards || []), ...(more.cards || [])]
      .filter(c => !seen.has(c.id) && seen.add(c.id))
      .slice(0, OFFLINE_DECK_SIZE)
      .map(({ id, exam, sessionLabel, no, topic, question, answer, field, group, sourceLabel, url }) =>
        ({ id, exam, sessionLabel, no, topic, question, answer, field, group, sourceLabel, url }));
    if (cards.length) storageSet(OFFLINE_DECK_KEY, JSON.stringify(cards));
  } catch (e) { /* 取れなくても次回に再挑戦 */ }
}

// オフライン用の出題: まだ解いていない（送信待ちに入っていない）問題から選ぶ
function offlineDeckCards(quiz) {
  const answered = new Set(loadPendingResults().flatMap(r => r.answers.map(a => a.id)));
  const deck = loadOfflineDeck();
  const cards = deck
    .filter(c => !answered.has(c.id))
    .filter(c => !quiz.exam || quiz.exam === 'all' || c.exam === quiz.exam)
    .slice(0, quiz.count || 10);
  if (quiz.format !== 'choice') return cards;
  // 4択はオフライン用の問題の答えから選択肢を作る
  return cards.map(card => {
    const others = deck.filter(c => c.id !== card.id && c.answer !== card.answer);
    const sameGroup = others.filter(c => c.group === card.group);
    const pool = [...shuffleList(sameGroup), ...shuffleList(others)];
    const distractors = [...new Set(pool.map(c => c.answer))].slice(0, 3);
    return { ...card, choices: shuffleList([card.answer, ...distractors]) };
  });
}

function shuffleList(list) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function queueQuizResult(payload, quiz) {
  const pending = loadPendingResults();
  pending.push(payload);
  storageSet(PENDING_RESULTS_KEY, JSON.stringify(pending));
  STATE.quiz = null;
  setHidden('quizRunCard', true);
  const correct = payload.answers.filter(a => a.correct).length;
  const wrongIds = new Set(payload.answers.filter(a => !a.correct).map(a => a.id));
  renderQuizCompletion({
    summary: `${payload.answers.length}問中${correct}問正解`,
    evaluation: { decisionSource: 'offline' },
    wrongCards: quiz.cards.filter(c => wrongIds.has(c.id)),
    message: 'オフラインで解いた結果を端末に保存しました。次にオンラインになったときに自動で送信され、復習の予定に反映されます。'
  },quiz);
  updateOfflineUi();
}

async function flushPendingQuizResults() {
  const pending = loadPendingResults();
  if (pending.length === 0) return;
  const rest = [];
  for (const payload of pending) {
    try {
      const data = await api('/api/quiz/answers', { body: payload });
      // 400（該当する問題がない）は送り直しても成功しないので捨てる
      if (!data.success && data.error && !/該当する問題/.test(data.error)) rest.push(payload);
    } catch (e) {
      rest.push(payload);
    }
  }
  storageSet(PENDING_RESULTS_KEY, JSON.stringify(rest));
  const sent = pending.length - rest.length;
  if (sent > 0) {
    showToast(`オフラインで解いた一問一答の結果（${sent}回分）を保存しました`, 'success');
    invalidateLibrary();
    updateReviewBadge();
    loadActivityGrass();
  }
}

function enterOfflineMode() {
  if (STATE.offline) return;
  STATE.offline = true;
  // ログイン前（通信できずに起動した場合）でも、一問一答だけは使えるようにする
  if (document.getElementById('appShell').hidden) {
    setHidden('authScreen', true);
    setHidden('appShell', false);
    document.getElementById('appShell').dataset.offlineBoot = '1';
    switchTab('quest');
    setHidden('questHeroCard', true);
  }
  updateOfflineUi();
}

function updateOfflineUi() {
  const offline = Boolean(STATE.offline);
  setHidden('offlineChip', !offline);
  setHidden('offlineBanner', !offline);
  // 条件の選択やクエストの提案はサーバーが必要なので、オフライン中は隠す
  document.querySelector('.filter-bar').hidden = offline;
  if (offline && document.getElementById('appShell').dataset.offlineBoot === '1') {
    document.getElementById('jevChipText').textContent = 'Jev 接続なし';
  }
  if (offline) {
    const pending = loadPendingResults().length;
    const left = offlineDeckCards({ exam: 'all', count: OFFLINE_DECK_SIZE }).length;
    document.getElementById('offlineBannerText').textContent =
       `保存しておいた一問一答（残り${left}問）を解けます。AWS・GCPの問題はオフラインでは使えません（オンライン接続が必要です）。` +
      (pending ? `送信待ちの結果が${pending}回分あり、オンラインに戻ると自動で保存されます。` : '結果は次にオンラインになったときに自動で保存されます。');
  }
}

async function checkJevStatus({ force = false } = {}) {
  if (!force && STATE.jevChecked) return STATE.jev;
  const tag = document.getElementById('jevStatusTag');
  const chip = document.getElementById('jevChip');
  const chipText = document.getElementById('jevChipText');
  const statusBox = document.getElementById('keyStatusBox');
  try {
    const data = await api('/api/status');
    STATE.jev = data;
    const fromEnv = data.keySource === 'env';
    const isCloud = data.mode === 'cloud';

    chip.classList.toggle('on', data.jevConfigured);
    chipText.textContent = data.jevConfigured ? 'Jev 有効' : 'Jev 未設定';

    tag.className = `status-indicator-tag${data.jevConfigured ? ' active' : ''}`;
    tag.textContent = data.jevConfigured ? '🟢 Jev 有効' : '⚪ 未設定（ルールで動作中）';

    if (data.jevConfigured) {
      statusBox.innerHTML = `使用中のキー: <code>${escapeHtml(data.maskedKey)}</code>
        <span class="key-source">${fromEnv ? (isCloud ? 'Vercel の環境変数 JEV_API_KEY から読み込み' : '環境変数 JEV_API_KEY から読み込み') : 'この画面で保存したキー'}</span>`;
    } else if (isCloud) {
      statusBox.innerHTML = 'まだキーが設定されていません。下の手順で Vercel の環境変数に登録してください。';
    } else {
      statusBox.innerHTML = 'まだキーが設定されていません。下の欄にキーを貼り付けて「保存して接続テスト」を押してください。';
    }
    statusBox.className = `key-status${data.jevConfigured ? ' on' : ''}`;

    // クラウド版は Vercel の環境変数で管理し、ローカル版は画面から保存できる
    setHidden('keyFormRow', isCloud);
    setHidden('localKeyHelp', isCloud);
    setHidden('cloudKeyHelp', !isCloud);
    setHidden('btnTestJevCloud', !data.jevConfigured);
    document.getElementById('dataLocationText').innerHTML = isCloud
      ? '学習データはあなたのアカウント専用の領域 (Supabase) に保存されています。本人以外は読み書きできません。'
      : '学習データはこのPCの <code>data/store.json</code> に保存されています（APIキーはバックアップに含まれません）。';

    // 環境変数で設定済みの場合は画面から変更できない
    document.getElementById('txtJevKey').disabled = fromEnv;
    document.getElementById('btnSaveJevKey').disabled = fromEnv;
    document.getElementById('btnDeleteJevKey').hidden = data.keySource !== 'saved';
    document.getElementById('btnTestJev').hidden = !data.jevConfigured;
    document.getElementById('txtJevKey').placeholder = data.keySource === 'saved'
      ? '新しいキーに差し替える場合のみ入力'
      : (fromEnv ? '環境変数で設定済み' : 'APIキーを貼り付け');

    setHidden('setupBanner', data.jevConfigured || storageGet(SETUP_DISMISS_KEY) === '1');
    document.getElementById('appVersion').textContent = `${data.appName || 'Jev 学習クエスト'} v${data.version || ''}`;
    STATE.jevChecked = true;
    return data;
  } catch (e) {
    tag.textContent = '状態を取得できません';
    chipText.textContent = 'Jev 不明';
  }
}
