export type ClauseClass =
  | 'data_sharing' | 'ai_training' | 'content_license' | 'unilateral_change'
  | 'auto_renewal' | 'account_termination' | 'retention_unclear' | 'cross_border'
  | 'dispute_arbitration' | 'overbroad_permissions';

export type Lamp = 'red' | 'amber' | 'green';

export interface Finding {
  class: ClauseClass;
  verdict: 'present' | 'not_mentioned';
  lamp?: Lamp;                  // verdict === 'present' 必有
  severity?: 1 | 2 | 3;         // 3=red 2=amber 1=green
  quote?: string;               // 必须 substring 命中 normalizedText
  span?: { start: number; end: number };
  explain?: string;             // ≤ 40 字，"为什么算风险"
  docId: string;
}

export interface Result {
  schemaVersion: 1;
  docHash: string;              // sha256(normalizedText)
  taxonomyVersion: 'v1';
  promptVersion: 'v1' | 'v2' | 'v3' | 'v4' | 'v5' | 'v6' | 'v7';
  model: string;
  headline: string;             // 一句话结论（≤ 24 字）
  findings: Finding[];          // 恰好 10 条，顺序 = 摘要层排序
  usage?: { promptTokens: number; completionTokens: number };
  coverage?: AnalysisCoverage;
  createdAt: string;            // ISO
}

export interface AnalysisCoverage {
  total: number;
  completed: number;
  failed: number;
}

export interface AnalysisProgress extends AnalysisCoverage {
  findings: Finding[];
}

export interface RawDoc {
  url: string; title: string; text: string;
  source: 'page' | 'fetch' | 'paste' | 'clipboard';
}
