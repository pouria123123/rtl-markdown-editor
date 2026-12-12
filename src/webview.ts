import { Compartment, EditorState, StateField, type Extension } from '@codemirror/state';
import { Decoration, Direction as BidiDirection, EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine, type DecorationSet } from '@codemirror/view';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownKeymap } from '@codemirror/lang-markdown';
import { bracketMatching, HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { collab, getSyncedVersion, receiveUpdates, sendableUpdates } from '@codemirror/collab';
import { ChangeSet } from '@codemirror/state';
import type { ClientMessage, Direction, HostMessage, Settings } from './protocol';

type SavedState = { draft?: string; pending?: boolean; recoveryDraft?: string; cursor?: number };
declare function acquireVsCodeApi(): { postMessage(message: ClientMessage): void; setState(state: SavedState): void; getState(): SavedState | undefined };
const vscode = acquireVsCodeApi();
const restored = vscode.getState();
const toggle = document.querySelector<HTMLButtonElement>('#direction')!;
const hint = document.querySelector<HTMLElement>('#direction-hint')!;
const sync = document.querySelector<HTMLElement>('#sync')!;
const notice = document.querySelector<HTMLElement>('#notice')!;
const noticeText = document.querySelector<HTMLElement>('#notice-text')!;
const retry = document.querySelector<HTMLButtonElement>('#retry')!;
const recover = document.querySelector<HTMLButtonElement>('#recover')!;
const directionSlot = new Compartment(), settingsSlot = new Compartment();
let view: EditorView | undefined;
let direction: Direction = 'rtl';
let inFlight = false, actionInFlight = false, blocked = false;
let recoveryDraft: string | undefined;
const actions: Array<'save' | 'undo' | 'redo' | 'standard' | 'preview'> = [];
const highlighting = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '700', color: 'var(--vscode-editor-foreground)' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--vscode-textLink-foreground, #3794ff)', textDecoration: 'underline' },
  { tag: tags.monospace, color: 'var(--vscode-textPreformat-foreground, #ce9178)' },
  { tag: [tags.processingInstruction, tags.meta, tags.punctuation], color: 'var(--vscode-descriptionForeground, #aaa)' },
  { tag: tags.quote, color: 'var(--vscode-descriptionForeground, #aaa)' }
]);

function codeDecorations(state: EditorState): DecorationSet {
  const decorations: Array<ReturnType<Decoration['range']>> = [];
  syntaxTree(state).iterate({ enter(node) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') {
      const start = state.doc.lineAt(node.from).number, end = state.doc.lineAt(node.to).number;
      for (let n = start; n <= end; n++) decorations.push(Decoration.line({ attributes: { class: 'rtl-code-line', dir: 'ltr' } }).range(state.doc.line(n).from));
      return false;
    }
    if (node.name === 'InlineCode' || node.name === 'URL' || node.name === 'Autolink') {
      decorations.push(Decoration.mark({ class: 'rtl-inline-code', attributes: { dir: 'ltr' }, bidiIsolate: BidiDirection.LTR }).range(node.from, node.to));
      return false;
    }
  } });
  return Decoration.set(decorations, true);
}

const codeDirections = StateField.define<DecorationSet>({
  create: codeDecorations,
  update(value, transaction) {
    return transaction.docChanged || syntaxTree(transaction.state) !== syntaxTree(transaction.startState)
      ? codeDecorations(transaction.state) : value;
  },
  provide: field => [EditorView.decorations.from(field), EditorView.bidiIsolatedRanges.from(field)]
});

function directionExtension(dir: Direction): Extension {
  return [
    EditorView.contentAttributes.of({ dir, lang: 'fa', 'aria-label': 'Markdown source editor' }),
    EditorView.theme({ '&': { direction: dir }, '.cm-scroller': { direction: dir }, '.cm-content': { direction: dir, textAlign: dir === 'rtl' ? 'right' : 'left' } })
  ];
}

