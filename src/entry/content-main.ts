/**
 * MAIN world 钩子（document_start）：捕获页面自己调用 window.open 的协议地址。
 *
 * 登录/注册弹窗里的「用户协议 / 隐私政策」经常是 <span> + JS 点击处理（多为 window.open），
 * 没有任何 href；隔离世界读不到页面闭包里的地址。所以在这里挂住 window.open，把 URL 写到
 * document.documentElement.dataset.clauseEyeOpened（DOM 是两个世界共享的）。
 * 隔离世界的 content.ts 触发探测点击时先设 dataset.clauseEyeSuppressOpen='1'，钩子就不真的开窗。
 */
const MARK = '__clauseEyeMainV1';

interface MainScope {
  [MARK]?: boolean;
}

(() => {
  const scope = window as unknown as MainScope;
  if (scope[MARK]) return;
  scope[MARK] = true;

  const originalOpen = window.open.bind(window);
  const record = (url: unknown): void => {
    try {
      const raw = url instanceof URL ? url.href : typeof url === 'string' ? url : '';
      if (raw) document.documentElement.dataset.clauseEyeOpened = raw;
    } catch {
      /* 文档太早期时 dataset 可能不可写，忽略 */
    }
  };

  window.open = function (url?: string | URL, ...rest: unknown[]): Window | null {
    record(url);
    if (document.documentElement?.dataset.clauseEyeSuppressOpen === '1') return null;
    return (originalOpen as (...args: unknown[]) => Window | null)(url, ...rest);
  } as typeof window.open;
})();
