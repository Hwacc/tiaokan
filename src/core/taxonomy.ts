import type { ClauseClass } from './types';

export const TAXONOMY: Record<ClauseClass, {zh:string; hint:string; severity:1|2|3}> = {
  data_sharing:        { zh:'数据共享给第三方',   hint:'共享/转让/披露给关联方或第三方、合作方供其自行使用；将服务或协议的权利义务转让/委托给第三方或关联方运营（含合并、收购、资产转让，无需另行获取授权）也算；仅委托处理（云服务商、承包商按合同代为处理）不算',  severity:3 },
  ai_training:         { zh:'用于 AI 训练',       hint:'明确写明将你的内容或数据用于训练/优化算法、模型、人工智能；只写改进服务、优化体验不算',  severity:2 },
  content_license:     { zh:'内容版权全授权',     hint:'你发布的内容授予平台永久/免费/可转授权', severity:3 },
  unilateral_change:   { zh:'单方修改条款',       hint:'平台可随时修改协议或仅需公告通知，继续使用即视为同意；即使承诺不削减权利也算，明确承诺修改须经你同意才不算',     severity:3 },
  auto_renewal:        { zh:'自动续费/自动扣款',  hint:'到期自动续费、代扣、免密支付',          severity:2 },
  account_termination: { zh:'账号封禁与删号权',   hint:'平台可单方封号/终止服务、不退还余额积分权益，或给注销设置不合理障碍（如永久封禁后无法注销）；仅描述你自己的注销流程、或仅列出注销所需条件（如结清订单、无纠纷）不算，只有不合理障碍才算',      severity:1 },
  retention_unclear:   { zh:'数据保留期限不明',   hint:'主要个人信息没有具体保存期限或标准，只写“实现目的所需的最短期限”“法律法规要求的最长期限”', severity:2 },
  cross_border:        { zh:'跨境传输',           hint:'数据传至境外或境外服务商',              severity:2 },
  dispute_arbitration: { zh:'争议仲裁与集体诉讼放弃', hint:'仲裁机构指定、一裁终局、放弃集体诉讼', severity:2 },
  overbroad_permissions:{ zh:'收集超范围权限',    hint:'申请的权限与功能不匹配，或位置/通讯录/相册/剪贴板/麦克风/摄像头等敏感权限默认开启、无功能触发、后台收集；权限都对应具体功能且由你开启的不算',   severity:2 },
};
export const CLASS_ORDER: ClauseClass[] = Object.keys(TAXONOMY) as ClauseClass[];
