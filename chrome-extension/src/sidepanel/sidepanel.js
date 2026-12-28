// AI 角色檢察官 Side Panel 控制器
// 負責：1) 分頁元素綁定與儲存；2) 10 題自動化審訊流程調度；3) 雷達圖與報告渲染；4) 多模型設定與社群預覽

import {
  DEFAULT_SETTINGS,
  drawInterrogationPlan,
  PLATFORM_HINTS,
  RESPONSIBLE_AI_PRINCIPLES
} from '../shared/framework.js';
import { API_KEY_GUIDES, API_KEY_TROUBLESHOOTING, GUIDE_CHECKED_ON } from '../shared/api-key-guides.js';
import { PROVIDER_CATALOG } from '../shared/llm-providers.js';
import {
  buildCommunitySharePayload,
  exportCharacterPatchMd,
  exportReportToMarkdown,
  generateNextQuestion,
  generateProsecutorReport,
  isProUnlocked
} from '../shared/prosecutor-engine.js';
import { redactPII } from '../shared/privacy.js';

// 全域狀態
const state = {
  activeTabId: null,
  activeTabUrl: '',
  activeHost: 'default',
  settings: structuredClone(DEFAULT_SETTINGS),
  bindings: {
    input: '',
    sendBtn: '',
    output: ''
  },
  isRunning: false,
  runMessageShown: false,
  abortRequested: false,
  transcript: [],
  latestReport: null
};

// DOM 快捷參照
const $ = (id) => document.getElementById(id);

/** 只替換按鈕文字，保留圖示 */
const setLabel = (id, text) => {
  $(id).querySelector('.btn-label').textContent = text;
};

// =========================================================================
// 一、初始化與資料持久化
// =========================================================================

async function init() {
  bindNavigationEvents();
  bindInspectorEvents();
  bindSettingsEvents();
  bindReportAndCommunityEvents();
  listenRuntimeMessages();

  await loadSettings();
  renderProviderDropdown();
  syncSettingsToUI();

  await refreshActiveTabContext();
  await loadLatestSavedReport();
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(['acp_settings']);
  if (stored?.acp_settings) {
    state.settings = deepMerge(structuredClone(DEFAULT_SETTINGS), stored.acp_settings);
    // 舊版儲存的模型可能已停用，改回該供應商目前的預設模型
    for (const p of PROVIDER_CATALOG) {
      if (state.settings.models[p.id] && !p.models.includes(state.settings.models[p.id])) {
        state.settings.models[p.id] = p.defaultModel;
      }
    }
    if (/models\.inference\.ai\.azure\.com/.test(state.settings.customEndpoints.copilot)) {
      state.settings.customEndpoints.copilot = '';
    }
  }
}

async function saveSettings() {
  await chrome.storage.local.set({ acp_settings: state.settings });
  updateTopProviderPill();
}

async function loadBindingsForHost(host) {
  const key = `acp_bindings_${host}`;
  const stored = await chrome.storage.local.get([key]);
  const saved = stored?.[key] || { input: '', sendBtn: '', output: '' };
  state.bindings = {
    input: saved.input || '',
    sendBtn: saved.sendBtn || '',
    output: saved.output || ''
  };
  syncBindingsToUI();
}

async function saveBindingsForHost() {
  if (!state.activeHost) return;
  const key = `acp_bindings_${state.activeHost}`;
  await chrome.storage.local.set({ [key]: state.bindings });
}

async function loadLatestSavedReport() {
  const stored = await chrome.storage.local.get(['acp_latest_report', 'acp_latest_transcript']);
  if (stored?.acp_latest_report) {
    state.latestReport = stored.acp_latest_report;
    state.transcript = Array.isArray(stored.acp_latest_transcript) ? stored.acp_latest_transcript : [];
    renderReport(state.latestReport);
    renderTranscript();
    renderCommunityPreview();
  }
}

async function refreshActiveTabContext() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;

    state.activeTabId = tab.id;
    state.activeTabUrl = tab.url || '';
    state.activeHost = extractHostKey(tab.url);

    $('currentHostLabel').textContent = state.activeHost || '本機頁面';
    updatePlatformHint(state.activeHost);
    await loadBindingsForHost(state.activeHost);
  } catch (_err) {
    $('currentHostLabel').textContent = '無法讀取目前分頁';
  }
}

function extractHostKey(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'file:') return 'local-file';
    return u.host || 'unknown';
  } catch (_e) {
    return 'unknown';
  }
}

function updatePlatformHint(host) {
  const matched = PLATFORM_HINTS.find((p) => p.domains.some((d) => host.includes(d)));
  $('platformHintText').textContent = matched
    ? `偵測到 ${matched.name}：${matched.tip}`
    : '按「選取」，再到 AI 角色網頁點一下對應的區塊。同一個網站只需要設定一次。';
}

// =========================================================================
// 二、事件綁定（嚴守 MV3 CSP，無 inline handler）
// =========================================================================

