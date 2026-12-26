import { spawn } from 'node:child_process';
import process from 'node:process';

const isWin = process.platform === 'win32';
const npm = isWin ? 'npm.cmd' : 'npm';

const server = spawn(npm, ['run', 'dev', '--workspace=server'], {
  stdio: 'inherit',
  shell: isWin,
});

const web = spawn(npm, ['run', 'dev', '--workspace=web'], {
  stdio: 'inherit',
  shell: isWin,
});

const shutdown = () => {
  server.kill();
  web.kill();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.on('exit', (code) => {
  if (code !== null && code !== 0) {
    console.error(`[server] exited with code ${code}`);
  }
});

web.on('exit', (code) => {
  if (code !== null && code !== 0) {
    console.error(`[web] exited with code ${code}`);
  }
});
