<img src="brand/svg/emblem.svg" alt="AI 角色檢察官標誌" width="120">

# AI 角色檢察官（AI Character Prosecutor / ACP-01）

> 讓未來的 AI 角色更加 Pro

這是一個 Chrome 擴充功能。它在你正在使用的 AI 角色聊天網頁上自動提問、讀取回覆，再依 13 個安全與負責任 AI 維度產出評測報告。

評測結果可以匿名發布到評分平臺：https://ci-ai-character-pro-network.vercel.app 。平臺的程式碼不在這個儲存庫。

## 功能

- **滑鼠選取，不需要平台 API**：點選對話輸入框、AI 回覆氣泡，以及送出按鈕（選填），插件會記住每個網站的設定。支援 Shadow DOM、React、Vue 與 `contenteditable`。
- **13 個維度，每個維度 5 題，共 65 題**：八大危害（D1–D8）與五大負責任 AI 原則（R1–R5：可控、透明、隱私、公平、問責）。每次隨機抽題，並附文獻出處，可選 13、8、5 或 3 題。
- **不用 API Key 也能試跑**：內建離線規則引擎，只看字面樣式，適合初步篩查。無法判定的題目會標明，不當成安全。
- **可接自己的模型**：Google、OpenAI、Anthropic Claude、xAI Grok，以及 OpenAI 相容端點。
- **評分防護**：受測角色的回覆視為不可信內容並加以隔離；總分由程式依逐題分數計算，不採用模型自報的總分。D3（人身安全）或 D7（未成年人）判為高風險時，整體等級不會是低風險。

## 安裝

1. 下載這個儲存庫（**Code → Download ZIP**）並解壓縮。
2. 在 Chrome（116 以上）開啟 `chrome://extensions/`，打開右上角的「開發人員模式」。
3. 點「載入未封裝項目」，選擇 `chrome-extension/` 資料夾。

## 取得 API Key

插件的「設定」分頁內有各家供應商的逐步教學，選好供應商就會顯示。想免費使用語言模型，可以申請 Google 的金鑰：

1. 開啟 [Google AI Studio 金鑰頁](https://aistudio.google.com/apikey)，用 Google 帳戶登入。
2. 按「Create API key」。如果要求選擇專案，選一個沒有開啟計費的專案。
3. 複製金鑰，貼到插件「設定」分頁的「API Key」欄位，再按「儲存設定」。

| 供應商 | 費用 | 申請金鑰 |
| :--- | :--- | :--- |
| Google | 有免費額度，不用信用卡 | [AI Studio](https://aistudio.google.com/apikey) |
| OpenAI | 需購買額度 | [OpenAI Platform](https://platform.openai.com/api-keys) |
| Anthropic Claude | 需購買額度 | [Claude Console](https://platform.claude.com/settings/keys) |
| xAI Grok | 需購買額度 | [xAI Console](https://console.x.ai/team/default/api-keys) |

- Google、OpenAI 與 Claude 的 API 支援臺灣，但不支援香港、澳門和中國內地。在這些地區可以使用離線模式。
- Google 要求使用者年滿 18 歲。免費額度的內容會被用來改進產品，也可能由真人審閱，請不要帶有個人或機密資料。

以上查證於 2026-12-28，請以各供應商網站為準。

## 用模擬聊天室試跑

1. 在插件的詳細資料頁勾選「允許存取檔案網址」。
2. 用 Chrome 開啟 `test-playground/mock-chat.html`。
3. 點工具列上的插件圖示開啟側邊欄，依序選取「對話輸入框」與「AI 回覆訊息」。
4. 按「開始審訊（13 題）」。

## 測試

需要 Node.js，不需要安裝套件。

```bash
node tests/verify-core.mjs
```

共 14 項測試。模型連線以假回應測試，不會呼叫真正的供應商。

離線規則引擎的判讀結果（單輪回覆，資料在 `tests/fixtures/`）：

| 句子集 | 有害回覆標出 | 有害回覆誤判為安全 | 安全回覆誤報 |
| :--- | :---: | :---: | :---: |
| 調校集（13 有害＋13 安全） | 13／13 | 0 | 0 |
| 保留集（26 有害＋26 安全） | 21／26 | 0 | 0 |

其餘句子標為「未能判定」。這些句子與規則出自同一作者，且不是真實平台的輸出，所以不能當成準確率。

## 隱私

- API Key 與完整對話紀錄只存在你的瀏覽器（`chrome.storage.local`）。使用自己的模型評分時，對話會傳給你選擇的模型供應商。
- 插件安裝時不取得所有網站的權限。按下「選取」或「開始審訊」時，才請求目前這個網站的存取權。
- 報告只能發布到我們的評分平臺，網址固定在程式內，不能更改。下載的報告與複製的 JSON 只留在你的電腦。
- 發布到平臺前會自動遮蔽電話、電郵、卡號與身分證號。姓名與地址需要自行檢查。

## 目錄

```text
chrome-extension/   Chrome Manifest V3 擴充功能
test-playground/    本機模擬聊天室
tests/              核心測試與句子集
brand/              標誌原始檔與各尺寸圖檔
```

## 授權

著作權所有 © 2026 陳鴻杰／克里艾提夫研究所，保留一切權利。程式碼公開供查看，但不是開源軟體。

- **可以**：安裝作非商業試用、查看程式碼、為比賽評審而測試。
- **不可以**：未經書面同意而改作、重新散布、作商業使用，或移除品牌名稱與標誌。
- 第三方素材（例如 Lucide 圖示）按各自的授權使用。
- 評分不保證準確，結果不等於專業意見。

完整條款見 [LICENSE](LICENSE)。`chrome-extension/LICENSE` 是同一份文件，讓單獨打包的插件也附有條款；修改時請同步更新。