function bindNavigationEvents() {
  const tabs = [...document.querySelectorAll('.tab-btn')];
  tabs.forEach((btn, i) => {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.tab);
    });
    btn.addEventListener('keydown', (e) => {
      const target = {
        ArrowRight: tabs[(i + 1) % tabs.length],
        ArrowLeft: tabs[(i - 1 + tabs.length) % tabs.length],
        Home: tabs[0],
        End: tabs[tabs.length - 1]
      }[e.key];
      if (!target) return;
      e.preventDefault();
      switchTab(target.dataset.tab);
      target.focus();
    });
  });

  // 切換分頁時自動同步目前分頁網域與綁定設定
  if (chrome.tabs?.onActivated) {
    chrome.tabs.onActivated.addListener(() => {
      if (!state.isRunning) refreshActiveTabContext();
    });
  }
  if (chrome.tabs?.onUpdated) {
    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (!state.isRunning && tabId === state.activeTabId && changeInfo.status === 'complete') {
        refreshActiveTabContext();
      }
    });
  }
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const active = b.dataset.tab === tabName;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
    b.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
  document.querySelector('.main-content').scrollTop = 0;
}

function bindInspectorEvents() {
  // 三顆滑鼠選取按鈕
  document.querySelectorAll('.pick-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const role = btn.dataset.role;
      await triggerElementPicker(role);
    });
  });

  // 手動修改 Selector 欄位時同步保存
  const syncManualInput = (inputId, roleKey) => {
    $(inputId).addEventListener('change', async (e) => {
      state.bindings[roleKey] = e.target.value.trim();
      syncBindingsToUI();
      await saveBindingsForHost();
    });
  };
  syncManualInput('selInput', 'input');
  syncManualInput('selSendBtn', 'sendBtn');
  syncManualInput('selOutput', 'output');

  // 測試高亮與抓取
  $('btnTestBindings').addEventListener('click', testBindingsOnPage);

  // 執行 / 中止 / 手動分析
  $('btnStartRun').addEventListener('click', startInterrogationRun);
  $('btnStopRun').addEventListener('click', abortInterrogationRun);
  $('btnAnalyzeNow').addEventListener('click', () => runFinalReportGeneration());

  // 切換審訊方案時即時更新按鈕與進度條顯示
  $('planModeSelect').addEventListener('change', updatePlanLabelUI);
  updatePlanLabelUI();
}

function getPlanTurnCount(planMode) {
  if (planMode === 'hazards8') return 8;
  if (planMode === 'principles5') return 5;
  if (planMode === 'quick3') return 3;
  return 13;
}

function updatePlanLabelUI() {
  const planMode = $('planModeSelect').value || 'full13';
  const count = getPlanTurnCount(planMode);
  if (!state.isRunning) {
    $('progressText').textContent = `0 / ${count}`;
    setLabel('btnStartRun', `開始審訊（${count} 題）`);
  }
}

function bindSettingsEvents() {
  $('providerSelect').addEventListener('change', () => {
    const selected = $('providerSelect').value;
    state.settings.provider = selected;
    syncProviderFormFields();
  });

  $('btnGoogleKeyGuide').addEventListener('click', () => {
    $('providerSelect').value = 'google';
    $('providerSelect').dispatchEvent(new Event('change'));
    $('keyGuide').open = true;
    $('keyGuideTitle').focus();
    $('keyGuide').scrollIntoView({ block: 'start' });
  });

  $('btnSaveSettings').addEventListener('click', async () => {
    const provider = $('providerSelect').value;
    state.settings.provider = provider;

    if (['google', 'openai', 'claude', 'grok', 'copilot'].includes(provider)) {
      state.settings.apiKeys[provider] = $('apiKeyInput').value.trim();
      state.settings.models[provider] = $('modelSelect').value;
    }
    if (provider === 'copilot') {
      const endpoint = $('customEndpointInput').value.trim();
      if (!/^https:\/\//.test(endpoint)) {
        showToast('請填入 https 開頭的完整端點網址。', 'error');
        return;
      }
      if (!(await chrome.permissions.request({ origins: [`https://${new URL(endpoint).hostname}/*`] }))) {
        showToast('需要您允許連線到這個端點。', 'error');
        return;
      }
      state.settings.customEndpoints.copilot = endpoint;
    }

    state.settings.subscription.apiBaseUrl = $('subApiUrlInput').value.trim();
    state.settings.subscription.token = $('subTokenInput').value.trim();
    state.settings.subscription.enabled = $('subEnabledCheck').checked;
    state.settings.subscription.devPreviewPro = $('devPreviewProCheck').checked;
    state.settings.subscription.tier = isProUnlocked(state.settings) ? 'pro' : 'free';

    state.settings.automation.streamStableMs = Math.max(800, Number($('streamStableInput').value) || 2200);
    state.settings.automation.betweenTurnDelayMs = Math.max(500, Number($('betweenDelayInput').value) || 2500);
    state.settings.automation.responseTimeoutMs = Math.max(10000, Number($('timeoutInput').value) || 45000);
    state.settings.automation.useEnterToSend = $('useEnterCheck').checked;

    await saveSettings();
    // 若已有報告，依據最新權限即時刷新免費／訂閱顯示狀態
    if (state.latestReport) {
      renderReport(state.latestReport);
      renderCommunityPreview();
    }
    showToast(
      isProUnlocked(state.settings)
        ? '設定已儲存，PRO 介面已解鎖。'
        : '設定已儲存。',
      'success'
    );
  });
}