function settingsExtension(settings: Settings): Extension {
  document.documentElement.style.setProperty('--prose-font', settings.fontFamily);
  document.documentElement.style.setProperty('--prose-size', `${settings.fontSize}px`);
  document.documentElement.style.setProperty('--code-font', settings.codeFont);
  return [settings.lineNumbers ? lineNumbers() : [], settings.wordWrap ? EditorView.lineWrapping : []];
}

function persist(): void {
  if (!view) return;
  vscode.setState({ draft: view.state.doc.toString(), pending: sendableUpdates(view.state).length > 0, cursor: view.state.selection.main.head, recoveryDraft });
}

function pump(): void {
  if (!view || blocked || inFlight || actionInFlight) return;
  const updates = sendableUpdates(view.state);
  if (updates.length) {
    inFlight = true;
    sync.textContent = 'Syncing…';
    vscode.postMessage({ type: 'push', version: getSyncedVersion(view.state), updates: updates.map(u => ({ clientID: u.clientID, changes: u.changes.toJSON() })) });
  } else {
    sync.textContent = 'Ready';
    const action = actions.shift();
    if (action) { actionInFlight = true; vscode.postMessage({ type: 'action', action }); }
  }
}

function queueAction(action: 'save' | 'undo' | 'redo' | 'standard' | 'preview'): boolean {
  actions.push(action); pump(); return true;
}

function setDirection(next: Direction): void {
  direction = next;
  toggle.textContent = next === 'rtl' ? 'RTL On' : 'RTL Off';
  toggle.setAttribute('aria-pressed', String(next === 'rtl'));
  toggle.title = next === 'rtl' ? 'Turn right-to-left editing off' : 'Turn right-to-left editing on';
  hint.textContent = next === 'rtl' ? 'Right to left' : 'Left to right';
  view?.dispatch({ effects: directionSlot.reconfigure(directionExtension(next)) });
}

function toggleDirection(): boolean {
  const next = direction === 'rtl' ? 'ltr' : 'rtl';
  setDirection(next);
  vscode.postMessage({ type: 'direction', direction: next });
  view?.focus();
  return true;
}

toggle.addEventListener('click', toggleDirection);
document.querySelector('#standard')!.addEventListener('click', () => queueAction('standard'));
document.querySelector('#preview')!.addEventListener('click', () => queueAction('preview'));
retry.addEventListener('click', () => { blocked = false; notice.hidden = true; retry.hidden = true; pump(); });
recover.addEventListener('click', () => {
  if (!view || recoveryDraft === undefined) return;
  const draft = recoveryDraft; recoveryDraft = undefined;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: draft }, selection: { anchor: Math.min(restored?.cursor ?? 0, draft.length) } });
  notice.hidden = true; recover.hidden = true; persist(); view.focus();
});

