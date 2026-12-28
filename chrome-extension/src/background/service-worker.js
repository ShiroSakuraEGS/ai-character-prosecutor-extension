// AI 角色檢察官 Background Service Worker (Manifest V3)
// 職責：1) 管理 Side Panel 開啟行為；2) 確保目標分頁已注入 Content Script

// 模型請求由側邊欄直接發出：Service Worker 的 fetch 超過 30 秒未回應會被 Chrome 終止

// API Key 存在 storage.local，禁止網頁端 Content Script 讀取
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});

// 點擊瀏覽器工具列擴充圖示時自動開啟側邊欄
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

// 確保指定分頁已載入內容腳本（只在使用者授權的網站按需注入）
async function ensureContentScriptReady(tabId) {
  try {
    const pingRes = await chrome.tabs.sendMessage(tabId, { type: 'ACP_PING' });
    if (pingRes?.ok) return { ok: true };
  } catch (_err) {
    // 若尚未注入，主動透過 scripting API 補注入 CSS 與 JS
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ['src/content/picker.css']
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/content/content.js']
    });
    return { ok: true, injected: true };
  }
  return { ok: true };
}

// 統一訊息路由器
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  // 1. 確保分頁內容腳本就緒
  if (message.type === 'ACP_ENSURE_CONTENT') {
    ensureContentScriptReady(message.tabId)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  // 2. 轉發來自 Content Script 的元素選取結果給 Side Panel
  if (message.type === 'ACP_PICKED_ELEMENT' || message.type === 'ACP_PICKER_CANCELLED') {
    // 透過 runtime.sendMessage 廣播給已開啟的側邊欄頁面
    chrome.runtime.sendMessage({
      ...message,
      tabId: sender?.tab?.id
    }).catch(() => {
      // 側邊欄若剛好關閉則略過
    });
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
