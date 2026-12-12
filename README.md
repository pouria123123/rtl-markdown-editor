![RTL Markdown Toggle demo](media/demo.gif)
# RTL Markdown Toggle

A VS Code Markdown editor and rendered RTL preview for Persian and Arabic, with reversible **RTL On / RTL Off** controls. The source editor uses CodeMirror 6. The rendered view extends VS Code's native Markdown preview, so tables and Mermaid flowcharts can appear as rendered content.

## Use

1. Open a Markdown file in VS Code.
2. Click **RTL: Off** in the status bar, click the direction icon in the editor title, or press **Ctrl+Alt+Shift+R** (**Cmd+Option+Shift+R** on macOS).
3. Use **RTL On / RTL Off** above the document to switch directions.

You can also run **RTL Markdown: Open RTL Markdown Editor** from the Command Palette, or select **Reopen Editor With → RTL Markdown Editor** from the tab menu. To make it your default for Markdown, use **Reopen Editor With → Configure default editor**. Installing this extension does not change your default editor.

The toggle remembers each file's direction in the current VS Code workspace. Turning RTL off uses left-to-right editing in the same editor. **Standard Editor** opens VS Code's normal Markdown editor.

## Rendered preview

Click **Preview** in the RTL editor, or press **Ctrl+Shift+V** (**Cmd+Shift+V** on macOS), to open a live rendered preview beside the source. From VS Code's standard Markdown editor, its normal preview command works too.

While a native Markdown preview is active, click **RTL Preview: On / Off** in the status bar, use the direction icon, or press **Ctrl+Alt+Shift+R** (**Cmd+Option+Shift+R** on macOS). You can also run **RTL Markdown: Toggle Preview RTL On / Off** from the Command Palette.

- Preview direction is remembered for the workspace and applies to its native Markdown previews. Source-editor direction stays independent and is remembered per file.
- Persian/Arabic prose, lists and table column order follow the selected direction. Explicit table column alignment is preserved.
- Code, inline code, formulas and Mermaid diagrams remain left-to-right. Turning RTL on does not mirror a flowchart's arrows.
- The preview updates as you edit, including unsaved edits. Opening it does not save or rewrite the file.
- The extension uses the native Markdown renderer and preserves other preview extensions. It does not execute Markdown as code.

VS Code **1.121 and newer** includes **Mermaid Markdown Features**. Keep that built-in extension enabled to render fenced Mermaid blocks. Older VS Code versions need a compatible Mermaid preview extension. This extension does not install a second Mermaid renderer.

For example:

````markdown
| شاخص | مقدار |
| --- | ---: |
| زمان پاسخ | 20 ms |

```mermaid
flowchart LR
  client["مرورگر"] --> server["سرور"]
```
````

## Editing

- This edits the Markdown source, including headings, lists, and links.
- Persian/Arabic prose aligns right in RTL mode. Code blocks remain left-to-right in both modes. Inline code and URLs are isolated to keep their punctuation together.
- Switching direction does not insert Unicode direction markers or rewrite the file.
- Normal Save, Undo, Redo, selection, clipboard, and Find shortcuts are available. Saving uses VS Code's text document, encoding, and line endings.
- Changes from another split editor or an external update are synchronized. An unsynced draft is retained in the webview state for recovery after a tab reload.
- The editor follows the current VS Code theme. It works offline and has no telemetry.

This is a custom source editor. VS Code extensions that specifically require the native Monaco editor (for example, some inline-completion or Vim-mode extensions) may not operate inside it. Use **Standard Editor** when you need those features.

## Settings

Search Settings for **RTL Markdown**:

- `rtlMarkdown.defaultDirection`: `rtl` or `ltr` as the initial source and preview direction, before a choice is remembered.
- `rtlMarkdown.fontFamily`: defaults to `IRANYekan, Vazirmatn, Segoe UI, sans-serif`; fonts must be installed locally.
- `rtlMarkdown.fontSize`: defaults to 18 pixels.
- `rtlMarkdown.lineNumbers`: show/hide line numbers.
- `rtlMarkdown.wordWrap`: wrap long lines visually.

## Install from a VSIX

In VS Code, open Extensions, choose **⋯ → Install from VSIX…**, and select the packaged `.vsix` file.

## Build

Requires Node.js 22 or newer and npm.

```sh
npm ci
npm run check
npm test
npm run test:browser
npm run test:vscode
npm run package
```

All runtime dependencies are bundled in `dist`. The VSIX does not download editor scripts at runtime. Third-party license texts are included in `dist/THIRD_PARTY_NOTICES.txt`.

The VS Code integration test uses a local VS Code installation, Weston, Chromium's debugging protocol and Playwright to check the actual rendered preview, table order, RTL/LTR switching, live updates and Mermaid arrows.

Implementation references: [VS Code custom text editors](https://code.visualstudio.com/api/extension-guides/custom-editors), [Markdown preview extensions](https://code.visualstudio.com/api/extension-guides/markdown-extension), [built-in Mermaid support](https://code.visualstudio.com/updates/v1_121/#_mermaid-diagrams-in-markdown-preview-and-notebooks), [CodeMirror bidirectional editing](https://codemirror.net/examples/bidi/), and [CodeMirror change synchronization](https://codemirror.net/examples/collab/).
