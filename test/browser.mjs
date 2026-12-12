import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const { Authority, minimalChange, wire } = require('../dist/sync-core.cjs');

const sample = await fs.readFile('test/sample.md', 'utf8');
const extension = await fs.readFile('src/extension.ts', 'utf8');
// Reuse the production HTML; only resource URLs and nonce differ in the test server.
let html = extension.match(/return `(<!doctype[\s\S]*?)`;/i)?.[1];
assert.ok(html);
html = html.replaceAll('${webview.cspSource}', "'self'").replaceAll('${nonce}', 'test-nonce').replaceAll('${style}', '/webview.css').replaceAll('${script}', '/webview.js');
const server = http.createServer(async (req, res) => {
  try {
    const name = new URL(req.url, 'http://localhost').pathname;
    if (name === '/favicon.ico') { res.writeHead(204).end(); return; }
    if (name === '/') { res.setHeader('content-type', 'text/html'); res.end(html); return; }
    if (!['/webview.js', '/webview.css'].includes(name)) { res.writeHead(404).end(); return; }
    res.setHeader('content-type', name.endsWith('.js') ? 'text/javascript' : 'text/css');
    res.end(await fs.readFile('dist' + name));
  } catch { res.writeHead(500).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const authority = new Authority(sample);
const pages = [];
const errors = [];
let queue = Promise.resolve(), saved = '', previewed = '', history = [sample], historyIndex = 0;
const send = (page, message) => page.evaluate(m => window.dispatchEvent(new MessageEvent('message', { data: m })), message);
async function broadcast(fromVersion, updates) {
  for (const page of pages) await send(page, { type: 'updates', fromVersion, updates: wire(updates) });
}
async function record(changes, clientID, track = true) {
  const version = authority.version, update = authority.record(changes, clientID);
  if (track) { history = history.slice(0, historyIndex + 1); history.push(authority.doc.toString()); historyIndex++; }
  await broadcast(version, [update]);
}

async function open(id, restored) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.exposeFunction('sendToHost', message => {
    queue = queue.then(async () => {
      if (message.type === 'ready') {
        pages.push(page);
        await send(page, { type: 'init', text: authority.doc.toString(), version: authority.version, clientID: id, direction: 'rtl', settings: { fontFamily: 'IRANYekan, sans-serif', fontSize: 18, lineNumbers: true, wordWrap: true, codeFont: 'monospace' } });
      } else if (message.type === 'push') {
        await new Promise(resolve => setTimeout(resolve, 25));
        for (const update of authority.rebase(message.version, message.updates, id)) await record(update.changes, id);
        await send(page, { type: 'pushed' });
      } else if (message.type === 'pull') {
        await send(page, { type: 'updates', fromVersion: message.version, updates: wire(authority.since(message.version)) });
      } else if (message.type === 'direction') {
        await send(page, { type: 'direction', direction: message.direction });
      } else if (message.type === 'action') {
        if (message.action === 'save') saved = authority.doc.toString();
        if (message.action === 'preview') previewed = authority.doc.toString();
        if (message.action === 'undo' && historyIndex > 0) {
          historyIndex--; await record(minimalChange(authority.doc, history[historyIndex]), 'vscode-external', false);
        }
        if (message.action === 'redo' && historyIndex < history.length - 1) {
          historyIndex++; await record(minimalChange(authority.doc, history[historyIndex]), 'vscode-external', false);
        }
        await send(page, { type: 'actionDone' });
      }
    }).catch(error => { errors.push(String(error)); });
  });
  await page.addInitScript(({ restored }) => {
    let state = restored;
    window.__savedState = state;
    window.acquireVsCodeApi = () => ({
      postMessage: message => { void window.sendToHost(message); },
      setState: next => { state = next; window.__savedState = next; },
      getState: () => state
    });
  }, { restored });
  await page.goto(url);
  await page.locator('.cm-content').waitFor();
  await page.addStyleTag({ content: ':root { --vscode-editor-foreground:#d4d4d4; --vscode-editor-background:#1e1e1e; --vscode-editorCursor-foreground:#fff; --vscode-editorLineNumber-foreground:#858585; --vscode-editor-selectionBackground:#264f78; }' });
  return page;
}

async function ready(page) {
  await page.waitForFunction(() => window.__savedState && !window.__savedState.pending && document.querySelector('#sync').textContent === 'Ready');
  await queue;
}

try {
  const a = await open('a');
  assert.equal(await a.locator('.cm-content').evaluate(el => getComputedStyle(el).direction), 'rtl');
  assert.equal(await a.locator('.rtl-code-line').first().evaluate(el => getComputedStyle(el).direction), 'ltr');
  assert.equal(await a.locator('.rtl-inline-code').first().evaluate(el => getComputedStyle(el).unicodeBidi), 'isolate');
  const original = authority.doc.toString();
  await fs.mkdir('.test-results', { recursive: true });
  await a.screenshot({ path: '.test-results/rtl.png' });
  await a.locator('#direction').click();
  await a.waitForFunction(() => document.querySelector('#direction').getAttribute('aria-pressed') === 'false');
  assert.equal(await a.locator('.cm-content').evaluate(el => getComputedStyle(el).direction), 'ltr');
  assert.equal(authority.doc.toString(), original);
  assert.equal(authority.version, 0, 'Direction toggle must not edit the file');
  await a.screenshot({ path: '.test-results/ltr.png' });
  await a.locator('.cm-content').focus();
  await a.keyboard.press('Control+Alt+Shift+r');
  await a.waitForFunction(() => document.querySelector('#direction').getAttribute('aria-pressed') === 'true');
  await a.keyboard.press('Control+End');
  await a.keyboard.press('Enter');
  await a.keyboard.insertText('متن جدید با API و 😃');
  // Save while the edit is still awaiting acknowledgement.
  await a.keyboard.press('Control+s');
  await ready(a);
  await a.waitForTimeout(70);
  assert.equal(saved, original + '\nمتن جدید با API و 😃');
  await a.keyboard.press('Control+z'); await ready(a); await a.waitForTimeout(50);
  assert.equal(authority.doc.toString(), original + '\n');
  await a.keyboard.press('Control+z'); await ready(a); await a.waitForTimeout(50);
  assert.equal(authority.doc.toString(), original);
  await a.keyboard.press('Control+Shift+Z'); await ready(a); await a.waitForTimeout(50);
  await a.keyboard.press('Control+Shift+Z'); await ready(a); await a.waitForTimeout(50);
  assert.equal(authority.doc.toString(), saved);

  const b = await open('b');
  await Promise.all([a.locator('.cm-content').focus(), b.locator('.cm-content').focus()]);
  await Promise.all([a.keyboard.press('Control+End'), b.keyboard.press('Control+End')]);
  await Promise.all([a.keyboard.insertText(' ویرایش اول'), b.keyboard.insertText(' ویرایش دوم')]);
  await ready(a); await ready(b);
  assert.ok(authority.doc.toString().includes('ویرایش اول'));
  assert.ok(authority.doc.toString().includes('ویرایش دوم'));
  assert.equal(await a.evaluate(() => window.__savedState.draft), authority.doc.toString());
  assert.equal(await b.evaluate(() => window.__savedState.draft), authority.doc.toString());

  await record(minimalChange(authority.doc, '# تغییر بیرونی\n' + authority.doc.toString()), 'vscode-external');
  await ready(a); await ready(b);
  assert.equal(await a.evaluate(() => window.__savedState.draft), authority.doc.toString());

  const c = await open('c', { draft: 'پیش‌نویس بازیابی', pending: true });
  await c.locator('#recover').waitFor({ state: 'visible' });
  await c.locator('#recover').click(); await ready(c); await ready(a);
  assert.equal(authority.doc.toString(), 'پیش‌نویس بازیابی');
  assert.equal(await a.evaluate(() => window.__savedState.draft), 'پیش‌نویس بازیابی');
  await c.locator('.cm-content').focus();
  await c.keyboard.press('Control+End');
  await c.keyboard.insertText(' پیش‌نمایش');
  await c.locator('#preview').click();
  await ready(c); await c.waitForTimeout(70);
  assert.equal(previewed, 'پیش‌نویس بازیابی پیش‌نمایش', 'Preview must wait for pending edits');
  await c.setViewportSize({ width: 320, height: 850 });
  for (const id of ['preview', 'standard']) {
    const bounds = await c.locator('#' + id).boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320, 'Toolbar actions must remain visible in a narrow split');
  }
  assert.deepEqual(errors, []);
  console.log('PASS: RTL/LTR toggle and shortcut, code isolation, Persian/emoji input, queued Save, Undo/Redo, concurrent tabs, external updates, draft recovery, no browser errors.');
} finally {
  await browser.close(); await new Promise(resolve => server.close(resolve));
}
