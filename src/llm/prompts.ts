import { CLASS_ORDER, TAXONOMY } from '../core/taxonomy';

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
- 一段只判本块出现的条款，其余可省略。`;

export function buildUserPrompt(chunkText: string): string {
  return `<协议片段>\n${chunkText}\n</协议片段>`;
}
