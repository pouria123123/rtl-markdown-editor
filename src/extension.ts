import * as vscode from 'vscode';
import { randomBytes, randomUUID } from 'node:crypto';
import { ChangeSet, type Text } from '@codemirror/state';
import { rebaseUpdates } from '@codemirror/collab';
import { Authority, minimalChange, normalizeText, wire } from './sync-core';
import type { ClientMessage, Direction, HostMessage, Settings } from './protocol';
import { extendPreview, type PreviewMarkdownIt } from './preview';

const VIEW_TYPE = 'rtlMarkdown.editor';
type Client = { panel: vscode.WebviewPanel; id: string; ready: boolean };

function send(client: Client, message: HostMessage): void {
  if (client.ready) void client.panel.webview.postMessage(message);
}

function position(doc: Text, offset: number): vscode.Position {
  const line = doc.lineAt(offset);
  return new vscode.Position(line.number - 1, offset - line.from);
}

class Session implements vscode.Disposable {
  readonly authority: Authority;
  readonly clients = new Set<Client>();
  private queue: Promise<void> = Promise.resolve();
  private expected?: { after: string; clientID: string };
  private readonly subscription: vscode.Disposable;

  constructor(readonly document: vscode.TextDocument) {
    this.authority = new Authority(document.getText());
    this.subscription = vscode.workspace.onDidChangeTextDocument(event => {
      if (event.document.uri.toString() === document.uri.toString()) this.syncDocument(event);
    });
  }

  enqueue(client: Client, operation: () => Promise<void>): void {
    this.queue = this.queue.then(operation).catch(error => {
      this.expected = undefined;
      send(client, { type: 'error', message: error instanceof Error ? error.message : 'Unable to update the document.' });
    });
  }

  syncDocument(event?: vscode.TextDocumentChangeEvent): void {
    const text = normalizeText(this.document.getText());
    if (text === this.authority.doc.toString()) return;
    let changes: ChangeSet;
    try {
      const specs = event?.contentChanges.map(change => ({
        from: this.authority.doc.line(change.range.start.line + 1).from + change.range.start.character,
        to: this.authority.doc.line(change.range.end.line + 1).from + change.range.end.character,
        insert: normalizeText(change.text)
      }));
      changes = specs?.length ? ChangeSet.of(specs, this.authority.doc.length) : minimalChange(this.authority.doc, text);
      if (changes.apply(this.authority.doc).toString() !== text) changes = minimalChange(this.authority.doc, text);
    } catch { changes = minimalChange(this.authority.doc, text); }
    const origin = this.expected?.after === text ? this.expected.clientID : 'vscode-external';
    const fromVersion = this.authority.version;
    const update = this.authority.record(changes, origin);
    for (const client of this.clients) send(client, { type: 'updates', fromVersion, updates: wire([update]) });
  }

  async push(client: Client, message: Extract<ClientMessage, { type: 'push' }>): Promise<void> {
    let updates = this.authority.rebase(message.version, message.updates, client.id);
    let basedOn = this.authority.version;
    while (updates.length) {
      if (this.authority.version !== basedOn) updates = rebaseUpdates(updates, this.authority.since(basedOn));
      const [update, ...remaining] = updates;
      if (!update) break;
      const before = this.authority.doc;
      const startVersion = this.authority.version;
      let acceptedVersion: number;
      const after = update.changes.apply(before).toString();
      if (after === before.toString()) {
        const fromVersion = this.authority.version;
        const accepted = this.authority.record(update.changes, client.id);
        acceptedVersion = this.authority.version;
        for (const peer of this.clients) send(peer, { type: 'updates', fromVersion, updates: wire([accepted]) });
      } else {
        const edit = new vscode.WorkspaceEdit();
        const eol = this.document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
        update.changes.iterChanges((from, to, _newFrom, _newTo, insert) => {
          edit.replace(this.document.uri, new vscode.Range(position(before, from), position(before, to)), insert.sliceString(0, insert.length, eol));
        });
        this.expected = { after, clientID: client.id };
        try {
          if (!await vscode.workspace.applyEdit(edit)) throw new Error('VS Code could not apply the edit. Your unsynced draft remains in the editor.');
          this.syncDocument();
          const ownIndex = this.authority.since(startVersion).findIndex(item => item.clientID === client.id);
          if (ownIndex < 0) throw new Error('The file changed while applying this edit. Your local draft is retained; inspect the file before retrying.');
          acceptedVersion = startVersion + ownIndex + 1;
        } finally { this.expected = undefined; }
      }
      basedOn = this.authority.version;
      updates = rebaseUpdates(remaining, this.authority.since(acceptedVersion));
    }
    send(client, { type: 'updates', fromVersion: message.version, updates: wire(this.authority.since(message.version)) });
    send(client, { type: 'pushed' });
  }

  dispose(): void { this.subscription.dispose(); }
}