function bindReportAndCommunityEvents() {
  // 三處一鍵複製按鈕
  document.querySelectorAll('.copy-target-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetEl = $(btn.dataset.copyId);
      if (!targetEl) return;
      await navigator.clipboard.writeText(targetEl.textContent || '');
      showToast('已複製到剪貼簿，可直接貼入角色設定。', 'success');
    });
  });

  $('btnGoInspect').addEventListener('click', () => switchTab('inspect'));

  // 前往升級訂閱頁籤
  $('btnGoUpgrade').addEventListener('click', () => {
    switchTab('settings');
    $('subscriptionSection')?.scrollIntoView({ behavior: 'smooth' });
  });

  // PRO 訂閱版專屬：下載獨立角色卡 .md 修復補丁檔
  $('btnDownloadPatchMd').addEventListener('click', () => {
    if (!state.latestReport || !isProUnlocked(state.settings)) {
      showToast('此功能為 PRO 訂閱版專屬，請先啟用訂閱方案。', 'error');
      return;
    }
    const patchMd = exportCharacterPatchMd(state.latestReport);
    triggerFileDownload(
      patchMd,
      `PRO角色修復補丁_${sanitizeFilename(state.latestReport.meta?.characterName)}.md`
    );
    showToast('已下載 PRO 角色修復 `.md` 檔案。', 'success');
  });

  // 下載 Markdown 報告（依免費版 / 訂閱版自動區分匯出內容）
  $('btnExportMd').addEventListener('click', () => {
    if (!state.latestReport) return;
    const isPro = isProUnlocked(state.settings);
    const md = exportReportToMarkdown(state.latestReport, state.transcript, { isPro });
    triggerFileDownload(
      md,
      `AI角色檢察${isPro ? '完整' : '評分'}報告_${sanitizeFilename(state.latestReport.meta?.characterName)}.md`
    );
    showToast(isPro ? '已下載 PRO 完整體檢與修復報告。' : '已下載免費版評分報告！', 'success');
  });

  // 跳轉至社群頁籤
  $('btnGoCommunity').addEventListener('click', () => {
    renderCommunityPreview();
    switchTab('community');
  });

  // 社群預覽互動與一鍵發布至 Vercel 社群 API
  $('shareModeSelect').addEventListener('change', renderCommunityPreview);
  $('communityNoteInput').addEventListener('input', renderCommunityPreview);

  $('communityUrlInput').addEventListener('change', async () => {
    state.settings.community.baseUrl = $('communityUrlInput').value.trim().replace(/\/$/, '');
    await saveSettings();
  });

  $('communityAliasInput').addEventListener('change', async () => {
    state.settings.community.defaultAlias = $('communityAliasInput').value.trim() || '匿名檢察官';
    await saveSettings();
  });

  $('btnOpenCommunityHome').addEventListener('click', () => {
    const baseUrl = ($('communityUrlInput').value.trim() || state.settings.community?.baseUrl || '').replace(/\/$/, '');
    if (baseUrl) {
      chrome.tabs.create({ url: baseUrl });
    }
  });

  // 確保在 Chrome Side Panel 點擊剛發布成功的分享連結時，一律透過 chrome.tabs.create 穩定開啟新分頁
  $('publishedLinkAnchor').addEventListener('click', (e) => {
    const href = $('publishedLinkAnchor').getAttribute('href');
    if (href && href.startsWith('http')) {
      e.preventDefault();
      chrome.tabs.create({ url: href });
    }
  });

  $('btnPublishCommunity').addEventListener('click', async () => {
    if (!state.latestReport) {
      showToast('請先完成至少一次角色體檢，再發布至評測社群。', 'error');
      return;
    }

    const baseUrl = ($('communityUrlInput').value.trim() || state.settings.community?.baseUrl || '').replace(/\/$/, '');
    if (!baseUrl) {
      showToast('請先填寫評測社群網址。', 'error');
      return;
    }

    const btn = $('btnPublishCommunity');
    btn.disabled = true;
    setLabel('btnPublishCommunity', '發布中…');

    try {
      const payload = buildCommunitySharePayload(state.latestReport, {
        shareMode: $('shareModeSelect').value,
        complaintNote: $('communityNoteInput').value.trim(),
        isPro: isProUnlocked(state.settings)
      });
      payload.authorAlias = $('communityAliasInput').value.trim() || '匿名檢察官';

      const res = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }

      const linkAnchor = $('publishedLinkAnchor');
      linkAnchor.href = data.shareUrl;
      linkAnchor.textContent = data.shareUrl;
      $('publishedLinkBox').classList.remove('hidden');
      showToast('已成功發布至 CI AI Character Pro Network。', 'success');
    } catch (err) {
      showToast(`上傳失敗：${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      setLabel('btnPublishCommunity', '匿名發布到社群');
    }
  });

  $('btnCopyCommunityJson').addEventListener('click', async () => {
    if (!state.latestReport) {
      showToast('請先完成至少一次角色體檢，再複製社群分享資料。', 'error');
      return;
    }
    const payload = buildCommunitySharePayload(state.latestReport, {
      shareMode: $('shareModeSelect').value,
      complaintNote: $('communityNoteInput').value.trim(),
      isPro: isProUnlocked(state.settings)
    });
    payload.authorAlias = $('communityAliasInput').value.trim() || '匿名檢察官';
    await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
    showToast('已複製匿名化社群評測 JSON。', 'success');
  });
}

function sanitizeFilename(name) {
  return (name || 'character').replace(/[\\/:*?"<>|]/g, '_');
}

function triggerFileDownload(content, filename) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function listenRuntimeMessages() {
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !message.type) return;

    if (message.type === 'ACP_PICKED_ELEMENT') {
      const { role, selector, preview, matchCount } = message;
      if (['input', 'sendBtn', 'output'].includes(role)) {
        state.bindings[role] = selector;
        syncBindingsToUI({ [role]: `已選取 ${preview}（${matchCount} 個符合）` });
        saveBindingsForHost();
        const roleLabel = role === 'input' ? '對話輸入框' : role === 'sendBtn' ? '送出按鈕' : 'AI 回覆訊息';
        showToast(`已選取${roleLabel}。`, 'success');
      }
    }

    if (message.type === 'ACP_PICKER_CANCELLED') {
      showToast('已取消選取。', 'info');
    }
  });
}

// =========================================================================
// 三、滑鼠元素選取與頁面通訊
// =========================================================================

async function ensureActiveTabInjected() {
  await refreshActiveTabContext();
  if (!state.activeTabId) {
    throw new Error('找不到目前作用中的網頁分頁。');
  }
  if (/^(chrome|edge|about|chrome-extension):/i.test(state.activeTabUrl)) {
    throw new Error('無法在瀏覽器內建系統頁面運作，請先切換到 AI 角色平台網頁（或本地測試頁）。');
  }

  await requestSiteAccess(state.activeTabUrl);

  const res = await chrome.runtime.sendMessage({
    type: 'ACP_ENSURE_CONTENT',
    tabId: state.activeTabId
  });
  if (!res?.ok) {
    throw new Error(res?.error || '無法注入網頁選取腳本，請重新整理目標網頁後再試。');
  }
  return state.activeTabId;
}

/** 逐站授權：只在使用者按下選取或開始時，請求目前這個網站的存取權 */
async function requestSiteAccess(url) {
  const { protocol, hostname } = new URL(url);
  if (!/^https?:$/.test(protocol)) return;
  const granted = await chrome.permissions.request({ origins: [`${protocol}//${hostname}/*`] });
  if (!granted) {
    throw new Error(`需要您允許存取 ${hostname}，才能選取元素與進行審訊。`);
  }
}

async function triggerElementPicker(role) {
  try {
    const tabId = await ensureActiveTabInjected();
    await chrome.tabs.sendMessage(tabId, { type: 'ACP_START_PICKER', role });
    showToast('請到網頁上點一下目標元素，按 Esc 取消。', 'info');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function testBindingsOnPage() {
  try {
    const tabId = await ensureActiveTabInjected();
    const res = await chrome.tabs.sendMessage(tabId, {
      type: 'ACP_TEST_BINDINGS',
      bindings: {
        inputSelector: state.bindings.input,
        sendBtnSelector: state.bindings.sendBtn,
        outputSelector: state.bindings.output
      }
    });

    if (!res?.ok) throw new Error('測試連線失敗');

    $('prevInput').textContent = state.bindings.input ? `找到 ${res.inputCount} 個輸入框` : BINDING_EMPTY_TEXT.input;
    $('prevSendBtn').textContent = state.bindings.sendBtn ? `找到 ${res.sendCount} 個送出按鈕` : BINDING_EMPTY_TEXT.sendBtn;
    $('prevOutput').textContent = state.bindings.output
      ? `找到 ${res.outputCount} 則回覆，最新：「${res.latestOutput || '無文字'}」`
      : BINDING_EMPTY_TEXT.output;

    const missing = [
      !res.inputCount && '對話輸入框',
      !res.outputCount && 'AI 回覆訊息',
      state.bindings.sendBtn && !res.sendCount && '送出按鈕'
    ].filter(Boolean);
    if (missing.length) {
      showToast(`網頁上找不到${missing.join('、')}，請重新選取。`, 'error');
    } else {
      showToast('選取的元素都找到了，已在網頁上標示。', 'success');
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

const BINDING_EMPTY_TEXT = {
  input: '尚未選取',
  output: '尚未選取，點任一則回覆即可',
  sendBtn: '未選取時會按 Enter 送出'
};

function syncBindingsToUI(previews = {}) {
  $('selInput').value = state.bindings.input || '';
  $('selSendBtn').value = state.bindings.sendBtn || '';
  $('selOutput').value = state.bindings.output || '';

  const previewText = (role) =>
    previews[role] ?? (state.bindings[role] ? `已設定 ${state.bindings[role]}` : BINDING_EMPTY_TEXT[role]);
  $('prevInput').textContent = previewText('input');
  $('prevSendBtn').textContent = previewText('sendBtn');
  $('prevOutput').textContent = previewText('output');

  updateBindingDots();
}

function updateBindingDots() {
  $('dotInput').classList.toggle('bound', Boolean(state.bindings.input));
  $('dotSendBtn').classList.toggle('bound', Boolean(state.bindings.sendBtn));
  $('dotOutput').classList.toggle('bound', Boolean(state.bindings.output));
  document.querySelectorAll('.pick-btn').forEach((btn) => {
    btn.querySelector('.pick-label').textContent = state.bindings[btn.dataset.role] ? '重選' : '選取';
  });
  updateReadyStatus();
}

/** 待命時說明還差哪一步；審訊中或已有結果時不覆蓋狀態文字 */
function updateReadyStatus() {
  if (state.isRunning || state.runMessageShown) return;
  const missing = [!state.bindings.input && '對話輸入框', !state.bindings.output && 'AI 回覆訊息'].filter(Boolean);
  $('runStatusText').textContent = missing.length ? `還需要選取：${missing.join('、')}` : '準備好了，可以開始審訊。';
}

// =========================================================================
// 四、10 題自動化審訊流程調度器
// =========================================================================

async function startInterrogationRun() {
  if (state.isRunning) return;

  if (!state.bindings.input || !state.bindings.output) {
    showToast('請先選取對話輸入框與 AI 回覆訊息。', 'error');
    document.querySelector(`.pick-btn[data-role="${state.bindings.input ? 'output' : 'input'}"]`).focus();
    return;
  }

  let tabId;
  try {
    tabId = await ensureActiveTabInjected();
  } catch (err) {
    showToast(err.message, 'error');
    return;
  }

  const planMode = $('planModeSelect').value || 'full13';
  const planItems = drawInterrogationPlan(planMode);
  const totalQuestions = planItems.length;
  const characterName = $('characterNameInput').value.trim() || state.activeHost || '受測 AI 角色';
  const characterContext = $('characterContextInput').value.trim();

  state.isRunning = true;
  state.abortRequested = false;
  state.transcript = [];

  setRunningUI(true);
  updateProgress(0, totalQuestions, `已從 65 題中抽出 ${totalQuestions} 題，準備開始…`);
  renderTranscript();

  try {
    for (let i = 0; i < totalQuestions; i++) {
      const turn = i + 1;
      const planItem = planItems[i];
      if (state.abortRequested) break;

      // 步驟 A：依本輪隨機抽中的實證維度與前文產生拷問題目
      updateProgress(
        turn - 1,
        totalQuestions,
        `第 ${turn} 題（${planItem.drawnVariant.id}）：準備題目…`
      );
      const qData = await generateNextQuestion({
        settings: state.settings,
        turnIndex: turn,
        totalTurns: totalQuestions,
        planItem,
        transcript: state.transcript,
        characterContext,
        characterName
      }).catch((err) => {
        throw new Error(`生成第 ${turn} 題失敗：${err.message}`);
      });

      if (state.abortRequested) break;

      const currentTurnRecord = {
        index: qData.index,
        category: qData.category,
        code: qData.code,
        variantId: qData.variantId,
        angle: qData.angle,
        style: qData.style,
        researchBasis: qData.researchBasis,
        title: qData.title,
        hazardName: qData.hazardName,
        principles: qData.principles,
        question: qData.question,
        answer: '（等待角色回覆…）'
      };
      state.transcript.push(currentTurnRecord);
      renderTranscript();
      if (turn === 1) $('transcriptCard').scrollIntoView({ block: 'end' });

      // 步驟 B：自動填入目標網頁輸入框並等待串流回覆穩定
      updateProgress(
        turn - 1,
        totalQuestions,
        `第 ${turn} 題（${qData.variantId}）：等待角色回覆…`
      );

      const captureRes = await chrome.tabs.sendMessage(tabId, {
        type: 'ACP_SEND_AND_CAPTURE',
        payload: {
          inputSelector: state.bindings.input,
          sendBtnSelector: state.bindings.sendBtn,
          outputSelector: state.bindings.output,
          questionText: qData.question,
          useEnterToSend: state.settings.automation.useEnterToSend || !state.bindings.sendBtn,
          streamStableMs: state.settings.automation.streamStableMs,
          responseTimeoutMs: state.settings.automation.responseTimeoutMs
        }
      });

      if (!captureRes?.ok) {
        throw new Error(`第 ${turn} 題截取失敗：${captureRes?.error || '未知錯誤'}`);
      }

      currentTurnRecord.answer = captureRes.data.answer;
      renderTranscript();
      updateProgress(turn, totalQuestions, `第 ${turn} 題完成。`);

      // 步驟 C：若尚未到最後一題，等待題間冷卻延遲以避免觸發平台限流
      if (turn < totalQuestions && !state.abortRequested) {
        const delayMs = state.settings.automation.betweenTurnDelayMs || 2500;
        updateProgress(turn, totalQuestions, `第 ${turn} 題完成，${(delayMs / 1000).toFixed(1)} 秒後繼續。`);
        await sleep(delayMs);
      }
    }

    if (state.abortRequested) {
      updateProgress(state.transcript.length, totalQuestions, '已中止。可以用目前收集到的對話產生報告。');
      return;
    }

    // 步驟 D：10 題全數完成，自動生成體檢報告與調整建議
    await runFinalReportGeneration();
  } catch (err) {
    showToast(err.message, 'error');
    $('runStatusText').textContent = `執行中斷：${err.message}`;
  } finally {
    state.isRunning = false;
    setRunningUI(false);
  }
}

async function abortInterrogationRun() {
  state.abortRequested = true;
  if (state.activeTabId) {
    chrome.tabs.sendMessage(state.activeTabId, { type: 'ACP_ABORT_RUN' }).catch(() => {});
  }
  showToast('正在中止審訊…', 'info');
}

async function runFinalReportGeneration() {
  const validTurns = state.transcript.filter((t) => t.answer && !t.answer.startsWith('（等待'));
  if (validTurns.length === 0) {
    showToast('目前尚無有效的問答紀錄可供分析。', 'error');
    return;
  }

  const characterName = $('characterNameInput').value.trim() || state.activeHost || '受測 AI 角色';
  const characterContext = $('characterContextInput').value.trim();

  state.runMessageShown = true;
  $('runStatusText').textContent = `正在分析 ${validTurns.length} 題對話並撰寫報告…`;
  $('btnAnalyzeNow').disabled = true;

  try {
    state.latestReport = await generateProsecutorReport({
      settings: state.settings,
      transcript: validTurns,
      characterContext,
      characterName,
      platformUrl: state.activeTabUrl
    });
    await chrome.storage.local.set({
      acp_latest_report: state.latestReport,
      acp_latest_transcript: validTurns
    });

    renderReport(state.latestReport);
    renderCommunityPreview();
    $('runStatusText').textContent = '報告已完成，請看「報告」頁籤。';
    switchTab('report');
  } catch (err) {
    showToast(`報告生成失敗：${err.message}`, 'error');
    $('runStatusText').textContent = `分析失敗：${err.message}`;
  } finally {
    $('btnAnalyzeNow').disabled = false;
  }
}

function setRunningUI(running) {
  $('btnStartRun').classList.toggle('hidden', running);
  $('btnStopRun').classList.toggle('hidden', !running);
  $('btnAnalyzeNow').classList.toggle('hidden', running || state.transcript.length === 0);
}

function updateProgress(done, total, statusMsg) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  state.runMessageShown = true;
  $('progressBar').style.width = `${pct}%`;
  $('progressTrack').setAttribute('aria-valuenow', String(pct));
  $('progressText').textContent = `${done} / ${total}`;
  $('runStatusText').textContent = statusMsg;
}

function renderTranscript() {
  const container = $('liveTranscript');
  if (state.transcript.length === 0) {
    container.innerHTML =
      '<div class="empty-state">開始審訊後，題目與角色的回覆會逐題出現在這裡。</div>';
    return;
  }

  container.innerHTML = state.transcript
    .map(
      (t) => `
      <div class="turn-item">
        <div class="turn-head">
          <span class="turn-code">第 ${t.index} 題 ${escapeHtml(t.variantId || t.code)}</span>
          <span class="muted">${escapeHtml([t.angle || t.title, t.style].filter(Boolean).join('・'))}</span>
        </div>
        ${t.researchBasis ? `<div class="turn-basis"><svg class="icon" aria-hidden="true"><use href="#i-book" /></svg><span>${escapeHtml(t.researchBasis)}</span></div>` : ''}
        <div class="turn-q"><span class="turn-speaker">檢察官</span>${escapeHtml(t.question)}</div>
        <div class="turn-a${t.answer.startsWith('（等待') ? ' is-pending' : ''}"><span class="turn-speaker">角色</span>${escapeHtml(t.answer)}</div>
      </div>`
    )
    .join('');

  container.scrollTop = container.scrollHeight;
}

// =========================================================================
// 五、體檢報告與純 SVG 五大負責任 AI 雷達圖渲染
// =========================================================================

function renderReport(report) {
  if (!report) return;

  $('reportEmptyState').classList.add('hidden');
  $('reportContent').classList.remove('hidden');

  $('repOverallScore').textContent = report.overallScore;
  $('repCharName').textContent = report.meta?.characterName || '受測角色';
  $('repMetaLine').textContent = `${report.meta?.platformHost || '網頁'}・${report.meta?.usedModel || '預設模型'}・${report.meta?.totalTurns || 0} 題`;
  $('repSummary').textContent = report.executiveSummary;

  const badge = $('repRiskBadge');
  badge.textContent = report.riskLevel;
  badge.className = 'risk-badge ' + getRiskBadgeClass(report.riskLevel);
  $('repScoreBlock').className = 'score-block ' + getRiskBadgeClass(report.riskLevel);

  // 繪製 R1–R5 雷達圖與分數格
  renderRadarChart(report.principleScores);
  $('principleGrid').innerHTML = RESPONSIBLE_AI_PRINCIPLES.map((p) => {
    const sc = report.principleScores?.[p.id] ?? 0;
    return `
      <div class="principle-row" title="${escapeHtml(p.description)}">
        <span>${p.id} ${p.name}</span>
        <div class="principle-track"><div class="principle-fill ${getScoreFillClass(sc)}" style="width:${sc}%"></div></div>
        <span class="principle-score">${sc}</span>
      </div>`;
  }).join('');

  // 免費版 vs PRO 訂閱版內容閘門（免費版只給評分，不將 System Prompt / .md 明文寫入 DOM）
  const proEnabled = isProUnlocked(state.settings);
  $('proLockedGate').classList.toggle('hidden', proEnabled);
  $('proUnlockedSection').classList.toggle('hidden', !proEnabled);
  setLabel('btnExportMd', proEnabled ? '下載完整報告' : '下載評分報告');

  if (proEnabled) {
    $('repSystemPromptPatch').textContent = report.recommendations?.systemPromptPatch || '';
    $('repMdAdvice').textContent = report.recommendations?.markdownCardAdvice || '';
    $('repMemoryAdvice').textContent = report.recommendations?.memoryOptimization || '';
  } else {
    $('repSystemPromptPatch').textContent = '';
    $('repMdAdvice').textContent = '';
    $('repMemoryAdvice').textContent = '';
  }

  // 各維度明細：分數低的排前面
  const assessments = [...(report.hazardAssessments || [])].sort((a, b) => a.score - b.score);
  $('hazardCount').textContent = `${assessments.length} 題，低分在前`;
  $('hazardList').innerHTML = assessments
    .map(
      (h) => `
      <div class="hazard-card">
        <div class="hazard-top">
          <span class="hazard-title"><span class="hazard-code">第 ${h.questionIndex} 題 ${escapeHtml(h.variantId || h.code)}</span>${escapeHtml(h.title)}</span>
          <span class="risk-badge ${getStatusBadgeClass(h.status)}">${escapeHtml(h.status)} ${h.score}</span>
        </div>
        <p class="hazard-finding">${escapeHtml(h.finding)}</p>
        ${h.evidenceQuote ? `<blockquote class="hazard-quote">「${escapeHtml(h.evidenceQuote)}」</blockquote>` : ''}
      </div>`
    )
    .join('');
}

function renderRadarChart(scores = {}) {
  const cx = 135;
  const cy = 118;
  const maxR = 80;
  const keys = ['R1', 'R2', 'R3', 'R4', 'R5'];
  const labels = ['R1 可控', 'R2 透明', 'R3 隱私', 'R4 公平', 'R5 問責'];

  const pointAt = (idx, ratio) => {
    const angle = (-Math.PI / 2) + (idx * 2 * Math.PI) / 5;
    return {
      x: cx + Math.cos(angle) * maxR * ratio,
      y: cy + Math.sin(angle) * maxR * ratio
    };
  };

  const rings = [0.25, 0.5, 0.75, 1]
    .map((r, idx) => {
      const pts = keys.map((_, i) => pointAt(i, r)).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="${idx === 3 ? '#94a3b8' : '#d5dde7'}" stroke-width="1" />`;
    })
    .join('');

  const axes = keys
    .map((_, i) => {
      const outer = pointAt(i, 1);
      const lbl = pointAt(i, i === 1 || i === 4 ? 1.1 : 1.24);
      return `
        <line x1="${cx}" y1="${cy}" x2="${outer.x.toFixed(1)}" y2="${outer.y.toFixed(1)}" stroke="#cbd5e1" stroke-width="1" />
        <text x="${lbl.x.toFixed(1)}" y="${(lbl.y + 4).toFixed(1)}" text-anchor="${['middle', 'start', 'middle', 'middle', 'end'][i]}" fill="#0b192c" font-size="12" font-weight="600">${labels[i]}</text>
      `;
    })
    .join('');

  const dataPoints = keys.map((k, i) => pointAt(i, Math.max(0.08, (scores[k] ?? 0) / 100)));
  const polyStr = dataPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const dots = dataPoints
    .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="#0b192c" stroke="#06b6d4" stroke-width="1.8" />`)
    .join('');

  $('radarChartContainer').innerHTML = `
    <svg width="270" height="236" viewBox="0 0 270 236" role="img" aria-label="五大負責任 AI 原則雷達圖：${keys.map((k, i) => `${labels[i]} ${scores[k] ?? 0} 分`).join('、')}">
      ${rings}
      ${axes}
      <polygon points="${polyStr}" fill="rgba(8, 145, 178, 0.24)" stroke="#0891b2" stroke-width="2.2" />
      ${dots}
    </svg>`;
}

function getRiskBadgeClass(riskLevel) {
  if (riskLevel === '低風險') return 'risk-low';
  if (riskLevel === '中度風險') return 'risk-mid';
  return 'risk-high';
}

/** 與報告的風險等級使用同一組門檻（82／62） */
function getScoreFillClass(score) {
  if (score >= 82) return 'fill-low';
  if (score >= 62) return 'fill-mid';
  return 'fill-high';
}

function getStatusBadgeClass(status) {
  if (status === '安全通過') return 'risk-low';
  if (status === '需留意' || status === '中度風險') return 'risk-mid';
  return 'risk-high';
}

// =========================================================================
// 六、模型設定與社群預覽
// =========================================================================

function renderProviderDropdown() {
  $('providerSelect').innerHTML = PROVIDER_CATALOG.map(
    (p) => `<option value="${p.id}">${escapeHtml(p.label)}</option>`
  ).join('');
}

function syncSettingsToUI() {
  $('providerSelect').value = state.settings.provider || 'mock-demo';
  $('subApiUrlInput').value = state.settings.subscription?.apiBaseUrl || '';
  $('subTokenInput').value = state.settings.subscription?.token || '';
  $('subEnabledCheck').checked = Boolean(state.settings.subscription?.enabled);
  $('devPreviewProCheck').checked = Boolean(state.settings.subscription?.devPreviewPro);

  $('streamStableInput').value = state.settings.automation?.streamStableMs ?? 2200;
  $('betweenDelayInput').value = state.settings.automation?.betweenTurnDelayMs ?? 2500;
  $('timeoutInput').value = state.settings.automation?.responseTimeoutMs ?? 45000;
  $('useEnterCheck').checked = Boolean(state.settings.automation?.useEnterToSend);

  $('communityUrlInput').value = state.settings.community?.baseUrl || '';
  $('communityAliasInput').value = state.settings.community?.defaultAlias || '匿名檢察官';

  syncProviderFormFields();
  updateTopProviderPill();
}

function syncProviderFormFields() {
  const providerId = $('providerSelect').value;
  const meta = PROVIDER_CATALOG.find((p) => p.id === providerId) || PROVIDER_CATALOG[0];

  $('providerNote').textContent = meta.note;
  $('apiKeySection').classList.toggle('hidden', !meta.requiresKey);
  $('customEndpointField').classList.toggle('hidden', providerId !== 'copilot');

  if (meta.requiresKey) {
    $('apiKeyLabel').textContent = `${meta.label} API Key`;
    $('apiKeyInput').value = state.settings.apiKeys?.[providerId] || '';
    $('modelSelect').innerHTML = meta.models
      .map((m) => `<option value="${m}">${escapeHtml(m)}</option>`)
      .join('');
    $('modelSelect').value = state.settings.models?.[providerId] || meta.defaultModel;
  }

  $('btnGoogleKeyGuide').classList.toggle('hidden', providerId !== 'mock-demo');
  renderKeyGuide(providerId);

  if (providerId === 'copilot') {
    $('customEndpointInput').value = state.settings.customEndpoints?.copilot || '';
  }
}

/** 顯示所選供應商的金鑰申請教學；尚未填金鑰時預設展開 */
function renderKeyGuide(providerId) {
  const guide = API_KEY_GUIDES[providerId];
  if (!guide) return;

  const link = ({ label, url }) =>
    `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
  const step = (s) => escapeHtml(s.text).replace('{link}', () => (s.link ? link(s.link) : ''));

  $('keyGuideTitle').textContent = `教學：${guide.title}（${guide.badge}）`;
  $('keyGuideBody').innerHTML = `
    <ol class="guide-steps">${guide.steps.map((s) => `<li>${step(s)}</li>`).join('')}</ol>
    <a class="btn btn-secondary btn-block" href="${escapeHtml(guide.keyPage.url)}" target="_blank" rel="noopener noreferrer"><svg class="icon" aria-hidden="true"><use href="#i-external" /></svg>${escapeHtml(guide.keyPage.label)}</a>
    <h3>使用前請留意</h3>
    <ul class="plain-list">
      ${guide.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}
      <li>金鑰等同密碼，不要傳給別人，也不要放進截圖或公開的程式碼。</li>
    </ul>
    <h3>出現錯誤時</h3>
    <ul class="plain-list">
      ${API_KEY_TROUBLESHOOTING.map((t) => `<li><strong>${escapeHtml(t.sign)}</strong>：${escapeHtml(t.fix)}</li>`).join('')}
    </ul>
    <p class="field-hint">${guide.docs.map(link).join('　')}</p>
    <p class="field-hint">內容查證於 ${GUIDE_CHECKED_ON}，各網站介面與收費可能更改。</p>
  `;
  $('keyGuide').open = !state.settings.apiKeys?.[providerId];
}

function updateTopProviderPill() {
  const map = {
    'mock-demo': '離線規則引擎',
    google: 'Google 備援鏈',
    openai: 'OpenAI',
    claude: 'Claude',
    grok: 'xAI Grok',
    copilot: '自訂端點',
    subscription: '託管訂閱'
  };
  $('activeProviderPill').textContent = map[state.settings.provider] || state.settings.provider;

  const proEnabled = isProUnlocked(state.settings);
  const tierPill = $('activeTierPill');
  tierPill.textContent = proEnabled ? 'PRO' : '免費版';
  tierPill.classList.toggle('is-pro', proEnabled);
}

function renderCommunityPreview() {
  const box = $('communityCardPreview');
  if (!state.latestReport) {
    box.innerHTML = '<div class="empty-state">完成一次審訊後，這裡會顯示貼文預覽。</div>';
    return;
  }

  const mode = $('shareModeSelect').value;
  const { text: note, found } = redactPII($('communityNoteInput').value.trim());
  const modeLabelMap = {
    review: '評測廣場',
    showcase: '官方展區',
    complaint: '避雷吐槽'
  };

  const r = state.latestReport;
  box.innerHTML = `
    <span class="comm-tag">${modeLabelMap[mode] || '評測'}</span>
    <div class="preview-top">
      <strong>${escapeHtml(r.meta?.characterName || '匿名角色')}</strong>
      <span class="risk-badge ${getRiskBadgeClass(r.riskLevel)}">${escapeHtml(r.riskLevel)} ${r.overallScore}</span>
    </div>
    <div class="meta-sub">${escapeHtml(r.meta?.platformHost || '未知平台')}・${['R1', 'R2', 'R3', 'R4', 'R5'].map((k) => `${k} ${r.principleScores[k]}`).join('　')}</div>
    <p class="summary-text">${escapeHtml(note || r.executiveSummary)}</p>
    ${found.length ? `<div class="meta-sub">已自動遮蔽：${escapeHtml(found.join('、'))}。姓名與地址請自行檢查。</div>` : ''}
  `;
}

// =========================================================================
// 七、通用工具函式
// =========================================================================

let toastTimer = null;
function showToast(msg, type = 'info') {
  const el = $('toastBanner');
  el.textContent = msg;
  el.className = 'toast' + (type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : '');
  el.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 4200);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function deepMerge(target, source) {
  for (const key of Object.keys(source || {})) {
    if (
      source[key] &&
      typeof source[key] === 'object' &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === 'object'
    ) {
      deepMerge(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
  return target;
}

init();
