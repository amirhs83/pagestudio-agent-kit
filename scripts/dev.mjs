import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.cwd());
const isWin = process.platform === 'win32';
const venvPython = isWin
  ? join(root, 'backend', '.venv', 'Scripts', 'python.exe')
  : join(root, 'backend', '.venv', 'bin', 'python');
const pythonBin = existsSync(venvPython) ? venvPython : 'python';

console.log('[PageStudio] Starting local document backend on http://127.0.0.1:8765 ...');
const backend = spawn(
  pythonBin,
  ['-m', 'uvicorn', 'backend.app.main:app', '--host', '127.0.0.1', '--port', '8765', '--reload'],
  { cwd: root, stdio: 'inherit' }
);

console.log('[PageStudio] Starting Vite frontend on http://localhost:5173 ...');
const frontend = spawn(
  isWin ? 'npm.cmd' : 'npm',
  ['--prefix', 'frontend', 'run', 'dev'],
  { cwd: root, stdio: 'inherit', shell: isWin }
);

function shutdown() {
  if (!backend.killed) backend.kill();
  if (!frontend.killed) frontend.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

backend.on('exit', (code) => {
  if (code !== null && code !== 0) {
    console.error(`[PageStudio] Backend exited with code ${code}`);
  }
});

frontend.on('exit', (code) => {
  if (code !== null && code !== 0) {
    console.error(`[PageStudio] Frontend exited with code ${code}`);
  }
});
