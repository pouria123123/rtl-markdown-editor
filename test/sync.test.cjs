const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EditorState, ChangeSet } = require('@codemirror/state');
const { collab, sendableUpdates, getSyncedVersion, receiveUpdates } = require('@codemirror/collab');
const { Authority, minimalChange, normalizeText, wire } = require('../dist/sync-core.cjs');

const peer = (doc, id) => EditorState.create({ doc, extensions: [collab({ clientID: id })] });
const type = (state, from, insert) => state.update({ changes: { from, insert } }).state;
function push(authority, state, id) {
  const updates = authority.rebase(getSyncedVersion(state), wire(sendableUpdates(state)), id);
  for (const update of updates) authority.record(update.changes, id);
}
function pull(authority, state) {
  const updates = wire(authority.since(getSyncedVersion(state))).map(u => ({ clientID: u.clientID, changes: ChangeSet.fromJSON(u.changes) }));
  return updates.length ? state.update(receiveUpdates(state, updates)).state : state;
}

test('concurrent Persian edits converge without overwriting either editor', () => {
  const authority = new Authority('سلام');
  let a = type(peer('سلام', 'a'), 4, ' دنیا');
  let b = type(peer('سلام', 'b'), 0, 'یادداشت: ');
  push(authority, a, 'a'); push(authority, b, 'b');
  a = pull(authority, a); b = pull(authority, b);
  assert.equal(authority.doc.toString(), 'یادداشت: سلام دنیا');
  assert.equal(a.doc.toString(), b.doc.toString());
  assert.equal(a.doc.toString(), authority.doc.toString());
  assert.equal(sendableUpdates(a).length + sendableUpdates(b).length, 0);
});

test('typing during an in-flight update and resubmitting an accepted update does not duplicate text', () => {
  const authority = new Authority('');
  let a = type(peer('', 'a'), 0, 'س');
  push(authority, a, 'a');
  a = type(a, 1, 'لام');
  // The old acknowledgement has not arrived, so this batch still contains its first edit.
  push(authority, a, 'a');
  a = pull(authority, a);
  assert.equal(a.doc.toString(), 'سلام');
  assert.equal(authority.doc.toString(), 'سلام');
  assert.equal(sendableUpdates(a).length, 0);
});

test('external changes rebase across unsent local typing', () => {
  const authority = new Authority('شروع\nپایان');
  let a = type(peer(authority.doc.toString(), 'a'), 4, ' فارسی');
  authority.record(minimalChange(authority.doc, 'شروع\nپایان جدید'), 'vscode-external');
  a = pull(authority, a); push(authority, a, 'a'); a = pull(authority, a);
  assert.equal(a.doc.toString(), 'شروع فارسی\nپایان جدید');
  assert.equal(authority.doc.toString(), a.doc.toString());
});

test('CRLF is normalized for synchronization, preserving line/character coordinates', () => {
  const authority = new Authority('الف\r\nب\r\n');
  assert.equal(normalizeText('الف\r\nب\r\n'), 'الف\nب\n');
  const line = authority.doc.line(2);
  assert.equal(line.from, 4);
  assert.equal(line.text, 'ب');
  const changes = minimalChange(authority.doc, 'الف\r\nب تازه\r\n');
  assert.equal(changes.apply(authority.doc).toString(), 'الف\nب تازه\n');
  let insert;
  changes.iterChanges((_a, _b, _c, _d, text) => { insert = text.sliceString(0, text.length, '\r\n'); });
  assert.equal(insert, ' تازه');
});

test('minimal edits keep emoji surrogate pairs together', () => {
  const authority = new Authority('فارسی 😀 English');
  const changes = minimalChange(authority.doc, 'فارسی 😃 English');
  assert.equal(changes.apply(authority.doc).toString(), 'فارسی 😃 English');
  changes.iterChanges((from, to) => { assert.equal(from, 6); assert.equal(to, 8); });
  assert.equal(minimalChange(authority.doc, authority.doc.toString()).empty, true);
});

test('invalid edit versions fail without changing the document', () => {
  const authority = new Authority('متن');
  assert.throws(() => authority.rebase(-1, [], 'a'), /version/);
  assert.throws(() => authority.since(2), /version/);
  assert.equal(authority.doc.toString(), 'متن');
});
