const vscode = require('vscode');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

async function previewFrame(browser, direction) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) for (const page of context.pages()) for (const frame of page.frames()) {
      try {
        if (await frame.locator(`.rtl-markdown-preview[dir="${direction}"]`).count()
          && await frame.locator('.rtl-markdown-preview svg g.node').count() >= 2) return frame;
      } catch { /* Native preview reloads replace its iframe. */ }
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Rendered ${direction} Markdown preview with Mermaid was not found`);
}

async function check(frame, direction) {
  const content = frame.locator('.rtl-markdown-preview');
  assert.equal(await content.evaluate(el => getComputedStyle(el).direction), direction);
  const headers = content.locator('th');
  assert.equal(await headers.count(), 3);
  const first = await headers.nth(0).boundingBox(), last = await headers.nth(2).boundingBox();
  assert.ok(direction === 'rtl' ? first.x > last.x : first.x < last.x, 'Table columns should follow the selected direction: ' + JSON.stringify(await content.locator('table').evaluate(el => ({ direction: getComputedStyle(el).direction, html: el.outerHTML, cells: [...el.querySelectorAll('th')].map(cell => ({ x: cell.getBoundingClientRect().x, width: cell.getBoundingClientRect().width })) }))));
  assert.equal(await headers.nth(1).evaluate(el => getComputedStyle(el).textAlign), 'center');
  assert.equal(await headers.nth(2).evaluate(el => getComputedStyle(el).textAlign), 'right');
  const numericOrder = await content.locator('tbody tr').first().locator('td').last().evaluate(el => {
    const text = el.firstChild;
    const number = document.createRange(), unit = document.createRange();
    number.setStart(text, 0); number.setEnd(text, 2);
    unit.setStart(text, 3); unit.setEnd(text, 5);
    return number.getBoundingClientRect().x < unit.getBoundingClientRect().x;
  });
  assert.ok(numericOrder, 'English numbers and units must retain their reading order inside RTL tables');
  assert.equal(await content.locator('pre').first().evaluate(el => getComputedStyle(el).direction), 'ltr');
  assert.equal(await content.locator('p code').first().evaluate(el => getComputedStyle(el).direction), 'ltr');
  await frame.waitForFunction(() => {
    const wrapper = document.querySelector('.rtl-markdown-preview .mermaid-wrapper');
    const svg = wrapper?.querySelector('svg');
    if (!svg) return false;
    const a = wrapper.getBoundingClientRect(), b = svg.getBoundingClientRect();
    return b.width > 0 && b.left >= a.left - 2 && b.right <= a.right + 2;
  }, undefined, { timeout: 5000 });
  const client = content.locator('svg g.node').filter({ hasText: 'مرورگر' });
  const server = content.locator('svg g.node').filter({ hasText: 'سرور' });
  const a = await client.boundingBox(), b = await server.boundingBox();
  assert.ok(a && b && a.x < b.x, 'Mermaid flowchart LR must keep its left-to-right arrows');
  assert.ok(await content.locator('svg path').count() > 0);
}

exports.run = async function (root) {
  const sample = await fs.readFile(path.join(__dirname, 'preview.md'), 'utf8');
  const file = path.join(root, 'preview.md');
  await fs.writeFile(file, sample);
  const document = await vscode.workspace.openTextDocument(file);
  await vscode.window.showTextDocument(document);
  const original = document.getText();
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.RTL_CDP_PORT}`);
  try {
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await vscode.commands.executeCommand('rtlMarkdown.preview');
    let frame = await previewFrame(browser, 'rtl');
    await check(frame, 'rtl');
    await frame.locator('.rtl-markdown-preview').screenshot({ path: path.join(process.env.RTL_TEST_OUTPUT, 'preview-rtl.png') });
    const previewInput = vscode.window.tabGroups.activeTabGroup.activeTab.input;
    assert.ok(previewInput instanceof vscode.TabInputWebview);
    await vscode.commands.executeCommand('rtlMarkdown.togglePreview');
    frame = await previewFrame(browser, 'ltr');
    await check(frame, 'ltr');
    await frame.locator('.rtl-markdown-preview').screenshot({ path: path.join(process.env.RTL_TEST_OUTPUT, 'preview-ltr.png') });
    assert.equal(document.getText(), original, 'Preview toggles must not edit Markdown');
    // The existing shortcut/command also controls direction while the preview is active.
    await vscode.commands.executeCommand('rtlMarkdown.toggle');
    frame = await previewFrame(browser, 'rtl');
    assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab.input instanceof vscode.TabInputWebview);
    await check(frame, 'rtl');
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(0, 0), '## تغییر ذخیره‌نشده\n\n');
    assert.equal(await vscode.workspace.applyEdit(edit), true);
    await frame.locator('h2', { hasText: 'تغییر ذخیره‌نشده' }).waitFor();
    frame = await previewFrame(browser, 'rtl');
    await check(frame, 'rtl');
    assert.equal(await fs.readFile(file, 'utf8'), original, 'Live preview must not save unsaved edits');
    // The native custom-preview form is supported too, not only the side preview.
    await vscode.commands.executeCommand('vscode.openWith', document.uri, 'vscode.markdown.preview.editor');
    assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab.input instanceof vscode.TabInputCustom);
    await vscode.commands.executeCommand('rtlMarkdown.toggle');
    await previewFrame(browser, 'ltr');
    assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab.input.viewType, 'vscode.markdown.preview.editor');
    console.log('PASS: native preview RTL/LTR, table order/alignment, code isolation, real Mermaid arrows, live unsaved updates, both native preview tab types.');
    return { renderedPreview: true, previewTables: true, mermaidArrows: true, previewToggleDoesNotEdit: true, livePreview: true };
  } finally { await browser.close(); }
};
