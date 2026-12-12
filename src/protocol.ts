export type Direction = 'rtl' | 'ltr';
export type WireUpdate = { clientID: string; changes: unknown };
export type Settings = { fontFamily: string; fontSize: number; lineNumbers: boolean; wordWrap: boolean; codeFont: string };
export type ClientMessage =
  | { type: 'ready' }
  | { type: 'push'; version: number; updates: WireUpdate[] }
  | { type: 'pull'; version: number }
  | { type: 'direction'; direction: Direction }
  | { type: 'action'; action: 'save' | 'undo' | 'redo' | 'standard' | 'preview' };
export type HostMessage =
  | { type: 'init'; text: string; version: number; clientID: string; direction: Direction; settings: Settings }
  | { type: 'updates'; fromVersion: number; updates: WireUpdate[] }
  | { type: 'pushed' }
  | { type: 'actionDone' }
  | { type: 'direction'; direction: Direction }
  | { type: 'settings'; settings: Settings }
  | { type: 'error'; message: string };
