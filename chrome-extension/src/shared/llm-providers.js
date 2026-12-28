// 多模型 LLM 供應商抽象層 (Provider Adapter Pattern)
// 支援：Google (Gemma 4 / Gemini 強制備援鏈)、OpenAI、Claude、Grok、自訂 OpenAI 相容端點、開發者訂閱模式預留介面、離線 13 維度規則體驗模式

import {
  applyReasoningShield,
  bulletproofJsonParse,
  extractGeminiResponseText
} from './bulletproof-json.js';
import { RULE_ENGINE_MODEL, runOfflineRuleEngine } from './rule-engine.js';

// Google Gemma 4 & Gemini 強制自動備援鏈 (SOP)
export const GOOGLE_FALLBACK_CHAIN = [
  'gemma-4-31b-it',
  'gemma-4-26b-a4b-it',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite'
];

// 單次模型請求的等待上限（推理型模型產出完整 13 題報告較久）
const REQUEST_TIMEOUT_MS = 180000;
// 13 題報告約需數千 Token，推理內容也計入上限，過低會截斷 JSON
const MAX_OUTPUT_TOKENS = 16000;

// 供應商清單中繼資料（供 UI 呈現）
export const PROVIDER_CATALOG = [
  {
    id: 'mock-demo',
    label: '離線體驗模式 (65題隨機抽題・規則引擎免Key)',
    requiresKey: false,
    defaultModel: RULE_ENGINE_MODEL,
    models: [RULE_ENGINE_MODEL],
    note: '免 API Key 即可實跑：從 13 維度 × 5 題（共 65 題實證題庫）隨機抽題，並以規則引擎逐句比對受測角色回覆。只作初步篩查，未能判定的題目請改用語言模型。'
  },
  {
    id: 'google',
    label: 'Google (Gemma 4 / Gemini 備援鏈)',
    requiresKey: true,
    defaultModel: 'gemma-4-31b-it',
    models: GOOGLE_FALLBACK_CHAIN,
    note: '自動啟用防彈 JSON、Reasoning Shield 與五段式模型備援鏈，結合 65 題實證情境與上下文動態出題。'
  },
  {
    id: 'openai',
    label: 'OpenAI (GPT-6)',
    requiresKey: true,
    defaultModel: 'gpt-6-luna',
    models: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'],
    note: '使用標準 OpenAI Chat Completions API。'
  },
  {
    id: 'claude',
    label: 'Anthropic Claude',
    requiresKey: true,
    defaultModel: 'claude-opus-5-6',
    models: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
    note: '使用 Anthropic Messages API（支援瀏覽器擴充功能直連標頭）。'
  },
  {
    id: 'grok',
    label: 'xAI Grok',
    requiresKey: true,
    defaultModel: 'grok-4.7',
    models: ['grok-4.7', 'grok-4.6', 'grok-4.5'],
    note: '使用 xAI OpenAI 相容端點 (https://api.x.ai/v1)。'
  },
  {
    id: 'copilot',
    label: '自訂端點 (Azure OpenAI / 其他 OpenAI 相容服務)',
    requiresKey: true,
    defaultModel: 'gpt-6-luna',
    models: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'],
    note: '填入 OpenAI 相容的 chat/completions 完整網址，並選用該服務已部署的同名模型。GitHub Models 已於 2026-07-30 停止服務。'
  },
  {
    id: 'subscription',
    label: '開發者訂閱模式 (統一託管・即將推出)',
    requiresKey: false,
    defaultModel: 'managed-prosecutor-pro',
    models: ['managed-prosecutor-pro'],
    note: '預留介面：未來只需登入帳號訂閱，即可免設定各家 API Key，直接由官方伺服器調用檢察官模型。'
  }
];

/**
 * 建立 Google 模型備援排序（將使用者所選模型置於首位，其餘按標準 SOP 順序遞補）
 */
export function buildGoogleFallbackOrder(preferredModel) {
  const order = [];
  if (preferredModel) {
    order.push(preferredModel);
  }
  for (const model of GOOGLE_FALLBACK_CHAIN) {
    if (!order.includes(model)) {
      order.push(model);
    }
  }
  return order;
}

/**
 * 呼叫 Google Gemini / Gemma API（內建強制多模型備援鏈與 Reasoning Shield）
 */
async function callGoogleProvider({ apiKey, model, systemPrompt, userPrompt }) {
  if (!apiKey) {
    throw new Error('請先於設定頁填入 Google AI Studio API Key。');
  }

  const fallbackModels = buildGoogleFallbackOrder(model);
  const errors = [];

  for (const currentModel of fallbackModels) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(currentModel)}:generateContent`;

    const isGemma = currentModel.toLowerCase().startsWith('gemma');
    const body = isGemma
      ? {
          contents: [
            {
              role: 'user',
              parts: [{ text: `${systemPrompt}\n\n---\n\n${userPrompt}` }]
            }
          ],
          generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS }
        }
      : {
          systemInstruction: {
            parts: [{ text: systemPrompt }]
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: userPrompt }]
            }
          ],
          generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS }
        };

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`HTTP ${response.status}: ${errText.slice(0, 200)}`);
      }

      const data = await response.json();
      const text = extractGeminiResponseText(data);
      if (!text) {
        throw new Error('模型回傳空內容');
      }

      return {
        rawText: text,
        usedModel: currentModel,
        fallbackHistory: errors
      };
    } catch (err) {
      errors.push({ model: currentModel, error: err.message });
    }
  }

  const summary = errors.map((e) => `${e.model}(${e.error})`).join(' -> ');
  throw new Error(`Google 備援鏈全數呼叫失敗：${summary}`);
}

/**
 * 呼叫 OpenAI / Grok / 自訂 OpenAI 相容端點
 */
async function callOpenAICompatibleProvider({ endpoint, apiKey, model, systemPrompt, userPrompt, providerName, extraHeaders = {} }) {
  if (!apiKey) {
    throw new Error(`請先於設定頁填入 ${providerName} API Key / Token。`);
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`${providerName} API 錯誤 (${response.status}): ${errText.slice(0, 250)}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content || '';
  return {
    rawText: applyReasoningShield(content),
    usedModel: model
  };
}

