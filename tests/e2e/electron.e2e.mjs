import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const runnerPath = path.join(__dirname, 'e2e-runner.cjs');
const electronBin = path.join(rootDir, 'node_modules/.bin/electron');

const child = spawn(electronBin, [runnerPath], {
  cwd: rootDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    ELECTRON_ENABLE_LOGGING: '0',
    FILEMAN_DISABLE_ORGANIZER_DAEMON: '1',
  },
});

const timeout = setTimeout(() => {
  console.error('E2E test timed out after 90s');
  child.kill('SIGKILL');
  process.exit(1);
}, 90000);

child.on('exit', (code) => {
  clearTimeout(timeout);
  process.exit(code ?? 1);
});
