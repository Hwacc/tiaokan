import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

/** MAIN world 钩子，同样必须是单文件 IIFE。dev 不压缩 + sourcemap。 */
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
        entry: resolve(root, 'src/entry/content-main.ts'),
        name: 'ClauseEyeMain',
        formats: ['iife'],
        fileName: () => 'content-main.js',
      },
    },
  };
});
