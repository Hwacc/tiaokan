import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

/** content script 必须是单文件 IIFE：页面里不能有静态 import。dev 不压缩 + sourcemap。 */
export default defineConfig(({ mode }) => {
  const prod = mode === 'production';
  return {
    root,
    publicDir: false,
    build: {
      outDir: resolve(root, 'dist'),
      emptyOutDir: false,
      copyPublicDir: false,
      minify: prod,
      sourcemap: !prod,
      target: 'es2022',
      cssCodeSplit: false,
      lib: {
        entry: resolve(root, 'src/entry/content.ts'),
        name: 'ClauseEyeContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
    },
  };
});
