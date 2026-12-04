/**
 * 已登入使用者的問題回報頁。
 *
 * 僅在雲端站（cloudEnabled）且通過 /api/me 驗證的登入帳號可見；
 * 未登入者只看到說明與登入連結，不呈現表單也不暴露任何紀錄。
 */
import { cloudLoginHref } from './cloud-view.js';

const CATEGORY_OPTIONS = [
  { value: 'question', label: '題目／翻譯錯誤' },
  { value: 'ui', label: '畫面或操作問題' },
  { value: 'bug', label: '功能異常' },
  { value: 'suggestion', label: '功能建議' },
  { value: 'other', label: '其他' },
];

const CATEGORY_LABELS = new Map(CATEGORY_OPTIONS.map((item) => [item.value, item.label]));

const STATUS_LABELS = new Map([
  ['open', '待處理'],
  ['read', '已讀'],
  ['resolved', '已解決'],
]);

const ERROR_MESSAGES = new Map([
  ['INVALID_CATEGORY', '請選擇有效的回報類型。'],
  ['INVALID_SUMMARY', '請輸入主旨（1～100 字）。'],
  ['INVALID_DETAIL', '請輸入詳細說明（1～2000 字）。'],
  ['INVALID_PAGE_PATH', '發生頁面的文字過長（最多 120 字）。'],
  ['INVALID_ISSUE_CODE', '題目回報代碼格式不正確或過長。'],
  ['RATE_LIMITED', '一小時內最多送出 10 則回報，請稍後再試。'],
  ['ACCOUNT_CHANGED', '帳號已變更，請重新載入頁面。'],
  ['UNAUTHENTICATED', '請先登入後再送出回報。'],
  ['NOT_ALLOWED', '此帳號尚未開放雲端功能。'],
]);

const DATE_FORMAT = new Intl.DateTimeFormat('zh-TW', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/**
 * 呼叫問題回報 API，保留 Worker 錯誤碼供畫面提示。
 */
function createReportApi() {
  let accountId;
  async function request(path, { method = 'GET', data } = {}) {
    const headers = {};
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    if (accountId) headers['X-Cloud-Account'] = accountId;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
        headers,
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      if (response.ok) return await response.json();
      const body = await response.json().catch(() => null);
      throw Object.assign(new Error('回報 API 請求失敗'), { status: response.status, code: body?.error });
    } finally { clearTimeout(timer); }
  }

  return {
    async me() {
      const account = await request('/api/me');
      accountId = account.accountId;
      return account;
    },
    listMine: () => request('/api/reports/mine'),
    create: (data) => request('/api/reports', { method: 'POST', data }),
  };
}

/**
 * 掛載問題回報頁。測試可注入 account、api 與 location。
 */
