const { test } = require('node:test');
const assert = require('node:assert/strict');
const MarkdownIt = require('markdown-it');
const { extendPreview } = require('../dist/preview.cjs');

const text = '# یادداشت فارسی\n\n| معیار | مقدار |\n| --- | ---: |\n| زمان | 20 ms |\n\n`API -> DB`\n\n```mermaid\nflowchart LR\n  A --> B\n```\n';

test('preview renders Markdown tables and keeps the original content intact', () => {
  const md = new MarkdownIt();
  const original = md.render(text);
  extendPreview(md, () => 'rtl');
  assert.equal(md.render(text), `<div class="rtl-markdown-preview" dir="rtl">${original}</div>\n`);
  assert.match(md.render(text), /<table>/);
  assert.match(md.render(text), /<th style="text-align:right">مقدار<\/th>/);
});

test('preview direction is read on each render without changing source text', () => {
  let direction = 'rtl';
  const md = extendPreview(new MarkdownIt(), () => direction);
  assert.match(md.render(text), /dir="rtl"/);
  direction = 'ltr';
  assert.match(md.render(text), /dir="ltr"/);
  assert.equal(text.includes('A --> B'), true);
});

test('existing Mermaid renderer hooks remain in control of fenced diagrams', () => {
  const md = extendPreview(new MarkdownIt(), () => 'rtl');
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, index, options, env, renderer) => tokens[index].info.trim() === 'mermaid'
    ? '<div class="mermaid">diagram supplied by Mermaid</div>\n'
    : fence(tokens, index, options, env, renderer);
  assert.match(md.render(text), /<div class="mermaid">diagram supplied by Mermaid<\/div>/);
  assert.doesNotMatch(md.render(text), /language-mermaid/);
});
