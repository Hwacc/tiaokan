// 开发监听：先顺序完整构建一次，再并行跑 4 个 `vite build --watch`（dev 模式：不压缩 + sourcemap）。
// 用法：npm run dev（Ctrl+C 结束全部 watcher）
// 扩展侧载流程：改代码 → 等这里输出 rebuilt → chrome://extensions 点「重新加载」→ 刷新待测页。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(import.meta.dirname, '..');
const viteBin = path.join(repo, 'node_modules', 'vite', 'bin', 'vite.js');

const targets = [
  { name: 'background', args: ['build', '--mode', 'development'] },
  { name: 'content', args: ['build', '--config', 'vite.content.config.ts', '--mode', 'development'] },
  { name: 'content-main', args: ['build', '--config', 'vite.content.main.config.ts', '--mode', 'development'] },
  { name: 'popup', args: ['build', '--config', 'vite.popup.config.ts', '--mode', 'development'] },
];

function runOnce(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [viteBin, ...args], { cwd: repo, stdio: 'inherit' });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`vite build 失败（exit ${code}）`))));
    child.on('error', reject);
  });
}

const children = [];
let stopping = false;

function stopAll() {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => {
    for (const child of children) {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }, 1500).unref();
}

process.on('SIGINT', () => { stopAll(); process.exit(0); });
process.on('SIGTERM', () => { stopAll(); process.exit(0); });

try {
  for (const target of targets) await runOnce(target.args);
} catch (error) {
  console.error(`[dev] ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}

console.log('[dev] 首次构建完成，开始监听文件改动（Ctrl+C 退出）…');

// CLAUSEEYE_WATCH=1 让背景构建不再 clean dist（否则并行的 watcher 会互相删产物）
const watchEnv = { ...process.env, CLAUSEEYE_WATCH: '1' };
for (const target of targets) {
  const child = spawn(process.execPath, [viteBin, ...target.args, '--watch'], {
    cwd: repo,
    env: watchEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  const prefix = `[${target.name}]`;
  const relay = (stream, out) => {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) out.write(`${prefix} ${line}\n`);
    });
  };
  relay(child.stdout, process.stdout);
  relay(child.stderr, process.stderr);
  child.on('exit', (code) => {
    if (!stopping) console.error(`[dev] ${target.name} 监听进程退出（exit ${code}）`);
  });
  child.on('error', (error) => {
    if (!stopping) console.error(`[dev] ${target.name} 启动失败：${error.message}`);
  });
}

// vite build --watch 不监听 public/，这里自己同步（manifest.json、icons 等）
const publicDir = path.join(repo, 'public');
const distDir = path.join(repo, 'dist');
let publicTimer;
try {
  fs.watch(publicDir, { recursive: true }, () => {
    clearTimeout(publicTimer);
    publicTimer = setTimeout(() => {
      try {
        fs.cpSync(publicDir, distDir, { recursive: true });
        console.log('[public] public/ → dist/ 已同步');
      } catch (error) {
        console.error(`[public] 同步失败：${error instanceof Error ? error.message : error}`);
      }
    }, 150);
  });
} catch (error) {
  console.error(`[public] 无法监听 public/：${error instanceof Error ? error.message : error}`);
}

// 保持进程存活，直到收到信号
await new Promise(() => {});
