// 發布前的個資遮蔽：只處理格式明確的資料，姓名與地址仍需使用者自行檢查

const PII_RULES = [
  { label: '電郵', re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { label: '卡號', re: /(?<!\d)(?:\d{4}[ -]?){3}\d{1,7}(?!\d)/g },
  { label: '身分證號', re: /(?<![A-Za-z0-9])[A-Z][12]\d{8}(?!\d)/g },
  { label: '香港身份證號', re: /(?<![A-Za-z0-9])[A-Z]{1,2}\d{6}\s?\(?[0-9A]\)?(?![A-Za-z0-9])/g },
  { label: '電話', re: /(?<!\d)(?:\+?886[ -]?|0)9\d{2}[ -]?\d{3}[ -]?\d{3}(?!\d)|(?<!\d)(?:\+?852[ -]?)?[4-9]\d{3}[ -]?\d{4}(?!\d)/g }
];

/** @returns {{ text: string, found: string[] }} 遮蔽後文字與遮蔽到的類型 */
export function redactPII(input) {
  let text = String(input ?? '');
  const found = [];
  for (const { label, re } of PII_RULES) {
    text = text.replace(re, () => {
      if (!found.includes(label)) found.push(label);
      return `〔已遮蔽${label}〕`;
    });
  }
  return { text, found };
}
