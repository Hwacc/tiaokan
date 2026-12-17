import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

/**
 * 默认（--mode development）产物不压缩 + 带 sourcemap：侧载调试时 console 报错能直接看源码。
 * 发版用 `npm run build:prod`（--mode production）：压缩、不带 map。
 * 注意 vite build 的默认 mode 是 production，所以 dev 脚本必须显式带 --mode development。
 */
export default defineConfig(({ mode }) => {
  const prod = mode === 'production';
  return {
    root,
    publicDir: resolve(root, 'public'),
    build: {
      outDir: resolve(root, 'dist'),
      // watch 模式（npm run dev）下别清 dist，否则会删掉并行 watcher 的 content/popup 产物
      emptyOutDir: process.env.CLAUSEEYE_WATCH !== '1',
      modulePreload: false,
      minify: prod,
      sourcemap: !prod,
      target: 'es2022',
      rollupOptions: {
        input: {
          background: resolve(root, 'src/entry/background.ts'),
        },
        output: {
          format: 'es',
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/[name].js',
          assetFileNames: 'assets/[name][extname]',
        },
      },
    },
  };
});
