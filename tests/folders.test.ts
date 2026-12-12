import test from 'node:test';
import assert from 'node:assert/strict';
import {
  diagramKind, filterFiles, filterFolders, folderAndDescendants, folderCounts, folderOptions, folderPath, sortFiles, sortFolders,
  NO_FILTER, type Folder, type ItemLike,
} from '../src/core/folders.ts';
import type { CanvasElement } from '../src/core/types.ts';

const folder = (id: string, parentId: string | null, name = id, extra: Partial<Folder> = {}): Folder =>
  ({ id, parentId, name, icon: 'folder', color: 'slate', pinned: false, createdAt: 0, updatedAt: 0, ...extra });
const diagram = (diagramType: string) => ({ id: 'e', x: 0, y: 0, w: 1, h: 1, z: 1, type: 'diagram', diagramType, code: '' }) as unknown as CanvasElement;
const file = (id: string, folderId: string | null, extra: Partial<ItemLike> = {}): ItemLike =>
  ({ id, title: id, updatedAt: 0, createdAt: 0, pinned: false, folderId, elements: [], ...extra });

// a > b > c, and d at the top
const tree = [folder('a', null, 'Alpha'), folder('b', 'a', 'Beta'), folder('c', 'b', 'Gamma'), folder('d', null, 'Delta')];

test('folderPath goes from the top level down, and survives loops and missing parents', () => {
  assert.deepEqual(folderPath(tree, 'c').map((f) => f.id), ['a', 'b', 'c']);
  assert.deepEqual(folderPath(tree, null), []);
  assert.deepEqual(folderPath(tree, 'nope'), []);
  const loop = [folder('x', 'y'), folder('y', 'x')];
  assert.equal(folderPath(loop, 'x').length, 2);
});

test('folderAndDescendants and folderOptions keep a folder from being moved into itself', () => {
  assert.deepEqual([...folderAndDescendants(tree, 'a')].sort(), ['a', 'b', 'c']);
  assert.deepEqual(folderOptions(tree, 'b').map((o) => [o.folder.id, o.depth]), [['a', 0], ['d', 0]]);
  assert.deepEqual(folderOptions(tree).map((o) => [o.folder.id, o.depth]), [['a', 0], ['b', 1], ['c', 2], ['d', 0]]);
});

test('folderCounts counts diagrams in subfolders too', () => {
  const counts = folderCounts(tree, [file('1', 'c'), file('2', 'a'), file('3', null), file('4', 'gone')]);
  assert.equal(counts.get('a'), 2);
  assert.equal(counts.get('b'), 1);
  assert.equal(counts.get('c'), 1);
  assert.equal(counts.get('d'), undefined);
});

test('sorting puts pinned items first, then follows the chosen order', () => {
  const fs = [folder('1', null, 'item 10'), folder('2', null, 'item 9'), folder('3', null, 'zed', { pinned: true })];
  assert.deepEqual(sortFolders(fs, 'name').map((f) => f.name), ['zed', 'item 9', 'item 10']);
  assert.deepEqual(sortFolders(fs, 'name-desc').map((f) => f.name), ['zed', 'item 10', 'item 9']);
  const files = [file('old', null, { updatedAt: 1, createdAt: 3 }), file('new', null, { updatedAt: 2, createdAt: 1 })];
  assert.deepEqual(sortFiles(files, 'updated').map((f) => f.id), ['new', 'old']);
  assert.deepEqual(sortFiles(files, 'created').map((f) => f.id), ['old', 'new']);
});

test('diagramKind and the filters', () => {
  assert.equal(diagramKind([]), 'drawing');
  assert.equal(diagramKind([diagram('erd')]), 'erd');
  assert.equal(diagramKind([diagram('erd'), diagram('sequence')]), 'drawing');
  const files = [file('Orders db', null, { elements: [diagram('erd')], pinned: true }), file('Login flow', null, { elements: [diagram('flowchart')] })];
  assert.deepEqual(filterFiles(files, { ...NO_FILTER, query: 'order' }).map((f) => f.id), ['Orders db']);
  assert.deepEqual(filterFiles(files, { ...NO_FILTER, kinds: ['flowchart'] }).map((f) => f.id), ['Login flow']);
  assert.deepEqual(filterFiles(files, { ...NO_FILTER, pinnedOnly: true }).map((f) => f.id), ['Orders db']);
  assert.deepEqual(filterFolders(tree, { ...NO_FILTER, query: 'ta' }).map((f) => f.id), ['b', 'd']);
  assert.deepEqual(filterFolders(tree, { ...NO_FILTER, kinds: ['erd'] }), []);
});
