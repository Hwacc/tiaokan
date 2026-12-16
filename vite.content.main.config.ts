import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

/** MAIN world 钩子，同样必须是单文件 IIFE。 */
export default defineConfig({
  root,
  publicDir: false,
  build: {
    outDir: resolve(root, 'dist'),
    emptyOutDir: false,
    copyPublicDir: false,
    sourcemap: false,
    target: 'es2022',
    cssCodeSplit: false,
    lib: {
      entry: resolve(root, 'src/entry/content-main.ts'),
      name: 'TiaokanMain',
      formats: ['iife'],
      fileName: () => 'content-main.js',
    },
  },
});
