import { describe, expect, it } from 'vitest';
import { mergeFindings } from '../../src/core/merge';
import { headlineOf, rankFindings, summaryFindings } from '../../src/core/rank';
import { CLASS_ORDER, TAXONOMY } from '../../src/core/taxonomy';
import type { ClauseClass, Finding } from '../../src/core/types';

function finding(
  cls: ClauseClass,
  verdict: Finding['verdict'],
  extra: Partial<Finding> = {},
): Finding {
  return { class: cls, verdict, docId: 'chunk', ...extra };
}

describe('mergeFindings', () => {
  it('emits 10 findings in CLASS_ORDER, keeps the severest duplicate, and fills gaps', () => {
    const messy: Finding[] = [
      finding('data_sharing', 'present', { severity: 2, quote: '短引用但级别更低', docId: 'c1' }),
      finding('data_sharing', 'present', { severity: 3, quote: '较短', docId: 'c2', lamp: 'red' }),
      finding('data_sharing', 'present', {
        severity: 3,
        quote: '我们将向关联公司及第三方合作伙伴共享您的个人信息',
        docId: 'c3',
        lamp: 'red',
        explain: '共享给第三方',
      }),
      finding('ai_training', 'present', { severity: 2, quote: '用于模型训练', docId: 'c4' }),
      finding('content_license', 'present', { severity: 2, quote: '永久免费授权', docId: 'c5' }),
      finding('unilateral_change', 'present', { severity: 2, quote: '有权随时修改', docId: 'c6' }),
      finding('auto_renewal', 'present', { severity: 2, quote: '到期自动续费', docId: 'c7' }),
      finding('retention_unclear', 'present', { severity: 1, quote: '法律法规要求的期限', docId: 'c8' }),
      finding('cross_border', 'present', { severity: 2, quote: '传输至境外', docId: 'c9' }),
      finding('dispute_arbitration', 'present', { severity: 1, quote: '提交仲裁', docId: 'c10' }),
    ];
    const snapshot = structuredClone(messy);

    const merged = mergeFindings(messy, 'doc-main');

    expect(messy).toEqual(snapshot);
    expect(merged).toHaveLength(10);
    expect(merged.map((item) => item.class)).toEqual(CLASS_ORDER);
    const winner = messy[2];
    const dataSharing = merged[0];
    expect(dataSharing).toEqual(winner);
    expect(dataSharing).not.toBe(winner);
    expect(merged.find((item) => item.class === 'account_termination')).toEqual({
      class: 'account_termination',
      verdict: 'not_mentioned',
      docId: 'doc-main',
    });
    expect(merged.find((item) => item.class === 'overbroad_permissions')).toEqual({
      class: 'overbroad_permissions',
      verdict: 'not_mentioned',
      docId: 'doc-main',
    });
  });

  it('drops not_mentioned when a present exists, and rewrites a class that is only absent', () => {
    const absent: Finding = {
      class: 'ai_training',
      verdict: 'not_mentioned',
      docId: 'old',
      explain: '不应保留',
    };
    const present = finding('ai_training', 'present', { severity: 2, quote: '用于训练', docId: 'new' });

    expect(mergeFindings([absent, present], 'doc-main').find((item) => item.class === 'ai_training')).toEqual({
      ...present,
    });
    expect(mergeFindings([absent], 'doc-main').find((item) => item.class === 'ai_training')).toEqual({
      class: 'ai_training',
      verdict: 'not_mentioned',
      docId: 'doc-main',
    });
  });
});

describe('rankFindings', () => {
  const focus: ClauseClass[] = ['unilateral_change', 'cross_border'];
  const shuffled: Finding[] = [
    finding('auto_renewal', 'present', { severity: 2, quote: '续费' }),
    finding('cross_border', 'present', { severity: 2, quote: '跨境' }),
    finding('data_sharing', 'present', { severity: 3, quote: '共享', explain: '很短' }),
    finding('unilateral_change', 'present', { severity: 2, quote: '单方' }),
    finding('ai_training', 'present', { severity: 2, quote: '训练' }),
    finding('content_license', 'present', { severity: 1, quote: '授权' }),
    finding('dispute_arbitration', 'not_mentioned'),
    finding('account_termination', 'not_mentioned'),
  ];

  it('orders present by severity desc, pins focus while keeping input order, then CLASS_ORDER', () => {
    const snapshot = shuffled.map((item) => item.class);
    const ranked = rankFindings(shuffled, focus);

    expect(shuffled.map((item) => item.class)).toEqual(snapshot);
    expect(ranked.map((item) => item.class)).toEqual([
      'data_sharing',
      'cross_border',
      'unilateral_change',
      'ai_training',
      'auto_renewal',
      'content_license',
      'account_termination',
      'dispute_arbitration',
    ]);
  });

  it('summarizes the first 5 present when there are at least 3, otherwise all present', () => {
    const ranked = rankFindings(shuffled, focus);
    expect(summaryFindings(ranked).map((item) => item.class)).toEqual([
      'data_sharing',
      'cross_border',
      'unilateral_change',
      'ai_training',
      'auto_renewal',
    ]);

    const two = [
      finding('ai_training', 'present', { severity: 2 }),
      finding('data_sharing', 'not_mentioned'),
      finding('cross_border', 'present', { severity: 3 }),
    ];
    expect(summaryFindings(two)).toHaveLength(2);
    expect(summaryFindings([finding('data_sharing', 'not_mentioned')])).toEqual([]);
  });

  it('builds the headline from the highest-severity class name', () => {
    expect(headlineOf(shuffled)).toBe(TAXONOMY.data_sharing.zh);
    expect(headlineOf([
      finding('data_sharing', 'present', { severity: 2, explain: '短说明优先？' }),
      finding('content_license', 'present', { severity: 3, explain: '这条说明很长所以不能拿来当标题用' }),
    ])).toBe(TAXONOMY.content_license.zh);
    expect(headlineOf([
      finding('data_sharing', 'not_mentioned'),
      finding('ai_training', 'not_mentioned'),
    ])).toBe('未发现明显风险条款');
  });
});
