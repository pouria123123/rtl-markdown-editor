import type { Direction } from './protocol';

/** Use VS Code's existing renderer so other Markdown preview extensions still run. */
export interface PreviewMarkdownIt {
  renderer: { render: (...args: unknown[]) => string };
}

export function extendPreview<T extends PreviewMarkdownIt>(markdown: T, direction: () => Direction): T {
  const render = markdown.renderer.render;
  markdown.renderer.render = function (...args: unknown[]): string {
    const html = render.apply(this, args);
    return `<div class="rtl-markdown-preview" dir="${direction()}">${html}</div>\n`;
  };
  return markdown;
}
