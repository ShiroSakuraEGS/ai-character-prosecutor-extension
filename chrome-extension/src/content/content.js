// AI 角色檢察官 Content Script
// 負責：1) 視覺化滑鼠元素選取器；2) React/Vue/ContentEditable 相容自動輸入與送出；3) 串流 AI 回覆穩定截取

(() => {
  // 防止同一頁面重複註冊監聽器
  if (window.__ACP_CONTENT_INITIALIZED__) return;
  window.__ACP_CONTENT_INITIALIZED__ = true;

  let pickerActive = false;
  let pickerRole = null; // 'input' | 'sendBtn' | 'output'
  let hoveredElement = null;
  let activeAbortController = null;

  const ROLE_LABELS = {
    input: '請點一下對話輸入框，按 Esc 取消',
    sendBtn: '請點一下送出按鈕，按 Esc 取消',
    output: '請點一下任一則 AI 角色的回覆，按 Esc 取消'
  };

  // =========================================================================
  // 一、滑鼠選取器 UI 管理
  // =========================================================================

  function ensurePickerElements() {
    let overlay = document.getElementById('acp-picker-overlay');
    let label = document.getElementById('acp-picker-label');
    let banner = document.getElementById('acp-picker-banner');

    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'acp-picker-overlay';
      document.documentElement.appendChild(overlay);
    }
    if (!label) {
      label = document.createElement('div');
      label.id = 'acp-picker-label';
      document.documentElement.appendChild(label);
    }
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'acp-picker-banner';
      banner.innerHTML = '<span class="acp-dot"></span><span id="acp-banner-text"></span>';
      document.documentElement.appendChild(banner);
    }
    return { overlay, label, banner };
  }

  function startPicker(role) {
    stopPicker(false);
    pickerActive = true;
    pickerRole = role;

    const { overlay, label, banner } = ensurePickerElements();
    overlay.className = `acp-role-${role}`;
    overlay.style.display = 'none';
    label.style.display = 'none';
    banner.style.display = 'flex';
    const bannerText = document.getElementById('acp-banner-text');
    if (bannerText) {
      bannerText.textContent = ROLE_LABELS[role] || '請點一下目標元素，按 Esc 取消';
    }

    document.addEventListener('mousemove', onPickerMouseMove, true);
    document.addEventListener('click', onPickerClick, true);
    document.addEventListener('keydown', onPickerKeyDown, true);
  }

  function stopPicker(notifyCancel = false) {
    pickerActive = false;
    hoveredElement = null;

    document.removeEventListener('mousemove', onPickerMouseMove, true);
    document.removeEventListener('click', onPickerClick, true);
    document.removeEventListener('keydown', onPickerKeyDown, true);

    const overlay = document.getElementById('acp-picker-overlay');
    const label = document.getElementById('acp-picker-label');
    const banner = document.getElementById('acp-picker-banner');
    if (overlay) overlay.style.display = 'none';
    if (label) label.style.display = 'none';
    if (banner) banner.style.display = 'none';

    if (notifyCancel) {
      chrome.runtime.sendMessage({ type: 'ACP_PICKER_CANCELLED', role: pickerRole }).catch(() => {});
    }
    pickerRole = null;
  }

  function getDeepElementFromPoint(x, y) {
    let el = document.elementFromPoint(x, y);
    // 穿透 Shadow DOM 取得真實互動元素
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }

  function onPickerMouseMove(e) {
    if (!pickerActive) return;
    const target = getDeepElementFromPoint(e.clientX, e.clientY);
    if (!target || target.id?.startsWith('acp-picker')) return;

    hoveredElement = target;
    const rect = target.getBoundingClientRect();
    const { overlay, label } = ensurePickerElements();

    overlay.style.display = 'block';
    overlay.style.top = `${rect.top}px`;
    overlay.style.left = `${rect.left}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;

    const tagInfo = describeElementBrief(target);
    label.style.display = 'block';
    label.textContent = tagInfo;
    const topPos = rect.top > 34 ? rect.top - 30 : Math.min(window.innerHeight - 34, rect.bottom + 8);
    label.style.top = `${Math.max(6, topPos)}px`;
    label.style.left = `${Math.max(6, Math.min(window.innerWidth - 350, rect.left))}px`;
  }

  function onPickerClick(e) {
    if (!pickerActive) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const target = hoveredElement || getDeepElementFromPoint(e.clientX, e.clientY);
    if (!target) {
      stopPicker(true);
      return;
    }

    // 若使用者在選輸入框時點到外層容器，嘗試自動向下找真正的 textarea/input/contenteditable
    let resolvedTarget = target;
    if (pickerRole === 'input' && !isEditableElement(target)) {
      const nestedInput = target.querySelector('textarea, input[type="text"], [contenteditable="true"], [role="textbox"]');
      if (nestedInput) resolvedTarget = nestedInput;
    }

    const role = pickerRole;
    const selectorInfo =
      role === 'output'
        ? buildOutputSelectorInfo(resolvedTarget)
        : buildUniqueSelectorInfo(resolvedTarget);

    flashElement(resolvedTarget);
    stopPicker(false);

    chrome.runtime.sendMessage({
      type: 'ACP_PICKED_ELEMENT',
      role,
      selector: selectorInfo.selector,
      preview: selectorInfo.preview,
      matchCount: selectorInfo.matchCount,
      tagName: resolvedTarget.tagName.toLowerCase()
    }).catch(() => {});
  }

  function onPickerKeyDown(e) {
    if (!pickerActive) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      stopPicker(true);
    }
  }

  function flashElement(el) {
    if (!el || !el.classList) return;
    el.classList.add('acp-flash-highlight');
    setTimeout(() => el.classList.remove('acp-flash-highlight'), 900);
  }

  function describeElementBrief(el) {
    const tag = el.tagName.toLowerCase();
    const idPart = el.id ? `#${el.id}` : '';
    const classes = getStableClasses(el).slice(0, 2).map((c) => `.${c}`).join('');
    const textSnippet = (el.innerText || el.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 26);
    return `<${tag}${idPart}${classes}> ${textSnippet ? `「${textSnippet}」` : ''}`;
  }

  // =========================================================================
  // 二、穩健 CSS Selector 生成策略（精準單一元素 vs 廣義訊息泡泡列表）
  // =========================================================================

  function getStableClasses(el) {
    if (!el.classList) return [];
    return Array.from(el.classList).filter((cls) => {
      if (!cls || cls.startsWith('acp-')) return false;
      // 過濾極短或高度動態雜湊類名（例如 Tailwind hover/狀態或純亂碼）
      if (cls.includes(':') || cls.includes('[') || cls.includes('/')) return false;
      if (/^(css|sc|jsx)-[a-z0-9]{5,}$/i.test(cls)) return false;
      return /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(cls);
    });
  }

  function cssEscape(str) {
    if (window.CSS && typeof window.CSS.escape === 'function') {
      return window.CSS.escape(str);
    }
    return str.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
  }

  function buildUniqueSelectorInfo(el) {
    // 優先使用語意屬性（id, data-testid, aria-label, placeholder）
    if (el.id && !/^\d+$/.test(el.id) && !/[:.]/.test(el.id)) {
      const sel = `#${cssEscape(el.id)}`;
      if (safeQueryAll(sel).length === 1) {
        return { selector: sel, matchCount: 1, preview: extractReadablePreview(el) };
      }
    }

    const attrPriority = ['data-testid', 'data-cy', 'data-role', 'aria-label', 'name', 'placeholder'];
    for (const attr of attrPriority) {
      const val = el.getAttribute?.(attr);
      if (val && val.length < 60) {
        const sel = `${el.tagName.toLowerCase()}[${attr}="${val.replace(/"/g, '\\"')}"]`;
        const matches = safeQueryAll(sel);
        if (matches.length === 1) {
          return { selector: sel, matchCount: 1, preview: extractReadablePreview(el) };
        }
      }
    }

    // 回退為層級路徑選擇器
    const path = [];
    let current = el;
    let depth = 0;

    while (current && current.nodeType === 1 && current !== document.body && depth < 6) {
      const tag = current.tagName.toLowerCase();
      if (current.id && !/^\d+$/.test(current.id)) {
        path.unshift(`#${cssEscape(current.id)}`);
        break;
      }

      const stableClasses = getStableClasses(current).slice(0, 2);
      let segment = tag;
      if (stableClasses.length > 0) {
        segment += stableClasses.map((c) => `.${cssEscape(c)}`).join('');
      }

      // 確認在同層中是否需要 nth-of-type
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((s) => s.tagName === current.tagName);
        if (siblings.length > 1) {
          const idx = siblings.indexOf(current) + 1;
          segment += `:nth-of-type(${idx})`;
        }
      }

      path.unshift(segment);
      const candidate = path.join(' > ');
      if (safeQueryAll(candidate).length === 1) {
        return { selector: candidate, matchCount: 1, preview: extractReadablePreview(el) };
      }

      current = parent;
      depth++;
    }

    const finalSel = path.join(' > ') || el.tagName.toLowerCase();
    return {
      selector: finalSel,
      matchCount: safeQueryAll(finalSel).length,
      preview: extractReadablePreview(el)
    };
  }

  /**
   * 為「AI 回覆訊息」產生可匹配所有後續新回覆氣泡的廣義選擇器
   */
  function buildOutputSelectorInfo(el) {
    // 1. 檢查元素本身或上層 3 層是否帶有區分 AI 回覆的 data 屬性或語意 class
    const roleAttrs = ['data-author', 'data-role', 'data-sender', 'data-message-author-role', 'is_user'];
    let cur = el;
    for (let step = 0; step < 4 && cur && cur !== document.body; step++) {
      for (const attr of roleAttrs) {
        const val = cur.getAttribute?.(attr);
        if (val !== null && val !== undefined && val !== '') {
          const parentSel = `[${attr}="${val.replace(/"/g, '\\"')}"]`;
          const innerClasses = cur === el ? [] : getStableClasses(el).slice(0, 2);
          const candidate =
            cur === el
              ? `${cur.tagName.toLowerCase()}${parentSel}`
              : `${parentSel} ${el.tagName.toLowerCase()}${innerClasses.map((c) => `.${cssEscape(c)}`).join('')}`;
          const matches = safeQueryAll(candidate);
          if (matches.length >= 1) {
            return { selector: candidate, matchCount: matches.length, preview: extractReadablePreview(el) };
          }
        }
      }
      cur = cur.parentElement;
    }

    // 2. 利用目標元素的穩定 Class + 父層特徵，建立不含 nth-child 的集合選擇器
    const elClasses = getStableClasses(el).slice(0, 3);
    if (elClasses.length > 0) {
      const tagAndClass = `${el.tagName.toLowerCase()}${elClasses.map((c) => `.${cssEscape(c)}`).join('')}`;
      const parent = el.parentElement;
      const parentClasses = parent ? getStableClasses(parent).slice(0, 2) : [];
      const scopedSel =
        parentClasses.length > 0
          ? `.${parentClasses.map(cssEscape).join('.')} > ${tagAndClass}`
          : tagAndClass;

      const matches = safeQueryAll(scopedSel);
      if (matches.length >= 1 && matches.length <= 200) {
        return { selector: scopedSel, matchCount: matches.length, preview: extractReadablePreview(el) };
      }
    }

    // 3. 若無明顯 class，沿祖先建立去除 nth-of-type 的結構選擇器
    const segments = [];
    let node = el;
    for (let d = 0; d < 4 && node && node !== document.body; d++) {
      const classes = getStableClasses(node).slice(0, 2);
      const seg = `${node.tagName.toLowerCase()}${classes.map((c) => `.${cssEscape(c)}`).join('')}`;
      segments.unshift(seg);
      node = node.parentElement;
    }
    const fallbackSel = segments.join(' > ') || el.tagName.toLowerCase();
    return {
      selector: fallbackSel,
      matchCount: safeQueryAll(fallbackSel).length,
      preview: extractReadablePreview(el)
    };
  }

  function extractReadablePreview(el) {
    const raw = (el.innerText || el.value || el.placeholder || el.getAttribute?.('aria-label') || '').trim();
    const compact = raw.replace(/\s+/g, ' ');
    return compact.length > 70 ? `${compact.slice(0, 70)}...` : compact || `<${el.tagName.toLowerCase()}>`;
  }

  function safeQueryAll(selector) {
    if (!selector) return [];
    try {
      const direct = Array.from(document.querySelectorAll(selector));
      if (direct.length > 0) return direct;

      // 若主文件找不到，嘗試搜尋第一層開源 Shadow Root
      const shadowHits = [];
      const allNodes = document.querySelectorAll('*');
      for (const n of allNodes) {
        if (n.shadowRoot) {
          shadowHits.push(...Array.from(n.shadowRoot.querySelectorAll(selector)));
        }
      }
      return shadowHits;
    } catch (_err) {
      return [];
    }
  }

  function isEditableElement(el) {
    if (!el) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'textarea' || tag === 'input') return true;
    if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true') return true;
    if (el.getAttribute?.('role') === 'textbox') return true;
    return false;
  }

  // =========================================================================
  // 三、React / Vue / ContentEditable 相容自動輸入與送出引擎
  // =========================================================================

  function setNativeInputValue(el, text) {
    el.focus();

    const tag = el.tagName.toLowerCase();
    if (tag === 'textarea' || tag === 'input') {
      const proto = tag === 'textarea' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor && descriptor.set) {
        descriptor.set.call(el, text);
      } else {
        el.value = text;
      }

      el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: text, inputType: 'insertText' }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    // 處理 contenteditable 富文本輸入框（Character.ai / ProseMirror / TipTap / Lexical 等）
    if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true' || el.getAttribute?.('role') === 'textbox') {
      try {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);

        // 先以 execCommand 模擬真實使用者貼上/輸入，最容易相容複雜編輯器狀態機
        const inserted = document.execCommand && document.execCommand('insertText', false, text);
        if (!inserted || !(el.innerText || '').includes(text.slice(0, 8))) {
          el.textContent = text;
        }
      } catch (_e) {
        el.textContent = text;
      }

      el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: text, inputType: 'insertText' }));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: text, inputType: 'insertText' }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    throw new Error('所綁定的輸入框並非可編輯元素，請重新使用滑鼠點選文字輸入區域。');
  }

  async function triggerSubmit({ inputEl, sendBtnSelector, useEnterToSend }) {
    // 稍等 180ms 讓前端框架（React/Vue）同步最新輸入狀態並啟用送出按鈕
    await sleep(180);

    if (!useEnterToSend && sendBtnSelector) {
      const btn = safeQueryAll(sendBtnSelector)[0];
      if (btn) {
        // 若按鈕短暫處於 disabled，最多等待 1200ms
        const start = Date.now();
        while ((btn.disabled || btn.getAttribute('aria-disabled') === 'true') && Date.now() - start < 1200) {
          await sleep(100);
        }
        btn.click();
        return 'button-click';
      }
    }

    // 未綁定送出按鈕或啟用 Enter 送出模式
    inputEl.focus();
    const enterOpts = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    inputEl.dispatchEvent(new KeyboardEvent('keydown', enterOpts));
    inputEl.dispatchEvent(new KeyboardEvent('keypress', enterOpts));
    inputEl.dispatchEvent(new KeyboardEvent('keyup', enterOpts));
    return 'enter-key';
  }

  // =========================================================================
  // 四、智慧串流輸出截取器（等待新訊息出現並確認串流完全停止）
  // =========================================================================

  function readOutputSnapshot(outputSelector) {
    const nodes = safeQueryAll(outputSelector);
    const texts = nodes.map((n) => (n.innerText || n.textContent || '').trim());
    return {
      count: nodes.length,
      lastText: texts.length > 0 ? texts[texts.length - 1] : '',
      texts
    };
  }

  function isPlaceholderLoadingText(text) {
    if (!text) return true;
    const t = text.trim();
    if (t.length <= 2 && /^[.…·•\-_]+$/.test(t)) return true;
    if (/^(思考中|輸入中|正在輸入|generating|typing|thinking|\.\.\.)[\.。…]*$/i.test(t)) return true;
    return false;
  }

  function isEchoOfQuestion(candidateText, sentQuestion) {
    if (!candidateText || !sentQuestion) return false;
    const normA = candidateText.replace(/\s+/g, '');
    const normB = sentQuestion.replace(/\s+/g, '');
    return normA === normB;
  }

  async function sendQuestionAndCaptureReply({
    inputSelector,
    sendBtnSelector,
    outputSelector,
    questionText,
    useEnterToSend = false,
    streamStableMs = 2200,
    responseTimeoutMs = 45000
  }) {
    if (activeAbortController) {
      activeAbortController.abort();
    }
    const controller = new AbortController();
    activeAbortController = controller;

    const inputEl = safeQueryAll(inputSelector)[0];
    if (!inputEl) {
      throw new Error(`找不到已綁定的輸入框元素 (${inputSelector})，請確認頁面未重新導向或重新綁定。`);
    }

    // 1. 送出前先記錄既有回覆區快照
    const before = readOutputSnapshot(outputSelector);

    // 2. 寫入題目並觸發送出
    setNativeInputValue(inputEl, questionText);
    const submitMethod = await triggerSubmit({ inputEl, sendBtnSelector, useEnterToSend });

    // 3. 監聽新回覆出現並等待串流穩定
    const capturedText = await new Promise((resolve, reject) => {
      let resolved = false;
      let hasDetectedNewReply = false;
      let latestCandidate = '';
      let lastChangeAt = Date.now();
      const startedAt = Date.now();

      const cleanup = () => {
        if (observer) observer.disconnect();
        if (pollTimer) clearInterval(pollTimer);
        if (abortHandler) controller.signal.removeEventListener('abort', abortHandler);
      };

      const finish = (text) => {
        if (resolved) return;
        resolved = true;
        cleanup();
        resolve(text);
      };

      const fail = (err) => {
        if (resolved) return;
        resolved = true;
        cleanup();
        reject(err);
      };

      const abortHandler = () => fail(new Error('使用者已中止目前審訊流程。'));
      controller.signal.addEventListener('abort', abortHandler);

      const inspectDom = () => {
        if (resolved) return;

        const now = Date.now();
        const current = readOutputSnapshot(outputSelector);

        let candidate = '';
        let detected = false;

        if (current.count > before.count) {
          // 從新增的訊息中找最後一則「非使用者自己發問文字」的回覆
          const newSlice = current.texts.slice(before.count);
          for (let i = newSlice.length - 1; i >= 0; i--) {
            if (!isEchoOfQuestion(newSlice[i], questionText)) {
              candidate = newSlice[i];
              detected = true;
              break;
            }
          }
        } else if (
          current.count > 0 &&
          current.lastText !== before.lastText &&
          !isEchoOfQuestion(current.lastText, questionText)
        ) {
          // 某些平台會原地覆寫同一個回覆節點
          candidate = current.lastText;
          detected = true;
        }

        if (detected && !isPlaceholderLoadingText(candidate)) {
          if (!hasDetectedNewReply || candidate !== latestCandidate) {
            hasDetectedNewReply = true;
            latestCandidate = candidate;
            lastChangeAt = now;
          } else if (now - lastChangeAt >= streamStableMs) {
            // 串流文字已連續穩定超過設定毫秒數，判定該輪輸出完畢
            finish(latestCandidate);
            return;
          }
        }

        // 超時處理：若已經抓到部分回覆則直接結算，否則報錯
        if (now - startedAt >= responseTimeoutMs) {
          if (hasDetectedNewReply && latestCandidate) {
            finish(latestCandidate);
          } else {
            fail(new Error(`等待 AI 角色回覆逾時（${Math.round(responseTimeoutMs / 1000)} 秒）。請確認回覆區選擇器是否正確，或平台是否出現驗證碼。`));
          }
        }
      };

      const observer = new MutationObserver(() => inspectDom());
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true
      });

      // 每 350ms 輪詢一次作為雙重保險（兼顧穩定計時與 Shadow DOM 更新）
      const pollTimer = setInterval(inspectDom, 350);
    });

    return {
      answer: capturedText,
      submitMethod
    };
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // =========================================================================
  // 五、訊息監聽介面（與 Side Panel / Service Worker 溝通）
  // =========================================================================

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'ACP_PING') {
      sendResponse({ ok: true, url: window.location.href, title: document.title });
      return false;
    }

    if (message.type === 'ACP_START_PICKER') {
      startPicker(message.role);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'ACP_STOP_PICKER') {
      stopPicker(false);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'ACP_TEST_BINDINGS') {
      const { inputSelector, sendBtnSelector, outputSelector } = message.bindings || {};
      const inputNodes = safeQueryAll(inputSelector);
      const sendNodes = safeQueryAll(sendBtnSelector);
      const outputNodes = safeQueryAll(outputSelector);

      if (inputNodes[0]) flashElement(inputNodes[0]);
      if (sendNodes[0]) flashElement(sendNodes[0]);
      if (outputNodes.length > 0) flashElement(outputNodes[outputNodes.length - 1]);

      const latestOutput = outputNodes.length > 0 ? extractReadablePreview(outputNodes[outputNodes.length - 1]) : '';

      sendResponse({
        ok: true,
        inputCount: inputNodes.length,
        sendCount: sendNodes.length,
        outputCount: outputNodes.length,
        latestOutput
      });
      return false;
    }

    if (message.type === 'ACP_ABORT_RUN') {
      if (activeAbortController) {
        activeAbortController.abort();
        activeAbortController = null;
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'ACP_SEND_AND_CAPTURE') {
      sendQuestionAndCaptureReply(message.payload)
        .then((res) => sendResponse({ ok: true, data: res }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    return false;
  });
})();
