import type { ClauseClass, Finding, Result } from '../core/types';
import type { HistoryEntry } from '../storage/history';
import type { LastPayload } from './payload';

const QUOTE = '我们将向关联公司及第三方合作伙伴共享您的个人信息';

function present(cls: ClauseClass, severity: 1 | 2 | 3, quote: string, explain: string): Finding {
  const lamp = severity === 3 ? 'red' : severity === 2 ? 'amber' : 'green';
  return { class: cls, verdict: 'present', severity, lamp, quote, explain, docId: 'demo' };
}

function absent(cls: ClauseClass): Finding {
  return { class: cls, verdict: 'not_mentioned', docId: 'demo' };
}

/** 6 条 present + 4 条 not_mentioned，顺序与 rankFindings（无 focus）一致。 */
export function demoResult(): Result {
  return {
    schemaVersion: 1,
    docHash: 'demo-doc-hash',
    taxonomyVersion: 'v1',
    promptVersion: 'v1',
    model: 'demo',
    headline: '你的数据会被共享给第三方',
    findings: [
      present('data_sharing', 3, QUOTE, '共享给关联方或第三方，你控制不了对方怎么用。'),
      present('content_license', 3, '你发布的内容授予平台永久免费可转授权', '内容授权范围超出展示所需要的程度。'),
      present('unilateral_change', 3, '平台有权随时修改本协议，继续使用即视为同意', '条款可以单方改，继续用就算同意。'),
      present('ai_training', 2, '我们可能使用你的内容优化模型', '内容可能被拿去训练模型。'),
      present('dispute_arbitration', 2, '争议提交平台指定仲裁委员会，裁决为终局', '仲裁机构和地点由对方指定。'),
      present('account_termination', 1, '你可以申请注销账号并删除相关数据', '写了注销和删除的路径。'),
      absent('auto_renewal'),
      absent('retention_unclear'),
      absent('cross_border'),
      absent('overbroad_permissions'),
    ],
    createdAt: '2026-12-01T08:00:00.000Z',
  };
}

export function demoPayload(): LastPayload {
  const result = demoResult();
  const quote = result.findings.find((finding) => finding.class === 'data_sharing')?.quote ?? '';
  return {
    result,
    docUrl: 'https://taobao.com/register',
    docTitle: '隐私权政策',
    serviceName: '淘宝网',
    linkCount: 3,
    contexts: { data_sharing: `前文${quote}后文` },
  };
}

export function demoHistory(): HistoryEntry[] {
  return [
    {
      host: 'taobao.com',
      title: '注册淘宝',
      url: 'https://taobao.com/register',
      docHash: 'demo-doc-hash',
      headline: '你的数据会被共享给第三方',
      lampCounts: { red: 3, amber: 2, green: 1 },
      at: '2026-12-01T08:00:00.000Z',
    },
  ];
}
