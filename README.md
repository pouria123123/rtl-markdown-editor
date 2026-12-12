![RTL Markdown Toggle demo](media/demo.gif)
# RTL Markdown Toggle

A local VS Code Markdown source editor for Persian and Arabic, with a reversible **RTL On / RTL Off** button. It uses CodeMirror 6 inside VS Code's supported custom text editor API.

## Use

1. Open a Markdown file in VS Code.
2. Click **RTL: Off** in the status bar, click the direction icon in the editor title, or press **Ctrl+Alt+Shift+R** (**Cmd+Option+Shift+R** on macOS).
3. Use **RTL On / RTL Off** above the document to switch directions.

You can also run **RTL Markdown: Open RTL Markdown Editor** from the Command Palette, or select **Reopen Editor With → RTL Markdown Editor** from the tab menu. To make it your default for Markdown, use **Reopen Editor With → Configure default editor**. Installing this extension does not change your default editor.

The toggle remembers each file's direction in the current VS Code workspace. Turning RTL off uses left-to-right editing in the same editor. **Standard Editor** opens VS Code's normal Markdown editor.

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

- `rtlMarkdown.defaultDirection`: `rtl` or `ltr` for new files.
- `rtlMarkdown.fontFamily`: defaults to `IRANYekan, Vazirmatn, Segoe UI, sans-serif`; fonts must be installed locally.
- `rtlMarkdown.fontSize`: defaults to 18 pixels.
- `rtlMarkdown.lineNumbers`: show/hide line numbers.
- `rtlMarkdown.wordWrap`: wrap long lines visually.

## Install from a VSIX

In VS Code, open Extensions, choose **⋯ → Install from VSIX…**, and select `rtl-markdown-toggle-0.1.0.vsix`.

## Build

Requires Node.js 22 or newer and npm.

```sh
npm ci
npm run check
npm test
npm run package
```

All runtime dependencies are bundled in `dist`. The VSIX does not download editor scripts at runtime. Third-party license texts are included in `dist/THIRD_PARTY_NOTICES.txt`.

Implementation references: [VS Code custom text editors](https://code.visualstudio.com/api/extension-guides/custom-editors), [CodeMirror bidirectional editing](https://codemirror.net/examples/bidi/), and [CodeMirror change synchronization](https://codemirror.net/examples/collab/).
