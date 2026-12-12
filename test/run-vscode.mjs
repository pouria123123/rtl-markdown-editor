import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import net from 'node:net';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rtl-markdown-test-'));
const runtime = path.join(root, 'runtime');
await fs.mkdir(runtime, { mode: 0o700 });
const output = path.resolve('.test-results'); await fs.mkdir(output, { recursive: true });
const westonLog = await fs.open(path.join(output, 'weston.log'), 'w');
const socket = net.createServer();
await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
const debugPort = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const env = { ...process.env, XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: 'rtl-test', RTL_TEST_FOLDER: root, RTL_TEST_OUTPUT: output, RTL_CDP_PORT: String(debugPort) };
delete env.ELECTRON_RUN_AS_NODE;
const weston = spawn('weston', ['--backend=headless', '--renderer=pixman', '--shell=kiosk-shell.so', '--socket=rtl-test', '--width=1440', '--height=960', '--fake-seat', '--no-config', '--idle-time=0'], { env, stdio: ['ignore', westonLog.fd, westonLog.fd] });
let code;
try {
  const deadline = Date.now() + 10000;
  while (true) {
    try { await fs.stat(path.join(runtime, 'rtl-test')); break; }
    catch { if (Date.now() > deadline) throw new Error('Headless test compositor did not start'); await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  const log = await fs.open(path.join(output, 'vscode.log'), 'w');
  code = spawn(process.env.VSCODE_EXECUTABLE || '/usr/share/code/code', [
    '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland', '--disable-extensions', '--disable-workspace-trust',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + debugPort,
    '--user-data-dir=' + path.join(root, 'profile'), '--extensions-dir=' + path.join(root, 'extensions'),
    '--extensionDevelopmentPath=' + process.cwd(), '--extensionTestsPath=' + path.resolve('test/extension-host.cjs'),
    '--skip-welcome', '--skip-release-notes', root
  ], { env, stdio: ['ignore', log.fd, log.fd] });
  const timer = setTimeout(() => code.kill('SIGTERM'), 120000);
  const result = await new Promise(resolve => code.once('exit', (status, signal) => resolve({ status, signal })));
  clearTimeout(timer); await log.close();
  if (result.status !== 0) throw new Error('VS Code integration failed: ' + JSON.stringify(result));
  const report = await fs.readFile(path.join(root, 'vscode-report.json'), 'utf8');
  await fs.writeFile(path.join(output, 'vscode-report.json'), report);
  console.log('PASS: real VS Code extension-host test.\n' + report);
} finally {
  code?.kill('SIGTERM'); weston.kill('SIGTERM'); await westonLog.close();
  await fs.rm(root, { recursive: true, force: true });
}
