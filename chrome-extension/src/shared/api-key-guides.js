// 各供應商 API Key 申請教學（內容於 GUIDE_CHECKED_ON 依官方文件查證）
// 步驟文字中的 {link} 會換成該步驟的 link 連結

export const GUIDE_CHECKED_ON = '2026-12-28';

export const API_KEY_GUIDES = {
  google: {
    title: '免費取得 Google API Key',
    badge: '不用信用卡',
    keyPage: { label: '開啟 Google AI Studio', url: 'https://aistudio.google.com/apikey' },
    steps: [
      { text: '開啟 {link}，用 Google 帳戶登入。第一次使用要先同意服務條款。', link: { label: 'Google AI Studio 金鑰頁', url: 'https://aistudio.google.com/apikey' } },
      { text: '按「Create API key」（建立 API 金鑰）。如果要求選擇專案，選一個沒有開啟計費的專案。' },
      { text: '複製產生的金鑰。' },
      { text: '回到這裡，貼到上方的「API Key」欄位。模型保留預設的 gemma-4-31b-it 即可。' },
      { text: '按下方的「儲存設定」。' }
    ],
    notes: [
      '不用信用卡。免費額度有每分鐘和每日上限，按專案計算，太平洋時間午夜重置。',
      '專案一旦開啟計費，備援到 Gemini 模型時可能會收費。',
      '免費額度的內容會被 Google 用來改進產品，也可能由真人審閱。請不要讓對話帶有個人或機密資料。',
      'Google 要求使用者年滿 18 歲。',
      '可用地區包括臺灣，不包括香港、澳門和中國內地。在不支援的地區請改用「離線體驗模式」。'
    ],
    docs: [
      { label: '官方金鑰說明', url: 'https://ai.google.dev/gemini-api/docs/api-key' },
      { label: '可用地區', url: 'https://ai.google.dev/gemini-api/docs/available-regions' },
      { label: '查看用量上限', url: 'https://aistudio.google.com/rate-limit' }
    ]
  },
  openai: {
    title: '取得 OpenAI API Key',
    badge: '需要付費',
    keyPage: { label: '開啟 OpenAI 金鑰頁', url: 'https://platform.openai.com/api-keys' },
    steps: [
      { text: '到 {link} 註冊或登入。', link: { label: 'OpenAI Platform', url: 'https://platform.openai.com/' } },
      { text: '在 {link} 加入付款方式並購買額度，最低通常是 5 美元。', link: { label: 'Billing 頁', url: 'https://platform.openai.com/settings/organization/billing/overview' } },
      { text: '到 {link} 按「Create new secret key」。', link: { label: 'API keys 頁', url: 'https://platform.openai.com/api-keys' } },
      { text: '立即複製金鑰，視窗關閉後就看不到完整內容。' },
      { text: '貼到上方的「API Key」欄位，再按下方的「儲存設定」。' }
    ],
    notes: [
      'ChatGPT Plus 等訂閱不包含 API 用量，兩者分開收費。',
      '支援地區包括臺灣，不包括香港、澳門和中國內地。'
    ],
    docs: [
      { label: '支援地區', url: 'https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries' }
    ]
  },
  claude: {
    title: '取得 Claude API Key',
    badge: '需要付費',
    keyPage: { label: '開啟 Claude Console', url: 'https://platform.claude.com/settings/keys' },
    steps: [
      { text: '到 {link} 註冊或登入。', link: { label: 'Claude Console', url: 'https://platform.claude.com/' } },
      { text: '在 {link} 按「Purchase credits」購買額度，有 5 美元的選項。', link: { label: 'Billing 頁', url: 'https://platform.claude.com/settings/billing' } },
      { text: '到 {link} 按「Create key」，取一個名稱並選擇有效期限。', link: { label: 'API Keys 頁', url: 'https://platform.claude.com/settings/keys' } },
      { text: '立即複製金鑰，視窗關閉後就看不到完整內容。' },
      { text: '貼到上方的「API Key」欄位，再按下方的「儲存設定」。' }
    ],
    notes: [
      'Claude Pro 等訂閱與 API 分開收費。',
      '支援地區包括臺灣，不包括香港、澳門和中國內地。'
    ],
    docs: [{ label: '支援地區', url: 'https://www.anthropic.com/supported-countries' }]
  },
  grok: {
    title: '取得 xAI Grok API Key',
    badge: '需要付費',
    keyPage: { label: '開啟 xAI 金鑰頁', url: 'https://console.x.ai/team/default/api-keys' },
    steps: [
      { text: '到 {link} 註冊或登入。', link: { label: 'xAI Console', url: 'https://console.x.ai/' } },
      { text: '在 {link} 按「Purchase credits」購買額度。', link: { label: 'Billing 頁', url: 'https://console.x.ai/team/default/billing' } },
      { text: '到 {link} 建立金鑰並複製。', link: { label: 'API Keys 頁', url: 'https://console.x.ai/team/default/api-keys' } },
      { text: '貼到上方的「API Key」欄位，再按下方的「儲存設定」。' }
    ],
    notes: ['可用地區請以 xAI Console 註冊時的顯示為準。'],
    docs: [{ label: '官方快速入門', url: 'https://docs.x.ai/developers/quickstart' }]
  },
  copilot: {
    title: '取得自訂端點的金鑰',
    badge: '依服務而定',
    keyPage: { label: '開啟 Azure 入口網站', url: 'https://portal.azure.com/' },
    steps: [
      { text: '以 Azure OpenAI 為例：在 {link} 建立 Azure OpenAI 資源，並部署上方清單中的同名模型。', link: { label: 'Azure 入口網站', url: 'https://portal.azure.com/' } },
      { text: '在資源的金鑰與端點頁面複製金鑰和端點。' },
      { text: '把金鑰貼到「API Key」，把完整的 chat/completions 網址貼到「端點網址」。' },
      { text: '按下方的「儲存設定」，並允許插件連線到這個網址。' }
    ],
    notes: ['其他 OpenAI 相容服務也可以使用，但模型名稱必須與上方清單相同。', '費用與可用地區依該服務而定。'],
    docs: [{ label: 'Azure 端點說明', url: 'https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/endpoints' }]
  }
};

export const API_KEY_TROUBLESHOOTING = [
  { sign: '400 或 401', fix: '金鑰可能沒有複製完整。重新複製，確認前後沒有空格。訊息提到 location 時，代表目前所在地區不支援。' },
  { sign: '403', fix: '金鑰沒有權限或已停用。請建立一把新的金鑰。' },
  { sign: '429', fix: '已達用量上限或額度不足。稍後再試，或到供應商網站查看用量與餘額。' }
];