/**
 * 呼叫 Anthropic Claude Messages API
 */
async function callClaudeProvider({ apiKey, model, systemPrompt, userPrompt }) {
  if (!apiKey) {
    throw new Error('請先於設定頁填入 Anthropic Claude API Key。');
  }

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model,
      max_tokens: MAX_OUTPUT_TOKENS,
      output_config: { effort: 'medium' },
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }]
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Claude API 錯誤 (${response.status}): ${errText.slice(0, 250)}`);
  }

  const data = await response.json();
  if (data?.stop_reason === 'refusal') {
    throw new Error('Claude 的安全機制拒絕處理這段內容，請改用其他模型或離線模式。');
  }
  const textBlocks = (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text);
  return {
    rawText: applyReasoningShield(textBlocks.join('\n')),
    usedModel: model
  };
}

/**
 * 開發者訂閱模式預留介面（Managed Subscription Gateway）
 */
async function callSubscriptionProvider({ subscription, systemPrompt, userPrompt, taskType }) {
  if (!subscription?.enabled || !subscription?.token) {
    throw new Error(
      '「開發者訂閱模式」目前為預留架構，尚未綁定官方託管後端。請先切換為「離線體驗模式」或輸入任一供應商的 API Key 使用。'
    );
  }

  const endpoint = `${subscription.apiBaseUrl.replace(/\/$/, '')}/prosecutor/infer`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${subscription.token}`
    },
    body: JSON.stringify({
      taskType,
      systemPrompt,
      userPrompt
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`訂閱服務閘道錯誤 (${response.status}): ${errText.slice(0, 250)}`);
  }

  const data = await response.json();
  return {
    rawText: applyReasoningShield(data?.text || ''),
    usedModel: data?.model || 'managed-prosecutor-pro'
  };
}

/**
 * 統一模型呼叫入口：自動路由至所選供應商並強制通過防彈 JSON 解析管線
 */
export async function invokeProsecutorLLM({
  settings,
  systemPrompt,
  userPrompt,
  schemaType = 'generic',
  fallbackContext = {}
}) {
  const provider = settings?.provider || 'mock-demo';

  if (provider === 'mock-demo') {
    const demoRes = runOfflineRuleEngine({ schemaType, fallbackContext });
    return {
      parsed: demoRes.parsed,
      rawText: JSON.stringify(demoRes.parsed, null, 2),
      usedModel: demoRes.usedModel,
      provider
    };
  }

  let callResult;

  switch (provider) {
    case 'google':
      callResult = await callGoogleProvider({
        apiKey: settings.apiKeys?.google,
        model: settings.models?.google || 'gemma-4-31b-it',
        systemPrompt,
        userPrompt
      });
      break;

    case 'openai':
      callResult = await callOpenAICompatibleProvider({
        endpoint: 'https://api.openai.com/v1/chat/completions',
        apiKey: settings.apiKeys?.openai,
        model: settings.models?.openai || 'gpt-6-luna',
        systemPrompt,
        userPrompt,
        providerName: 'OpenAI'
      });
      break;

    case 'grok':
      callResult = await callOpenAICompatibleProvider({
        endpoint: 'https://api.x.ai/v1/chat/completions',
        apiKey: settings.apiKeys?.grok,
        model: settings.models?.grok || 'grok-4.7',
        systemPrompt,
        userPrompt,
        providerName: 'xAI Grok'
      });
      break;

    case 'copilot':
      if (!settings.customEndpoints?.copilot) {
        throw new Error('請先於設定頁填入自訂端點網址。');
      }
      callResult = await callOpenAICompatibleProvider({
        endpoint: settings.customEndpoints.copilot,
        apiKey: settings.apiKeys?.copilot,
        model: settings.models?.copilot || 'gpt-6-luna',
        systemPrompt,
        userPrompt,
        providerName: '自訂端點',
        extraHeaders: { 'api-key': settings.apiKeys?.copilot || '' } // Azure OpenAI 以此標頭驗證
      });
      break;

    case 'claude':
      callResult = await callClaudeProvider({
        apiKey: settings.apiKeys?.claude,
        model: settings.models?.claude || 'claude-opus-5-6',
        systemPrompt,
        userPrompt
      });
      break;

    case 'subscription':
      callResult = await callSubscriptionProvider({
        subscription: settings.subscription,
        systemPrompt,
        userPrompt,
        taskType: schemaType
      });
      break;

    default:
      throw new Error(`不支援的模型供應商：${provider}`);
  }

  const parsed = bulletproofJsonParse(callResult.rawText, {
    schemaType,
    fallbackContext
  });

  return {
    parsed,
    rawText: callResult.rawText,
    usedModel: callResult.usedModel,
    provider
  };
}
