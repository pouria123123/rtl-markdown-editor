import { ChangeSet, Text } from '@codemirror/state';
import { rebaseUpdates, type Update } from '@codemirror/collab';
import type { WireUpdate } from './protocol';

export function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

export function wire(updates: readonly Update[]): WireUpdate[] {
  return updates.map(u => ({ clientID: u.clientID, changes: u.changes.toJSON() }));
}

export function minimalChange(before: Text, after: string): ChangeSet {
  const old = before.toString(), next = normalizeText(after);
  let from = 0, endOld = old.length, endNext = next.length;
  while (from < endOld && from < endNext && old[from] === next[from]) from++;
  // Keep UTF-16 surrogate pairs together, including changes between emoji.
  if (from && from < old.length && /[\uDC00-\uDFFF]/.test(old[from])) from--;
  while (endOld > from && endNext > from && old[endOld - 1] === next[endNext - 1]) { endOld--; endNext--; }
  if (endOld < old.length && /[\uDC00-\uDFFF]/.test(old[endOld])) { endOld++; endNext++; }
  return ChangeSet.of({ from, to: endOld, insert: next.slice(from, endNext) }, before.length);
}

export class Authority {
  doc: Text;
  readonly updates: Update[] = [];
  constructor(text: string) { this.doc = Text.of(normalizeText(text).split('\n')); }
  get version(): number { return this.updates.length; }
  since(version: number): Update[] {
    if (!Number.isInteger(version) || version < 0 || version > this.version) throw new Error('Invalid document version');
    return this.updates.slice(version);
  }
  rebase(version: number, incoming: WireUpdate[], clientID: string): readonly Update[] {
    if (!Array.isArray(incoming) || incoming.length > 10000) throw new Error('Invalid edit batch');
    const over = this.since(version);
    const updates = incoming.map(u => ({ clientID, changes: ChangeSet.fromJSON(u.changes) }));
    return over.length ? rebaseUpdates(updates, over) : updates;
  }
  record(changes: ChangeSet, clientID: string): Update {
    this.doc = changes.apply(this.doc);
    const update = { clientID, changes };
    this.updates.push(update);
    return update;
  }
}