export async function initReportPage({
  mount,
  cloudEnabled = false,
  account,
  api = createReportApi(),
  location = globalThis.location,
} = {}) {
  const doc = mount.ownerDocument;
  const make = (tag, text, className) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };

  const status = make('p', '', 'backup-msg');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  mount.replaceChildren(status);
  const showStatus = (message) => { status.textContent = message; };

  if (!cloudEnabled) {
    showStatus('此頁只在新網址可用');
    return;
  }

  function showLoginGate(message) {
    const card = make('div', '', 'card report-gate');
    card.append(make('p', message));
    const actions = make('div', '', 'actions');
    const login = make('a', '用 Google 登入', 'btn');
    login.href = cloudLoginHref({
      pathname: location?.pathname || '/report',
      search: location?.search || '',
    });
    actions.append(login);
    card.append(actions);
    mount.replaceChildren(status, card);
    showStatus('');
  }

  showStatus('正在確認登入狀態…');
  try {
    if (account === undefined) account = await api.me();
  } catch (error) {
    if (error?.status === 401 || error?.code === 'UNAUTHENTICATED') {
      showLoginGate('問題回報目前僅開放給已登入的使用者。請先登入雲端帳號後再使用。');
      return;
    }
    if (error?.status === 403 || error?.code === 'NOT_ALLOWED') {
      showStatus('此帳號尚未開放雲端功能。');
      return;
    }
    showStatus('無法確認登入狀態，請重新整理後再試。');
    return;
  }
  if (!account) {
    showLoginGate('問題回報目前僅開放給已登入的使用者。請先登入雲端帳號後再使用。');
    return;
  }

  const formCard = make('section', '', 'card report-form-card');
  const head = make('h2', '提交新回報', 'report-sec-title');
  const who = make('p', `目前登入帳號：${account.email}`, 'setting-note');

  const form = make('form', '', 'report-form');
  form.noValidate = true;

  const catWrap = make('div', '', 'setting');
  const catLabel = make('label', '問題類型', 'setting-label');
  catLabel.htmlFor = 'report-category';
  const catSelect = make('select', '', 'text-input');
  catSelect.id = 'report-category';
  for (const option of CATEGORY_OPTIONS) {
    const opt = make('option', option.label);
    opt.value = option.value;
    catSelect.append(opt);
  }
  catWrap.append(catLabel, catSelect);

  const pageWrap = make('div', '', 'setting');
  const pageLabel = make('label', '發生頁面（選填，例如：日文測驗／漢字表）', 'setting-label');
  pageLabel.htmlFor = 'report-page';
  const pageInput = make('input', '', 'text-input');
  pageInput.id = 'report-page';
  pageInput.type = 'text';
  pageInput.maxLength = 120;
  pageInput.placeholder = '例如：/ja/quiz 或 日文文法頁';
  pageWrap.append(pageLabel, pageInput);

  const summaryWrap = make('div', '', 'setting');
  const summaryLabel = make('label', '主旨（必填，最多 100 字）', 'setting-label');
  summaryLabel.htmlFor = 'report-summary';
  const summaryInput = make('input', '', 'text-input');
  summaryInput.id = 'report-summary';
  summaryInput.type = 'text';
  summaryInput.maxLength = 100;
  summaryInput.required = true;
  summaryInput.placeholder = '簡短描述遇到的問題或建議';
  summaryWrap.append(summaryLabel, summaryInput);

  const detailWrap = make('div', '', 'setting');
  const detailLabel = make('label', '詳細說明（必填，最多 2000 字）', 'setting-label');
  detailLabel.htmlFor = 'report-detail';
  const detailInput = make('textarea', '', 'text-input report-textarea');
  detailInput.id = 'report-detail';
  detailInput.rows = 5;
  detailInput.maxLength = 2000;
  detailInput.required = true;
  detailInput.placeholder = '請說明操作步驟、看到的現象或希望改進的地方…';
  detailWrap.append(detailLabel, detailInput);

  const codeWrap = make('div', '', 'setting');
  const codeLabel = make('label', '題目回報代碼（選填，測驗頁複製的 langissue1:... 可貼在這裡）', 'setting-label');
  codeLabel.htmlFor = 'report-issue-code';
  const codeInput = make('input', '', 'text-input');
  codeInput.id = 'report-issue-code';
  codeInput.type = 'text';
  codeInput.maxLength = 4000;
  codeInput.placeholder = 'langissue1:...';
  codeWrap.append(codeLabel, codeInput);

  const actions = make('div', '', 'actions');
  const submitBtn = make('button', '送出回報', 'btn');
  submitBtn.type = 'submit';
  actions.append(submitBtn);

  form.append(catWrap, pageWrap, summaryWrap, detailWrap, codeWrap, actions);
  formCard.append(head, who, form);

  const historyCard = make('section', '', 'card report-history-card');
  const historyHead = make('div', '', 'report-history-head');
  historyHead.append(make('h2', '我的回報紀錄', 'report-sec-title'));
  const refreshBtn = make('button', '重新整理', 'btn ghost sm');
  refreshBtn.type = 'button';
  historyHead.append(refreshBtn);
  const historyList = make('div', '', 'report-list');
  historyCard.append(historyHead, historyList);

  mount.replaceChildren(status, formCard, historyCard);

  function formatTime(timestamp) {
    const date = new Date(timestamp);
    return Number.isFinite(timestamp) && Number.isFinite(date.getTime()) ? DATE_FORMAT.format(date) : '—';
  }

  function renderHistory(reports) {
    if (!reports.length) {
      historyList.replaceChildren(make('p', '你還沒有送出過回報。', 'setting-note'));
      return;
    }
    const items = reports.map((report) => {
      const card = make('article', '', 'report-item');
      const top = make('div', '', 'report-item-top');
      const badge = make('span', STATUS_LABELS.get(report.status) ?? report.status, `report-status is-${report.status}`);
      const cat = make('span', CATEGORY_LABELS.get(report.category) ?? report.category, 'report-cat');
      const time = make('time', formatTime(report.createdAt), 'report-time');
      if (Number.isFinite(report.createdAt)) time.dateTime = new Date(report.createdAt).toISOString();
      top.append(badge, cat, time);
      const title = make('h3', report.summary, 'report-item-title');
      const body = make('p', report.detail, 'report-item-detail');
      card.append(top, title, body);
      if (report.pagePath) {
        card.append(make('p', `頁面：${report.pagePath}`, 'report-item-meta'));
      }
      return card;
    });
    historyList.replaceChildren(...items);
  }

  async function loadHistory() {
    refreshBtn.disabled = true;
    try {
      const { reports } = await api.listMine();
      renderHistory(reports || []);
    } catch (error) {
      if (error?.status === 401 || error?.code === 'UNAUTHENTICATED') {
        showLoginGate('登入狀態已失效，請重新登入後查看回報紀錄。');
        return;
      }
      historyList.replaceChildren(make('p', ERROR_MESSAGES.get(error?.code) ?? '無法載入回報紀錄，請稍後再試。', 'setting-note'));
    } finally {
      refreshBtn.disabled = false;
    }
  }

  refreshBtn.addEventListener('click', () => { void loadHistory(); });

  let submitting = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;
    const summary = summaryInput.value.trim();
    const detail = detailInput.value.trim();
    if (!summary) {
      showStatus(ERROR_MESSAGES.get('INVALID_SUMMARY'));
      summaryInput.focus();
      return;
    }
    if (!detail) {
      showStatus(ERROR_MESSAGES.get('INVALID_DETAIL'));
      detailInput.focus();
      return;
    }
    submitting = true;
    submitBtn.disabled = true;
    showStatus('正在送出回報…');
    try {
      await api.create({
        category: catSelect.value,
        pagePath: pageInput.value.trim(),
        summary,
        detail,
        issueCode: codeInput.value.trim(),
      });
      form.reset();
      showStatus('已送出回報，感謝你的回饋！');
      await loadHistory();
    } catch (error) {
      if (error?.status === 401 || error?.code === 'UNAUTHENTICATED') {
        showLoginGate('登入狀態已失效，請重新登入後再送出回報。');
        return;
      }
      showStatus(ERROR_MESSAGES.get(error?.code) ?? '送出失敗，請稍後再試。');
    } finally {
      submitting = false;
      submitBtn.disabled = false;
    }
  });

  showStatus('');
  await loadHistory();
}
