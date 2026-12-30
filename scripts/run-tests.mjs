import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.cwd());
const isWin = process.platform === 'win32';
const venvPython = isWin
  ? join(root, 'backend', '.venv', 'Scripts', 'python.exe')
  : join(root, 'backend', '.venv', 'bin', 'python');
const pythonBin = existsSync(venvPython) ? venvPython : 'python';

console.log('=== Running Backend & PDF Regression Tests ===');
const pyRes = spawnSync(pythonBin, ['-m', 'pytest', 'tests', '-v'], {
  cwd: root,
  stdio: 'inherit',
});

console.log('\n=== Running Frontend Typecheck ===');
const tsRes = spawnSync(isWin ? 'npm.cmd' : 'npm', ['--prefix', 'frontend', 'run', 'typecheck'], {
  cwd: root,
  stdio: 'inherit',
  shell: isWin,
});

console.log('\n=== Running Frontend Unit & Component Tests ===');
const feRes = spawnSync(isWin ? 'npm.cmd' : 'npm', ['--prefix', 'frontend', 'run', 'test'], {
  cwd: root,
  stdio: 'inherit',
  shell: isWin,
});

const exitCode = (pyRes.status || 0) || (tsRes.status || 0) || (feRes.status || 0);
process.exit(exitCode);
