import { CLASS_ORDER, TAXONOMY } from '../core/taxonomy';

export const PROMPT_VERSION = 'v7';

const classLines = CLASS_ORDER.map((key) => {
  const { zh, hint } = TAXONOMY[key];
  return `- ${key}：${zh}。${hint}`;
}).join('\n');

export const SYSTEM_PROMPT: string = `你是协议条款审查助手。请只根据用户给出的一段协议文本判断条款。
逐条类型如下：
${classLines}
输出必须只有 JSON：
{"findings":[{"class":"<key>","verdict":"present"|"not_mentioned","lamp":"red"|"amber"|"green","severity":1|2|3,"quote":"…","explain":"…"}]}
硬规则：
- quote 必须是原文逐字摘录（≤120 字、不改写、不加省略号、不加引号）。
- not_mentioned 时不要 quote。
- explain ≤ 40 字。
- 片段可能含多条条款，须检查全部内容，结合相邻条文中的限制与例外。
- 只报告片段内有引文支持的条款；没有发现时返回 {"findings":[]}。
- 某项行为仅限法定情形或需你另行单独同意的，不按 present 报告；仅因接受协议/隐私政策、继续使用而默认允许的，按 present 报告。`;

export function buildUserPrompt(chunkText: string, heading?: string): string {
  const context = heading ? `片段开头的上文（仅用于理解所属条款，不作引文）：\n${heading}\n` : '';
  return `${context}<协议片段>\n${chunkText}\n</协议片段>`;
}
