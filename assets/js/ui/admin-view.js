import { decodeIssueCode } from '../core/issue-code.js';
import { cloudLoginHref } from './cloud-view.js';

const MEMBERS_PATH = '/api/admin/members';
const REPORTS_PATH = '/api/admin/reports';
const EMAIL_STATUS_PATH = '/api/admin/email/status';
const EMAIL_TEST_PATH = '/api/admin/email/test';
const ROLE_LABELS = new Map([
  ['owner', '擁有者'],
  ['admin', '管理員'],
  ['member', '成員'],
]);
const REPORT_CATEGORY_LABELS = new Map([
  ['question', '題目／翻譯錯誤'],
  ['ui', '畫面或操作問題'],
  ['bug', '功能異常'],
  ['suggestion', '功能建議'],
  ['other', '其他'],
]);
const REPORT_STATUS_LABELS = new Map([
  ['open', '待處理'],
  ['read', '已讀'],
  ['resolved', '已解決'],
]);
const ERROR_MESSAGES = new Map([
  ['INVALID_EMAIL', '請輸入有效的 Email（最多 254 字）。'],
  ['INVALID_NICKNAME', '暱稱最多 40 字。'],
  ['INVALID_STATUS', '回報狀態不合法。'],
  ['ALREADY_EXISTS', '已在名單中'],
  ['FORBIDDEN', '你沒有執行此操作的權限。'],
  ['OWNER_ONLY', '只有擁有者可以執行此操作。'],
  ['OWNER_PROTECTED', '擁有者的角色與名單資格受保護。'],
  ['ACCOUNT_CHANGED', '帳號已變更，請重新載入頁面。'],
  ['NOT_FOUND', '找不到指定項目，請重新整理後再試。'],
  ['CONFLICT', '資料已變更，請重新整理後再試。'],
  ['EMAIL_NOT_CONFIGURED', '尚未設定 RESEND_API_KEY，無法寄送測試信。'],
  ['EMAIL_NO_RECIPIENT', '找不到收件人信箱（請確認白名單已有 owner 或設定 RESEND_TO）。'],
  ['EMAIL_SEND_FAILED', 'Resend 寄信失敗，請檢查 API Key、寄件人設定或 Resend 後台日誌。'],
]);
const DATE_FORMAT = new Intl.DateTimeFormat('zh-TW', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/**
 * 後台請求保留 Worker 錯誤碼，讓畫面能區分重複成員與權限失效。
 */
function createAdminApi() {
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
      if (response.status === 204) return;
      if (response.ok) return await response.json();
      const body = await response.json().catch(() => null);
      throw Object.assign(new Error('管理 API 請求失敗'), { status: response.status, code: body?.error });
    } finally { clearTimeout(timer); }
  }

  return {
    async me() {
      const account = await request('/api/me');
      accountId = account.accountId;
      return account;
    },
    listMembers: () => request(MEMBERS_PATH),
    addMember: (data) => request(MEMBERS_PATH, { method: 'POST', data }),
    updateMember: (email, data) => request(MEMBERS_PATH + '/' + encodeURIComponent(email), { method: 'PATCH', data }),
    removeMember: (email) => request(MEMBERS_PATH + '/' + encodeURIComponent(email), { method: 'DELETE' }),
    listReports: (status) => request(REPORTS_PATH + (status && status !== 'all' ? '?status=' + encodeURIComponent(status) : '')),
    updateReport: (id, data) => request(REPORTS_PATH + '/' + encodeURIComponent(id), { method: 'PATCH', data }),
    emailStatus: () => request(EMAIL_STATUS_PATH),
    sendTestEmail: () => request(EMAIL_TEST_PATH, { method: 'POST' }),
  };
}

/**
 * 掛載管理後台。呼叫端以站點設定提供 cloudEnabled。
 * account 未提供時查 /api/me；測試可注入 account、api 與 confirmRemoval。
 */