class MarkdownProvider implements vscode.CustomTextEditorProvider, vscode.Disposable {
  private readonly sessions = new Map<string, Session>();
  private readonly directions: Record<string, Direction>;
  private readonly status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  private readonly subscriptions: vscode.Disposable[] = [];
  private previewMode: Direction | undefined;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.directions = context.workspaceState.get('directions', {});
    this.previewMode = context.workspaceState.get<Direction>('previewDirection');
    this.status.command = 'rtlMarkdown.toggle';
    this.status.name = 'Markdown text direction';
    this.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor(() => this.refreshStatus()),
      vscode.window.tabGroups.onDidChangeTabs(() => this.refreshStatus()),
      vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration('rtlMarkdown') || event.affectsConfiguration('editor.fontFamily')) {
          for (const session of this.sessions.values()) for (const client of session.clients) send(client, { type: 'settings', settings: this.settings(session.document.uri) });
          void vscode.commands.executeCommand('markdown.preview.refresh');
          this.refreshStatus();
        }
      })
    );
    this.refreshStatus();
  }

  private current(): { uri: vscode.Uri; custom: boolean } | undefined {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (input instanceof vscode.TabInputCustom && input.viewType === VIEW_TYPE) return { uri: input.uri, custom: true };
    const editor = vscode.window.activeTextEditor;
    if (editor?.document.languageId === 'markdown' && input instanceof vscode.TabInputText) return { uri: editor.document.uri, custom: false };
    return undefined;
  }

  private previewActive(): boolean {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    return input instanceof vscode.TabInputCustom && input.viewType === 'vscode.markdown.preview.editor'
      || input instanceof vscode.TabInputWebview && (input.viewType === 'markdown.preview' || input.viewType.endsWith('-markdown.preview'));
  }

  previewDirection(): Direction {
    if (this.previewMode === 'rtl' || this.previewMode === 'ltr') return this.previewMode;
    return vscode.workspace.getConfiguration('rtlMarkdown').get<Direction>('defaultDirection', 'rtl');
  }

  async togglePreview(): Promise<void> {
    this.previewMode = this.previewDirection() === 'rtl' ? 'ltr' : 'rtl';
    this.refreshStatus();
    await this.context.workspaceState.update('previewDirection', this.previewMode);
    await vscode.commands.executeCommand('markdown.preview.refresh');
  }

  async preview(resource?: vscode.Uri): Promise<void> {
    const uri = resource instanceof vscode.Uri ? resource : this.current()?.uri;
    if (!uri) { void vscode.window.showInformationMessage('Open a Markdown file first.'); return; }
    await vscode.commands.executeCommand('markdown.showPreviewToSide', uri, { locked: true });
    this.refreshStatus();
  }

  private direction(uri: vscode.Uri): Direction {
    const saved = this.directions[uri.toString()];
    return saved === 'rtl' || saved === 'ltr' ? saved : vscode.workspace.getConfiguration('rtlMarkdown', uri).get<Direction>('defaultDirection', 'rtl');
  }

  private settings(uri: vscode.Uri): Settings {
    const config = vscode.workspace.getConfiguration('rtlMarkdown', uri);
    return {
      fontFamily: config.get('fontFamily', 'IRANYekan, Vazirmatn, Segoe UI, sans-serif'),
      fontSize: config.get('fontSize', 18), lineNumbers: config.get('lineNumbers', true), wordWrap: config.get('wordWrap', true),
      codeFont: vscode.workspace.getConfiguration('editor', uri).get('fontFamily', 'monospace')
    };
  }

  private setDirection(uri: vscode.Uri, direction: Direction): void {
    this.directions[uri.toString()] = direction;
    void this.context.workspaceState.update('directions', { ...this.directions });
    for (const client of this.sessions.get(uri.toString())?.clients ?? []) send(client, { type: 'direction', direction });
    this.refreshStatus();
  }

  refreshStatus(): void {
    if (this.previewActive()) {
      const rtl = this.previewDirection() === 'rtl';
      this.status.text = `${rtl ? '$(text-direction-rtl)' : '$(text-direction-ltr)'} RTL Preview: ${rtl ? 'On' : 'Off'}`;
      this.status.tooltip = 'Toggle RTL for rendered Markdown previews in this workspace (Ctrl+Alt+Shift+R)';
      this.status.accessibilityInformation = { label: `Markdown preview right-to-left mode ${rtl ? 'on' : 'off'}. Click to toggle.` };
      this.status.show();
      return;
    }
    const current = this.current();
    if (!current) { this.status.hide(); return; }
    const rtl = current.custom && this.direction(current.uri) === 'rtl';
    this.status.text = `${rtl ? '$(text-direction-rtl)' : '$(text-direction-ltr)'} RTL: ${rtl ? 'On' : 'Off'}`;
    this.status.tooltip = `${rtl ? 'Turn RTL off' : 'Turn RTL on'} for Markdown (Ctrl+Alt+Shift+R)`;
    this.status.accessibilityInformation = { label: `Markdown right-to-left mode ${rtl ? 'on' : 'off'}. Click to toggle.` };
    this.status.show();
  }

  async open(resource?: vscode.Uri, toggle = false): Promise<void> {
    if (toggle && this.previewActive()) { await this.togglePreview(); return; }
    const current = this.current();
    const uri = resource instanceof vscode.Uri ? resource : current?.uri;
    if (!uri) { void vscode.window.showInformationMessage('Open a Markdown file first.'); return; }
    if (toggle && current?.custom && uri.toString() === current.uri.toString()) {
      this.setDirection(uri, this.direction(uri) === 'rtl' ? 'ltr' : 'rtl');
      return;
    }
    if (toggle) this.setDirection(uri, 'rtl');
    await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE, { preview: false });
    this.refreshStatus();
  }

  async standard(): Promise<void> {
    const current = this.current();
    if (!current) return;
    const session = this.sessions.get(current.uri.toString());
    const active = [...session?.clients ?? []].find(c => c.panel.active);
    if (active) send(active, { type: 'actionDone' });
    await vscode.commands.executeCommand('vscode.openWith', current.uri, 'default', { preview: false });
  }

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const key = document.uri.toString();
    let session = this.sessions.get(key);
    if (!session) { session = new Session(document); this.sessions.set(key, session); }
    const client: Client = { panel, id: randomUUID(), ready: false };
    session.clients.add(client);
    const localSession = session;
    const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist');
    panel.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    panel.webview.html = this.html(panel.webview, dist);
    const onMessage = panel.webview.onDidReceiveMessage((message: ClientMessage) => {
      if (!message || typeof message !== 'object') return;
      switch (message.type) {
        case 'ready':
          client.ready = true;
          localSession.syncDocument();
          send(client, { type: 'init', text: localSession.authority.doc.toString(), version: localSession.authority.version, clientID: client.id, direction: this.direction(document.uri), settings: this.settings(document.uri) });
          break;
        case 'push': localSession.enqueue(client, () => localSession.push(client, message)); break;
        case 'pull':
          localSession.enqueue(client, async () => { send(client, { type: 'updates', fromVersion: message.version, updates: wire(localSession.authority.since(message.version)) }); });
          break;
        case 'direction':
          if (message.direction === 'rtl' || message.direction === 'ltr') this.setDirection(document.uri, message.direction);
          break;
        case 'action':
          localSession.enqueue(client, async () => {
            if (message.action === 'save') {
              if (!await document.save()) throw new Error('The file was not saved. Your text remains open in VS Code.');
            } else if (message.action === 'undo' || message.action === 'redo') {
              await vscode.commands.executeCommand(message.action);
              localSession.syncDocument();
            } else if (message.action === 'standard') {
              await vscode.commands.executeCommand('vscode.openWith', document.uri, 'default', { preview: false });
            } else if (message.action === 'preview') {
              await this.preview(document.uri);
            }
            send(client, { type: 'actionDone' });
          });
          break;
      }
    });
    const onState = panel.onDidChangeViewState(() => this.refreshStatus());
    panel.onDidDispose(() => {
      onMessage.dispose(); onState.dispose();
      localSession.clients.delete(client);
      if (!localSession.clients.size) { localSession.dispose(); this.sessions.delete(key); }
      this.refreshStatus();
    });
    this.refreshStatus();
  }

  private html(webview: vscode.Webview, dist: vscode.Uri): string {
    const nonce = randomBytes(18).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js'));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.css'));
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${style}"><title>RTL Markdown Editor</title></head><body>
<header class="toolbar"><span class="title">Markdown</span><button id="direction" type="button" aria-pressed="true" title="Toggle right-to-left editing">RTL On</button><span id="direction-hint">Right to left</span><span class="spacer"></span><span id="sync" role="status" aria-live="polite">Loading…</span><button id="preview" type="button" title="Show rendered Markdown with tables and diagrams">Preview</button><button id="standard" type="button" title="Open this file in VS Code's standard text editor">Standard Editor</button></header>
<div id="notice" role="alert" hidden><span id="notice-text"></span><button id="retry" type="button" hidden>Retry</button><button id="recover" type="button" hidden>Restore draft</button></div>
<main id="editor" aria-label="Markdown source editor"></main><script nonce="${nonce}" src="${script}"></script></body></html>`;
  }

  dispose(): void {
    this.status.dispose();
    for (const sub of this.subscriptions) sub.dispose();
    for (const session of this.sessions.values()) session.dispose();
  }
}

export function activate(context: vscode.ExtensionContext): { extendMarkdownIt: <T extends PreviewMarkdownIt>(markdown: T) => T } {
  const provider = new MarkdownProvider(context);
  context.subscriptions.push(provider,
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, { supportsMultipleEditorsPerDocument: true, webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand('rtlMarkdown.open', (uri?: vscode.Uri) => provider.open(uri)),
    vscode.commands.registerCommand('rtlMarkdown.toggle', (uri?: vscode.Uri) => provider.open(uri, true)),
    vscode.commands.registerCommand('rtlMarkdown.standard', () => provider.standard()),
    vscode.commands.registerCommand('rtlMarkdown.preview', (uri?: vscode.Uri) => provider.preview(uri)),
    vscode.commands.registerCommand('rtlMarkdown.togglePreview', () => provider.togglePreview())
  );
  return { extendMarkdownIt: markdown => extendPreview(markdown, () => provider.previewDirection()) };
}