window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
  const message = event.data;
  if (!message || typeof message !== 'object') return;
  try {
    if (message.type === 'init') {
      if (view) return;
      direction = message.direction;
      recoveryDraft = restored?.recoveryDraft ?? (restored?.pending && restored.draft !== message.text ? restored.draft : undefined);
      view = new EditorView({
        parent: document.querySelector('#editor')!,
        state: EditorState.create({
          doc: message.text,
          selection: { anchor: Math.min(restored?.cursor ?? 0, message.text.length) },
          extensions: [
            markdown(), syntaxHighlighting(highlighting), codeDirections,
            collab({ startVersion: message.version, clientID: message.clientID }),
            directionSlot.of(directionExtension(direction)), settingsSlot.of(settingsExtension(message.settings)),
            EditorView.perLineTextDirection.of(true), drawSelection(), highlightActiveLine(), bracketMatching(),
            search({ top: true }), highlightSelectionMatches(), EditorState.allowMultipleSelections.of(true),
            keymap.of([
              { key: 'Mod-z', run: () => queueAction('undo'), shift: () => queueAction('redo') },
              { key: 'Ctrl-y', run: () => queueAction('redo') },
              { key: 'Mod-s', run: () => queueAction('save') },
              { key: 'Mod-Alt-Shift-r', run: toggleDirection },
              ...markdownKeymap, ...searchKeymap, ...defaultKeymap, indentWithTab
            ]),
            EditorView.updateListener.of(update => {
              if (update.docChanged || update.selectionSet) persist();
              if (update.docChanged) pump();
            }),
            EditorView.theme({
              '&': { height: '100%', color: 'var(--vscode-editor-foreground)', backgroundColor: 'var(--vscode-editor-background)' },
              '.cm-scroller': { fontFamily: 'var(--prose-font)', fontSize: 'var(--prose-size)', lineHeight: '1.85', overflow: 'auto' },
              '.cm-content': { padding: '22px 0 90px', caretColor: 'var(--vscode-editorCursor-foreground)' },
              '.cm-line': { paddingInline: '24px' },
              '.cm-gutters': { backgroundColor: 'var(--vscode-editor-background)', color: 'var(--vscode-editorLineNumber-foreground)', borderColor: 'var(--vscode-editorGroup-border)', direction: 'ltr', fontFamily: 'var(--code-font)', fontSize: '12px' },
              '.cm-activeLine': { backgroundColor: 'var(--vscode-editor-lineHighlightBackground, transparent)' },
              '.cm-cursor': { borderLeftColor: 'var(--vscode-editorCursor-foreground)' },
              '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--vscode-editor-selectionBackground)' },
              '.cm-panels': { backgroundColor: 'var(--vscode-editorWidget-background)', color: 'var(--vscode-editorWidget-foreground)', direction: 'ltr' },
              '.cm-searchMatch': { backgroundColor: 'var(--vscode-editor-findMatchHighlightBackground)', outline: '1px solid var(--vscode-editor-findMatchBorder, transparent)' },
              '.cm-searchMatch-selected': { backgroundColor: 'var(--vscode-editor-findMatchBackground)' }
            }),
            EditorView.exceptionSink.of(error => console.error('RTL Markdown editor:', error))
          ]
        })
      });
      setDirection(direction);
      if (recoveryDraft !== undefined) {
        noticeText.textContent = 'An unsynced draft from this editor is available.';
        notice.hidden = false; recover.hidden = false;
      }
      persist(); view.focus(); pump();
    } else if (message.type === 'updates' && view) {
      const current = getSyncedVersion(view.state);
      if (message.fromVersion > current) { vscode.postMessage({ type: 'pull', version: current }); return; }
      const updates = message.updates.slice(Math.max(0, current - message.fromVersion));
      if (updates.length) view.dispatch(receiveUpdates(view.state, updates.map(u => ({ clientID: u.clientID, changes: ChangeSet.fromJSON(u.changes) }))));
      persist(); pump();
    } else if (message.type === 'pushed') {
      inFlight = false; persist(); pump();
    } else if (message.type === 'actionDone') {
      actionInFlight = false; pump();
    } else if (message.type === 'direction') {
      setDirection(message.direction);
    } else if (message.type === 'settings' && view) {
      view.dispatch({ effects: settingsSlot.reconfigure(settingsExtension(message.settings)) });
    } else if (message.type === 'error') {
      blocked = true; inFlight = false; actionInFlight = false; actions.length = 0;
      sync.textContent = 'Unsynced';
      noticeText.textContent = message.message;
      notice.hidden = false; retry.hidden = false; persist();
    }
  } catch (error) {
    blocked = true;
    sync.textContent = 'Unsynced'; notice.hidden = false;
    noticeText.textContent = 'The editor could not sync. Your local draft is retained. Open Standard Editor to inspect the file, or reload this tab to recover the draft.';
    persist(); console.error(error);
  }
});

vscode.postMessage({ type: 'ready' });