export async function initAdminPage({
  mount,
  cloudEnabled = false,
  account,
  api = createAdminApi(),
  confirmRemoval = (email) => globalThis.confirm('確定要將 ' + email + ' 移出名單？'),
} = {}) {
  const doc = mount.ownerDocument;
  function element(tag, content) {
    const node = doc.createElement(tag);
    if (content !== undefined) node.textContent = content;
    return node;
  }

  const status = element('p');
  status.setAttribute('role', 'status');
  mount.replaceChildren(status);
  const showStatus = (message) => { status.textContent = message; };
  if (!cloudEnabled) {
    showStatus('此頁只在新網址可用');
    return;
  }

  function denyAccess({ showLogin = false } = {}) {
    const card = element('div');
    card.className = 'card report-gate';
    const actions = element('div');
    actions.className = 'actions';
    if (showLogin) {
      const login = element('a', '用 Google 登入');
      login.className = 'btn';
      login.href = cloudLoginHref({
        pathname: globalThis.location?.pathname || '/admin',
        search: globalThis.location?.search || '',
      });
      actions.append(login);
    }
    const home = element('a', '回到首頁');
    home.className = 'btn ghost';
    home.href = './index.html';
    actions.append(home);
    card.append(status, actions);
    mount.replaceChildren(card);
    showStatus('需要管理權限');
  }

  function handleError(error, fallback) {
    if (error?.code === 'ACCOUNT_CHANGED') {
      denyAccess({ showLogin: true });
      showStatus(ERROR_MESSAGES.get(error.code));
    } else if (error?.status === 401 || error?.code === 'UNAUTHENTICATED') {
      denyAccess({ showLogin: true });
    } else if (['NOT_ALLOWED', 'NOT_STAFF'].includes(error?.code)) {
      denyAccess({ showLogin: false });
    } else {
      showStatus(ERROR_MESSAGES.get(error?.code) ?? fallback);
    }
  }

  showStatus('正在載入名單…');
  try {
    if (account === undefined) account = await api.me();
  } catch (error) {
    handleError(error, '無法確認管理權限，請重新載入頁面。');
    return;
  }
  if (account?.role !== 'owner' && account?.role !== 'admin') {
    denyAccess();
    return;
  }

  const isOwner = account.role === 'owner';
  const panel = element('fieldset');
  panel.className = 'admin-panel';
  panel.append(element('legend', '成員管理'));

  function field(labelText, inputType, initialValue = '') {
    const label = element('label', labelText);
    const input = element('input');
    input.type = inputType;
    input.value = initialValue;
    label.append(input);
    return { label, input };
  }

  function button(label, onClick) {
    const control = element('button', label);
    control.className = 'btn ghost sm';
    control.type = onClick ? 'button' : 'submit';
    if (onClick) control.addEventListener('click', onClick);
    return control;
  }

  const addForm = element('form');
  addForm.className = 'admin-add-form';
  addForm.noValidate = true;
  const email = field('Email', 'email');
  const nickname = field('暱稱（選填）', 'text');
  addForm.append(email.label, nickname.label, button('新增'));
  addForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void mutate(async () => {
      await api.addMember({ email: email.input.value.trim().toLowerCase(), nickname: nickname.input.value });
      addForm.reset();
    });
  });

  const tableWrap = element('div');
  tableWrap.className = 'admin-table-wrap';
  const table = element('table');
  table.className = 'admin-table';
  table.append(element('caption', '成員名單'));
  const headings = table.createTHead().insertRow();
  for (const label of ['Email', '暱稱', '角色', '加入時間', '新增者', '最後登入時間', '登入狀態', '雲端紀錄更新時間', '操作']) {
    const heading = element('th', label);
    heading.scope = 'col';
    headings.append(heading);
  }
  const body = table.createTBody();
  tableWrap.append(table);
  panel.append(addForm, button('重新整理名單', () => void refresh()), tableWrap);

  function appendTime(cell, timestamp, empty = '—') {
    const date = new Date(timestamp);
    if (!Number.isFinite(timestamp) || !Number.isFinite(date.getTime())) {
      cell.textContent = empty;
      return;
    }
    const time = element('time', DATE_FORMAT.format(date));
    time.dateTime = date.toISOString();
    cell.append(time);
  }

  function appendNicknameEditor(cell, member) {
    const form = element('form');
    form.className = 'admin-nickname-form';
    const nickname = field('暱稱', 'text', member.nickname ?? '');
    const edit = button('編輯暱稱', () => {
      edit.hidden = true;
      form.hidden = false;
      nickname.input.focus();
    });
    const cancel = button('取消', () => {
      nickname.input.value = member.nickname ?? '';
      form.hidden = true;
      edit.hidden = false;
      edit.focus();
    });
    form.hidden = true;
    form.append(nickname.label, button('儲存'), cancel);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void mutate(() => api.updateMember(member.email, { nickname: nickname.input.value }));
    });
    cell.append(edit, form);
  }

  /**
   * 填入 email，只允許在 @ 前換行，避免長 email 撐寬表格或從字中間斷開。
   */
  function appendEmail(cell, email) {
    if (typeof email !== 'string' || !email) {
      cell.textContent = '—';
      return;
    }
    const at = email.indexOf('@');
    if (at <= 0) {
      cell.textContent = email;
      return;
    }
    cell.append(email.slice(0, at), doc.createElement('wbr'), email.slice(at));
  }

  function renderMember(member) {
    const row = doc.createElement('tr');
    appendEmail(row.insertCell(), member.email);
    row.insertCell().textContent = member.nickname ?? '—';
    const role = row.insertCell();
    role.textContent = ROLE_LABELS.get(member.role) ?? '—';
    if (!member.inAllowlist) role.append(' ', element('span', '不在名單'));
    appendTime(row.insertCell(), member.createdAt);
    appendEmail(row.insertCell(), member.addedBy);
    appendTime(row.insertCell(), member.lastLoginAt, '尚未登入');
    row.insertCell().textContent = member.activeSessions > 0 ? '登入中' : '未登入';
    appendTime(row.insertCell(), member.snapshotUpdatedAt);
    const actions = row.insertCell();
    if (!member.inAllowlist) {
      actions.append(button('加入名單', () => {
        void mutate(() => api.addMember({ email: member.email, nickname: member.nickname ?? '' }));
      }));
      return row;
    }
    if (isOwner || member.role === 'member' || (member.role === 'admin' && member.email === account.email)) {
      appendNicknameEditor(actions, member);
    }
    if (isOwner && ['member', 'admin'].includes(member.role)) {
      const isMember = member.role === 'member';
      actions.append(
        button(isMember ? '升為管理員' : '降為成員', () => {
          void mutate(() => api.updateMember(member.email, { role: isMember ? 'admin' : 'member' }));
        }),
        button('移除', () => {
          if (confirmRemoval(member.email)) void mutate(() => api.removeMember(member.email));
        }),
      );
    }
    return row;
  }

  async function loadMembers() {
    const { members } = await api.listMembers();
    // Worker 已依擁有者、最後登入時間與 email 排序。
    body.replaceChildren(...members.map(renderMember));
  }

  async function refresh() {
    if (panel.disabled) return;
    panel.disabled = true;
    showStatus('正在載入名單…');
    try {
      await loadMembers();
      showStatus('');
    } catch (error) {
      body.replaceChildren();
      handleError(error, '無法載入名單，請重新整理後再試。');
    } finally {
      panel.disabled = false;
    }
  }

  async function mutate(operation) {
    if (panel.disabled) return;
    panel.disabled = true;
    showStatus('正在儲存…');
    try {
      await operation();
    } catch (error) {
      handleError(error, '未能確認操作結果，請先重新整理名單。');
      panel.disabled = false;
      return;
    }

    try {
      await loadMembers();
      showStatus('已更新名單。');
    } catch (error) {
      body.replaceChildren();
      handleError(error, '操作已儲存，名單未能更新。請重新整理名單。');
    } finally {
      panel.disabled = false;
    }
  }

  const hasReports = typeof api.listReports === 'function';
  if (!hasReports) {
    mount.append(panel);
    await refresh();
    return;
  }

  let activeTab = 'members';
  let reportFilter = 'all';
  let reportBusy = false;

  const tabsBar = element('div');
  tabsBar.className = 'admin-tabs';
  tabsBar.setAttribute('role', 'tablist');

  const membersTab = element('button', '成員管理');
  membersTab.type = 'button';
  membersTab.className = 'chip';
  membersTab.setAttribute('role', 'tab');
  membersTab.setAttribute('aria-selected', 'true');

  const reportsTab = element('button', '問題回報');
  reportsTab.type = 'button';
  reportsTab.className = 'chip';
  reportsTab.setAttribute('role', 'tab');
  reportsTab.setAttribute('aria-selected', 'false');

  tabsBar.append(membersTab, reportsTab);

  const reportsPanel = element('fieldset');
  reportsPanel.className = 'admin-panel';
  reportsPanel.append(element('legend', '問題回報收件箱'));

  const filterBar = element('div');
  filterBar.className = 'admin-report-toolbar';
  const filterChips = element('div');
  filterChips.className = 'chips';
  const filterButtons = new Map();
  for (const [key, label] of [['all', '全部'], ['open', '待處理'], ['read', '已讀'], ['resolved', '已解決']]) {
    const chip = element('button', label);
    chip.type = 'button';
    chip.className = 'chip';
    chip.setAttribute('aria-pressed', key === reportFilter ? 'true' : 'false');
    chip.addEventListener('click', () => {
      reportFilter = key;
      for (const [k, btn] of filterButtons) btn.setAttribute('aria-pressed', k === reportFilter ? 'true' : 'false');
      void refreshReports();
    });
    filterButtons.set(key, chip);
    filterChips.append(chip);
  }
  const reloadReportsBtn = button('重新整理回報', () => void refreshReports());
  filterBar.append(filterChips, reloadReportsBtn);

  const notifyBar = element('div');
  notifyBar.className = 'admin-notify-bar';
  notifyBar.hidden = true;
  const notifyText = element('span');
  notifyText.className = 'admin-notify-text';
  const testEmailBtn = button('寄送測試信', async () => {
    if (reportBusy || typeof api.sendTestEmail !== 'function') return;
    reportBusy = true;
    testEmailBtn.disabled = true;
    showStatus('正在透過 Resend 寄送測試信…');
    try {
      const res = await api.sendTestEmail();
      showStatus(`已寄出測試通知信（收件人 ${res?.recipientCount ?? 1} 位），請至信箱確認。`);
    } catch (error) {
      handleError(error, '無法寄送測試信，請稍後再試。');
    } finally {
      reportBusy = false;
      testEmailBtn.disabled = false;
    }
  });
  testEmailBtn.hidden = true;
  notifyBar.append(notifyText, testEmailBtn);

  async function refreshEmailStatus() {
    if (typeof api.emailStatus !== 'function') return;
    try {
      const info = await api.emailStatus();
      if (!info || typeof info.configured !== 'boolean') return;
      notifyBar.hidden = false;
      if (info.configured) {
        notifyText.textContent = info.recipientCount > 0
          ? `Resend 郵件通知：已啟用（新回報自動寄給 ${info.recipientCount} 位收件人）`
          : 'Resend 郵件通知：已設定金鑰，但找不到收件人';
        testEmailBtn.hidden = !isOwner || info.recipientCount <= 0;
      } else {
        notifyText.textContent = 'Resend 郵件通知：尚未設定 RESEND_API_KEY（目前僅保留於此收件箱）';
        testEmailBtn.hidden = true;
      }
    } catch {
      notifyBar.hidden = true;
    }
  }

  const reportList = element('div');
  reportList.className = 'admin-report-list';
  reportsPanel.append(notifyBar, filterBar, reportList);

  function updateReportCounts(counts = {}) {
    const labelMap = {
      all: `全部（${counts.total ?? 0}）`,
      open: `待處理（${counts.open ?? 0}）`,
      read: `已讀（${counts.read ?? 0}）`,
      resolved: `已解決（${counts.resolved ?? 0}）`,
    };
    for (const [key, btn] of filterButtons) btn.textContent = labelMap[key];
    reportsTab.textContent = counts.open ? `問題回報（${counts.open}）` : '問題回報';
  }

  function renderDecodedCode(code) {
    const details = element('details');
    details.className = 'admin-report-code';
    details.append(element('summary', '附帶題目回報代碼'));
    try {
      const parsed = decodeIssueCode(code);
      const q = parsed.question || {};
      const lines = [
        `語言／題源：${parsed.lang ?? '—'} / ${parsed.source ?? '—'}`,
        `題目 ID：${q.sourceId ?? '—'}${q.passageId ? `（短文 ${q.passageId}）` : ''}`,
        q.prompt ? `題面：${q.prompt}` : '',
        q.correct ? `正解：${Array.isArray(q.correct) ? q.correct.join(' / ') : q.correct}` : '',
        q.chosen ? `作答：${Array.isArray(q.chosen) ? q.chosen.join(' / ') : q.chosen}` : '',
        parsed.description ? `代碼附註：${parsed.description}` : '',
      ].filter(Boolean);
      const pre = element('pre', lines.join('\n'));
      pre.className = 'admin-report-pre';
      details.append(pre);
    } catch {
      const raw = element('p', code);
      raw.className = 'admin-report-raw';
      details.append(raw);
    }
    return details;
  }

  function renderReportItem(report) {
    const card = element('article');
    card.className = 'report-item admin-report-card';

    const top = element('div');
    top.className = 'report-item-top';
    const badge = element('span', REPORT_STATUS_LABELS.get(report.status) ?? report.status);
    badge.className = `report-status is-${report.status}`;
    const cat = element('span', REPORT_CATEGORY_LABELS.get(report.category) ?? report.category);
    cat.className = 'report-cat';
    const who = element('span', report.userNickname ? `${report.userNickname}（${report.userEmail}）` : report.userEmail);
    who.className = 'report-who';
    const timeWrap = element('span');
    timeWrap.className = 'report-time';
    appendTime(timeWrap, report.createdAt);
    top.append(badge, cat, who, timeWrap);

    const title = element('h3', report.summary);
    title.className = 'report-item-title';
    const detail = element('p', report.detail);
    detail.className = 'report-item-detail';

    card.append(top, title, detail);
    if (report.pagePath) {
      const meta = element('p', `發生頁面：${report.pagePath}`);
      meta.className = 'report-item-meta';
      card.append(meta);
    }
    if (report.issueCode) {
      card.append(renderDecodedCode(report.issueCode));
    }

    const actions = element('div');
    actions.className = 'admin-report-actions';
    if (report.status === 'open') {
      actions.append(
        button('標為已讀', () => void mutateReport(report.id, 'read')),
        button('標為已解決', () => void mutateReport(report.id, 'resolved')),
      );
    } else if (report.status === 'read') {
      actions.append(
        button('標為已解決', () => void mutateReport(report.id, 'resolved')),
        button('改回待處理', () => void mutateReport(report.id, 'open')),
      );
    } else {
      actions.append(button('重新開啟', () => void mutateReport(report.id, 'open')));
      if (report.resolvedBy) {
        const by = element('span', `處理者：${report.resolvedBy}`);
        by.className = 'report-item-meta';
        actions.append(by);
      }
    }
    card.append(actions);
    return card;
  }

  async function refreshReports() {
    if (reportBusy) return;
    reportBusy = true;
    reportsPanel.disabled = true;
    showStatus('正在載入問題回報…');
    try {
      const { reports, counts } = await api.listReports(reportFilter);
      updateReportCounts(counts);
      if (!reports.length) {
        const empty = element('p', '目前沒有符合條件的問題回報。');
        empty.className = 'setting-note';
        reportList.replaceChildren(empty);
      } else {
        reportList.replaceChildren(...reports.map(renderReportItem));
      }
      showStatus('');
    } catch (error) {
      reportList.replaceChildren();
      handleError(error, '無法載入問題回報，請重新整理後再試。');
    } finally {
      reportBusy = false;
      reportsPanel.disabled = false;
    }
  }

  async function mutateReport(id, nextStatus) {
    if (reportBusy) return;
    reportBusy = true;
    reportsPanel.disabled = true;
    showStatus('正在更新狀態…');
    try {
      await api.updateReport(id, { status: nextStatus });
    } catch (error) {
      handleError(error, '無法更新回報狀態，請重新整理後再試。');
      reportBusy = false;
      reportsPanel.disabled = false;
      return;
    }
    reportBusy = false;
    reportsPanel.disabled = false;
    await refreshReports();
    if (!status.textContent) showStatus('已更新回報狀態。');
  }

  const slot = element('div');
  function showTab(tab) {
    activeTab = tab;
    membersTab.setAttribute('aria-selected', String(tab === 'members'));
    reportsTab.setAttribute('aria-selected', String(tab === 'reports'));
    membersTab.setAttribute('aria-pressed', String(tab === 'members'));
    reportsTab.setAttribute('aria-pressed', String(tab === 'reports'));
    if (tab === 'members') {
      slot.replaceChildren(panel);
      void refresh();
    } else {
      slot.replaceChildren(reportsPanel);
      void refreshEmailStatus();
      void refreshReports();
    }
  }

  membersTab.addEventListener('click', () => { if (activeTab !== 'members') showTab('members'); });
  reportsTab.addEventListener('click', () => { if (activeTab !== 'reports') showTab('reports'); });

  mount.append(tabsBar, slot);
  membersTab.setAttribute('aria-pressed', 'true');
  reportsTab.setAttribute('aria-pressed', 'false');
  slot.replaceChildren(panel);
  await refresh();
}
