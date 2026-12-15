import type { Settings } from '../storage/settings';
import type { Finding, Lamp } from '../core/types';

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function verdictCounts(findings: Finding[]): { present: number; absent: number } {
  let present = 0;
  let absent = 0;
  for (const finding of findings) {
    if (finding.verdict === 'present') present += 1;
    else absent += 1;
  }
  return { present, absent };
}

export function lampOf(finding: Finding): Lamp | undefined {
  if (finding.lamp === 'red' || finding.lamp === 'amber' || finding.lamp === 'green') return finding.lamp;
  if (finding.severity === 3) return 'red';
  if (finding.severity === 2) return 'amber';
  if (finding.severity === 1) return 'green';
  return undefined;
}

export function lampKind(lamp: Lamp | undefined): 'r' | 'a' | 'g' | 'none' {
  if (lamp === 'red') return 'r';
  if (lamp === 'amber') return 'a';
  if (lamp === 'green') return 'g';
  return 'none';
}

export function lampLabel(lamp: Lamp | undefined): string {
  if (lamp === 'red') return '严重';
  if (lamp === 'amber') return '注意';
  if (lamp === 'green') return '有利';
  return '';
}

export function lampShape(lamp: Lamp | undefined, role: 'lamp' | 'dot'): string {
  return `<span class="${role} ${lampKind(lamp)}" aria-hidden="true"></span>`;
}

/** 引文在上下文中的位置用 mark 包住。没有上下文时只输出引文。 */
export function markedQuote(quote: string, context: string | undefined): string {
  if (!context) return `<mark>${escapeHtml(quote)}</mark>`;
  const at = context.indexOf(quote);
  if (at < 0 || quote.length === 0) return `<mark>${escapeHtml(quote)}</mark>`;
  return `${escapeHtml(context.slice(0, at))}<mark>${escapeHtml(quote)}</mark>${escapeHtml(context.slice(at + quote.length))}`;
}

export function textField(name: string, label: string, value: string, type = 'text'): string {
  return `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${escapeHtml(value)}" autocomplete="off" spellcheck="false"></label>`;
}

export function byokFields(settings: Settings): string {
  return [
    textField('baseUrl', '接口地址', settings.baseUrl),
    textField('model', '模型', settings.model),
    textField('apiKey', 'API key', settings.apiKey, 'password'),
  ].join('');
}
