# Changelog

## 0.2.0

- Add RTL/LTR support to VS Code's rendered Markdown preview, including tables and lists.
- Add a Preview button and Ctrl+Shift+V shortcut to the RTL source editor.
- Make the existing direction shortcut and status-bar toggle work while a native Markdown preview is active.
- Remember preview direction per workspace while retaining source direction per file.
- Preserve explicit table alignment and isolate code, math and Mermaid diagrams from RTL layout.
- Use VS Code's native preview pipeline, including its built-in Mermaid renderer on supported versions.

## 0.1.0

- Initial Persian/Arabic Markdown source editor with an RTL/LTR toggle and left-to-right code blocks.
