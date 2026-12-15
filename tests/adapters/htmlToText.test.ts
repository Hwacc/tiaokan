import { describe, expect, it } from 'vitest';
import { htmlToText } from '../../src/adapters/htmlToText';

const SAMPLE = `<!DOCTYPE html>
<html>
<head>
  <title>  用户协议 &amp; 隐私  </title>
  <script>
    if (a < b) alert('x');
  </script>
  <style>
    body { color: red; }
  </style>
</head>
<body>
  <!-- secret comment <b>hidden</b> -->
  <noscript>请开启脚本</noscript>
  <svg><text>icon</text></svg>
  <h1>第一章</h1>
  <p>你好&nbsp;&nbsp;世界&amp;朋友&#39;s 1&lt;2 &quot;协议&quot; &#x4e2d;</p>
  <div>第二段 it&apos;s<br>换行了<br/>再一行</div>
  <ul>
    <li>条款一</li>
    <li>条款二</li>
  </ul>
</body>
</html>`;

describe('htmlToText', () => {
  it('extracts the title, decodes entities, and drops non-content markup', () => {
    const { title, text } = htmlToText(SAMPLE);

    expect(title).toBe('用户协议 & 隐私');
    expect(text.replace('1<2', '')).not.toContain('<');
    expect(text).not.toMatch(/<[^>]+>/);
    expect(text).not.toContain('alert');
    expect(text).not.toContain('color: red');
    expect(text).not.toContain('hidden');
    expect(text).not.toContain('请开启脚本');
    expect(text).not.toContain('icon');
    expect(text).toContain('你好 世界&朋友\'s 1<2 "协议" 中');
    expect(text).toMatch(/中\n+第二段/);
    expect(text).toContain('第二段 it\'s\n换行了\n再一行');
    expect(text).toMatch(/条款一\n+条款二/);
    expect(text).not.toMatch(/\n{3,}/);
    expect(text).not.toMatch(/ {2,}/);
    for (const line of text.split('\n')) {
      expect(line).toBe(line.trim());
    }
  });

  it('decodes lt and gt only after tags are stripped', () => {
    expect(htmlToText('<p>a&lt;b&gt;c</p>').text).toBe('a<b>c');
  });

  it('leaves already-plain text unchanged', () => {
    const plain = '第一行 只有一个空格\n\n第二行还是纯文本';
    expect(htmlToText(plain)).toEqual({ text: plain });
  });

  it('omits title when the document has no title element', () => {
    const result = htmlToText('<p>只有正文</p><div>第二段</div>');
    expect(result).toEqual({ text: '只有正文\n\n第二段' });
    expect(result).not.toHaveProperty('title');
  });
});
