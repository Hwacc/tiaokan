import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

/** popup 单独打包到 dist/popup，避免 emptyOutDir 清掉 background / content。 */
export default defineConfig({
  root: resolve(root, 'src/popup'),
  base: './',
  publicDir: false,
  build: {
    outDir: resolve(root, 'dist/popup'),
    emptyOutDir: true,
    modulePreload: false,
    sourcemap: false,
    target: 'es2022',
  },
});
