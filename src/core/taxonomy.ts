import type { ClauseClass } from './types';

export const TAXONOMY: Record<ClauseClass, {zh:string; hint:string; severity:1|2|3}> = {
  data_sharing:        { zh:'数据共享给第三方',   hint:'共享/转让/披露给关联方或第三方、合作方',  severity:3 },
  ai_training:         { zh:'用于 AI 训练',       hint:'为算法训练/模型优化使用你的内容或数据',  severity:2 },
  content_license:     { zh:'内容版权全授权',     hint:'你发布的内容授予平台永久/免费/可转授权', severity:3 },
  unilateral_change:   { zh:'单方修改条款',       hint:'平台可随时修改协议且继续使用即同意',     severity:3 },
  auto_renewal:        { zh:'自动续费/自动扣款',  hint:'到期自动续费、代扣、免密支付',          severity:2 },
  account_termination: { zh:'账号封禁与删号权',   hint:'封号/注销条件、数据删除、余额处理',      severity:1 },
  retention_unclear:   { zh:'数据保留期限不明',   hint:'没写保存期限，或"法律法规要求的最长期限"', severity:2 },
  cross_border:        { zh:'跨境传输',           hint:'数据传至境外或境外服务商',              severity:2 },
  dispute_arbitration: { zh:'争议仲裁与集体诉讼放弃', hint:'仲裁机构指定、一裁终局、放弃集体诉讼', severity:2 },
  overbroad_permissions:{ zh:'收集超范围权限',    hint:'定位/通讯录/相册/剪贴板等与功能不匹配',   severity:2 },
};
export const CLASS_ORDER: ClauseClass[] = Object.keys(TAXONOMY) as ClauseClass[];
