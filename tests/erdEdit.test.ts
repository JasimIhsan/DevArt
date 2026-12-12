import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDiagram } from '../src/core/dsl.ts';
import {
  dbAddColumn, dbAddRelation, dbAddTable, dbExpandManyToMany, dbMoveColumn, dbRemoveColumn, dbRemoveRelation, dbRemoveTable, dbRenameTable,
  dbReverseRelation, dbSetTableProps, dbUpdateColumn, dbUpdateRelation, formatRelation, setDirective,
} from '../src/core/erdEdit.ts';
import { addNode, removeEdge, removeNode, setNodeProps } from '../src/core/dslEdit.ts';

const base = `users {
  id uuid pk
  email text
}
posts {
  id uuid pk
  author_id uuid -> users.id
  title text
}
posts.author_id > users.id: written by`;
const erd = (c: string) => parseDiagram('erd', c);
const clean = (c: string) => assert.deepEqual(erd(c).issues, [], c);

test('adds a table with a primary key, picking a free name', () => {
  const a = dbAddTable('erd', base, 'users');
  assert.equal(a.id, 'users_2');
  clean(a.code);
  assert.deepEqual(erd(a.code).tables.at(-1)!.columns.map((c) => c.name), ['id']);
  assert.equal(dbAddTable('docdb', '', 'items').code.includes('_id objectId pk'), true);
  assert.equal(addNode('erd', base, 'orders').id, 'orders');
});

test('removing a table drops its relations and the columns that pointed at it', () => {
  const next = dbRemoveTable('erd', base, 'users');
  clean(next);
  const d = erd(next);
  assert.deepEqual(d.tables.map((t) => t.id), ['posts']);
  assert.deepEqual(d.relations, []);
  assert.ok(!next.includes('->'));
  assert.equal(removeNode('erd', base, 'posts').includes('posts'), false);
});

test('renaming a table updates relations and references', () => {
  const next = dbRenameTable('erd', base, 'users', 'people');
  clean(next);
  const d = erd(next);
  assert.deepEqual(d.tables.map((t) => t.id), ['people', 'posts']);
  assert.deepEqual(d.relations.map((r) => [r.from, r.to]), [['posts', 'people']]);
  assert.equal(dbRenameTable('erd', base, 'users', 'posts'), base);
  assert.equal(setNodeProps('erd', base, 'users', { label: 'people' }), next);
  const doc = dbRenameTable('docdb', 'a {\n  b ref(c)[]\n}\nc {\n  _id int pk\n}', 'c', 'cc');
  assert.match(doc, /ref\(cc\)\[\]/);
});

test('table properties are written in the header', () => {
  const next = dbSetTableProps('erd', base, 'users', { icon: 'user', color: 'blue', description: 'People who sign in' });
  assert.match(next, /^users \[icon: user, color: blue, description: "People who sign in"\] \{/);
  assert.equal(erd(next).tables[0].props.color, 'blue');
  const cleared = dbSetTableProps('erd', next, 'users', { color: undefined });
  assert.equal(erd(cleared).tables[0].props.color, undefined);
});

test('adds a relationship of a chosen type', () => {
  const r = dbAddRelation('erd', base, { from: 'users', fromCol: 'id', to: 'posts', toCol: 'id', kind: 'one-to-one' });
  clean(r.code);
  assert.equal(r.index, 1);
  assert.deepEqual(erd(r.code).relations[r.index].fromCard, '1..1');
  const m = dbAddRelation('erd', base, { from: 'users', to: 'posts', kind: 'many-to-many' });
  assert.equal(erd(m.code).relations[m.index].op, '<>');
  assert.equal(formatRelation({ from: 'a', to: 'b', fromCard: '0..1', toCard: '1..*', label: 'x' }), 'a 0..1 -- 1..* b: "x"');
});

test('changing a relationship edits its line; the shorthand on a column gets a line of its own', () => {
  const r = erd(base).relations;
  assert.equal(r.length, 1); // the line and the -> are the same relationship
  const up = dbUpdateRelation('erd', base, 0, { toCard: '0..1', label: 'author' });
  clean(up.code);
  assert.deepEqual(erd(up.code).relations.map((x) => [x.fromCard, x.toCard, x.label]), [['0..*', '0..1', 'author']]);
  const implied = 'a {\n  id int pk\n  b_id int -> b.id\n}\nb {\n  id int pk\n}';
  const m = dbUpdateRelation('erd', implied, 0, { fromCard: '1..1' });
  clean(m.code);
  assert.equal(erd(m.code).relations.length, 1);
  assert.equal(erd(m.code).relations[m.index].fromCard, '1..1');
});

test('reversing swaps the ends and the cardinalities', () => {
  const rev = dbReverseRelation('erd', base, 0);
  clean(rev.code);
  const r = erd(rev.code).relations[rev.index];
  assert.deepEqual([r.from, r.fromCard, r.to, r.toCard], ['users', '1..1', 'posts', '0..*']);
  assert.equal(r.op, '<');
});

test('removing a relationship also removes the column shorthand', () => {
  const next = dbRemoveRelation('erd', base, 0);
  clean(next);
  assert.deepEqual(erd(next).relations, []);
  assert.ok(!next.includes('->'));
  assert.ok(removeEdge('erd', base, 0).length < base.length);
  const doc = 'a {\n  b ref(c)\n}\nc {\n  _id int pk\n}';
  assert.match(dbRemoveRelation('docdb', doc, 0), /b objectId/);
});

test('column edits: add, change, rename with references, move, remove', () => {
  let c = dbAddColumn('erd', base, 'users', { name: 'email', type: 'text', unique: true }).code;
  assert.match(c, /email_2 text unique/);
  c = dbUpdateColumn('erd', c, 'users', 'id', { name: 'uid', type: 'bigint', auto: true });
  clean(c);
  const d = erd(c);
  assert.deepEqual(d.relations.map((r) => [r.toCol]), [['uid']]);
  assert.match(c, /uid bigint pk auto/);
  assert.match(c, /-> users\.uid/);
  const moved = dbMoveColumn('erd', c, 'users', 'email', -1);
  assert.deepEqual(erd(moved).tables[0].columns.map((x) => x.name), ['email', 'uid', 'email_2']);
  const gone = dbRemoveColumn('erd', c, 'users', 'uid');
  assert.deepEqual(erd(gone).relations, []);
  assert.ok(!gone.includes('-> users'));
  clean(gone);
});

test('table-level indexes follow a renamed column and drop a removed one', () => {
  const code = 't {\n  a int\n  b int\n  index (a, b)\n}';
  assert.match(dbUpdateColumn('erd', code, 't', 'a', { name: 'x' }), /index \(x, b\)/);
  assert.match(dbRemoveColumn('erd', code, 't', 'a'), /index \(b\)/);
  assert.ok(!dbRemoveColumn('erd', 't {\n  a int\n  index (a)\n}', 't', 'a').includes('index'));
});

test('document fields: nested columns, containers, and references', () => {
  const code = 'u {\n  _id objectId pk\n  address {\n    city string\n  }\n}\no {\n  u ref(u)\n}';
  const added = dbAddColumn('docdb', code, 'u', { name: 'zip', type: 'string' }, 'address');
  assert.deepEqual(parseDiagram('docdb', added.code).tables[0].columns.map((c) => c.path), ['_id', 'address', 'address.city', 'address.zip']);
  assert.equal(added.path, 'address.zip');
  const renamed = dbUpdateColumn('docdb', added.code, 'u', 'address.city', { name: 'town' });
  assert.ok(parseDiagram('docdb', renamed).tables[0].columns.some((c) => c.path === 'address.town'));
  const removed = dbRemoveColumn('docdb', code, 'u', 'address');
  assert.deepEqual(parseDiagram('docdb', removed).tables[0].columns.map((c) => c.path), ['_id']);
  assert.deepEqual(parseDiagram('docdb', removed).issues, []);
});

test('directives are set after the title and replaced in place', () => {
  const a = setDirective('title X\nt {\n  a int\n}', 'dialect', 'mysql');
  assert.equal(a.split('\n')[1], 'dialect mysql');
  assert.equal(setDirective(a, 'dialect', 'sqlite').split('\n')[1], 'dialect sqlite');
  assert.ok(!setDirective(a, 'dialect').includes('dialect'));
  assert.equal(erd(a).directives.dialect, 'mysql');
});

test('a many-to-many relationship expands into a join table', () => {
  const code = 'a {\n  id uuid pk\n}\nb {\n  id int pk\n}\na.id <> b.id';
  const next = dbExpandManyToMany('erd', code, 0);
  clean(next);
  const d = erd(next);
  assert.deepEqual(d.tables.map((t) => t.id), ['a', 'b', 'a_b']);
  assert.deepEqual(d.tables[2].columns.map((c) => [c.name, c.type, c.pk]), [['a_id', 'uuid', true], ['b_id', 'int', true]]);
  assert.deepEqual(d.relations.map((r) => [r.from, r.to, r.fromCard, r.toCard]), [['a_b', 'a', '0..*', '1..1'], ['a_b', 'b', '0..*', '1..1']]);
});

test('embedded objects can be added, filled, and a table duplicated', async () => {
  const { dbDuplicateTable } = await import('../src/core/erdEdit.ts');
  const a = dbAddColumn('docdb', 'u {\n  _id objectId pk\n}', 'u', { name: 'address' }, undefined, 'object');
  const b = dbAddColumn('docdb', a.code, 'u', { name: 'city', type: 'string' }, 'address');
  const l = dbAddColumn('docdb', b.code, 'u', { name: 'items' }, undefined, 'list');
  const d = parseDiagram('docdb', l.code);
  assert.deepEqual(d.issues, [], l.code);
  assert.deepEqual(d.tables[0].columns.map((c) => [c.path, c.container, c.array]), [['_id', false, false], ['address', true, false], ['address.city', false, false], ['items', true, true]]);
  const dup = dbDuplicateTable('erd', 'a {\n  id int pk\n  b_id int -> b.id\n}\nb {\n  id int pk\n}', 'a');
  assert.equal(dup.id, 'a_copy');
  assert.deepEqual(parseDiagram('erd', dup.code).tables.map((t) => t.id), ['a', 'b', 'a_copy']);
  assert.equal(parseDiagram('erd', dup.code).relations.length, 1);
});

test('dropping a block keeps references to it', async () => {
  const { dbDropBlock } = await import('../src/core/erdEdit.ts');
  const code = 'users {\n  id int pk\n}\nposts {\n  id int pk\n  user_id int -> users.id\n}';
  const next = dbDropBlock('erd', code, 'users');
  assert.ok(!next.includes('users {'));
  assert.match(next, /-> users\.id/);
  assert.deepEqual(parseDiagram('erd', next).relations.map((r) => [r.from, r.to]), [['posts', 'users']]);
});

test('columns can be added from text, several at once, in the code\'s own words', async () => {
  const { dbAddColumnLines } = await import('../src/core/erdEdit.ts');
  const r = dbAddColumnLines('erd', 'users {\n  id uuid pk\n}\nteams {\n  id uuid pk\n}', 'users', 'email varchar(255) unique not null\n\nteam_id uuid -> teams.id\nname\nprice decimal(10, 2) default 0');
  const d = parseDiagram('erd', r.code);
  assert.deepEqual(d.issues, [], r.code);
  assert.deepEqual(r.paths, ['email', 'team_id', 'name', 'price']);
  const cols = d.tables[0].columns;
  assert.deepEqual(cols.map((c) => c.type), ['uuid', 'varchar(255)', 'uuid', 'text', 'decimal(10, 2)']);
  assert.equal(cols[1].unique && cols[1].notNull, true);
  assert.deepEqual(cols[2].ref, { table: 'teams', col: 'id' });
  assert.equal(cols[4].default, '0');
  assert.equal(d.relations.length, 1);
  const doc = dbAddColumnLines('docdb', 'a {\n  _id objectId pk\n}', 'a', 'tags string[]\nowner ref(users)');
  assert.deepEqual(parseDiagram('docdb', doc.code).tables[0].columns.map((c) => c.name), ['_id', 'tags', 'owner']);
  assert.equal(dbAddColumnLines('erd', 'a {\n id int pk\n}', 'a', '   \n').code, 'a {\n id int pk\n}');
});

test('turning a primary key on and off again leaves the column as it was', () => {
  const code = 'a {\n  id uuid pk\n  email text\n  note text default x\n}';
  const on = dbUpdateColumn('erd', code, 'a', 'email', { pk: true });
  assert.match(on, /email text pk/);
  assert.equal(dbUpdateColumn('erd', on, 'a', 'email', { pk: false }), code);
  const withDefault = dbUpdateColumn('erd', dbUpdateColumn('erd', code, 'a', 'note', { pk: true }), 'a', 'note', { pk: false });
  assert.equal(withDefault, code);
  const table = 'a {\n  x int\n  y int\n  pk (x, y)\n}';
  assert.deepEqual(parseDiagram('erd', table).tables[0].columns.map((c) => [c.pk, c.notNull]), [[true, false], [true, false]]);
});

// ---- relationships are between columns ----

const shop = 'users {\n  id uuid pk\n  email text\n}\nposts {\n  id uuid pk\n  title text\n  author text\n}';

test('connecting from a table to a table adds a key column and relates column to column', async () => {
  const { dbConnect } = await import('../src/core/erdEdit.ts');
  const r = dbConnect('erd', shop, { from: 'posts', to: 'users' });
  assert.equal(r.created, 'user_id');
  assert.match(r.note, /Added posts\.user_id and linked it to users\.id/);
  const d = parseDiagram('erd', r.code);
  assert.deepEqual(d.issues, [], r.code);
  assert.deepEqual(d.tables[1].columns.map((c) => [c.name, c.type, c.fk]), [['id', 'uuid', false], ['title', 'text', false], ['author', 'text', false], ['user_id', 'uuid', true]]);
  assert.deepEqual(d.relations.map((x) => [x.from, x.fromCol, x.to, x.toCol, x.fromCard, x.toCard]), [['posts', 'user_id', 'users', 'id', '0..*', '1..1']]);
  assert.equal(r.index, 0);
});

test('a key column made for a link takes the type of the key it points at, and gets a free name', async () => {
  const { dbConnect } = await import('../src/core/erdEdit.ts');
  const r = dbConnect('erd', 'cats {\n  id int pk\n  parent_id int\n}\nowners {\n  id bigint pk\n}', { from: 'cats', to: 'owners' });
  assert.equal(r.created, 'owner_id');
  assert.match(r.code, /owner_id bigint/);
  const self = dbConnect('erd', 'cats {\n  id int pk\n}', { from: 'cats', to: 'cats' });
  assert.equal(self.created, 'parent_id');
  assert.deepEqual(parseDiagram('erd', self.code).relations.map((x) => [x.from, x.fromCol, x.to, x.toCol]), [['cats', 'parent_id', 'cats', 'id']]);
  const twice = dbConnect('erd', r.code, { from: 'cats', to: 'owners' });
  assert.equal(twice.created, 'owner_id_2', 'a second link gets a second column');
});

test('dropping on a column uses it; an existing column becomes the key; the table with no named column means its key', async () => {
  const { dbConnect } = await import('../src/core/erdEdit.ts');
  const r = dbConnect('erd', shop, { from: 'posts', fromCol: 'author', to: 'users', toCol: 'email' });
  assert.equal(r.created, undefined);
  assert.match(r.note, /Linked posts\.author to users\.email/);
  const d = parseDiagram('erd', r.code);
  assert.equal(d.tables[1].columns[2].fk, true, 'the column is marked as a foreign key');
  assert.deepEqual(d.relations.map((x) => [x.fromCol, x.toCol]), [['author', 'email']]);
  const again = dbConnect('erd', r.code, { from: 'posts', fromCol: 'author', to: 'users', toCol: 'email' });
  assert.equal(again.code, r.code, 'the same link twice changes nothing');
  assert.equal(again.index, 0);
  const keyless = dbConnect('erd', 'a {\n}\nb {\n  id int pk\n}', { from: 'b', to: 'a' });
  assert.match(keyless.code, /a \{\n  id uuid pk\n\}/, 'a table with no columns gets a key to point at');
  assert.equal(keyless.created, 'a_id');
});

test('one-to-many is many-to-one from the other end: the key goes on the many side; many-to-many needs no new column', async () => {
  const { dbConnect } = await import('../src/core/erdEdit.ts');
  const r = dbConnect('erd', shop, { from: 'users', to: 'posts', kind: 'one-to-many' });
  assert.equal(r.created, 'user_id');
  assert.match(r.code, /posts \{[^}]*user_id uuid/);
  assert.deepEqual(parseDiagram('erd', r.code).relations.map((x) => [x.from, x.fromCol, x.to, x.toCol]), [['posts', 'user_id', 'users', 'id']]);
  const m = dbConnect('erd', shop, { from: 'users', to: 'posts', kind: 'many-to-many' });
  assert.equal(m.created, undefined);
  assert.deepEqual(parseDiagram('erd', m.code).relations.map((x) => [x.fromCol, x.toCol, x.op]), [['id', 'id', '<>']]);
});

test('documents: a table-to-table link adds a reference field, which draws the column-level line', async () => {
  const { dbConnect } = await import('../src/core/erdEdit.ts');
  const r = dbConnect('docdb', 'users {\n  _id objectId pk\n}\norders {\n  _id objectId pk\n}', { from: 'orders', to: 'users' });
  assert.equal(r.created, 'user');
  assert.match(r.code, /orders \{\n  _id objectId pk\n  user ref\(users\)\n\}/);
  const d = parseDiagram('docdb', r.code);
  assert.deepEqual(d.relations.map((x) => [x.from, x.fromCol, x.to, x.toCol]), [['orders', 'user', 'users', '_id']]);
  assert.equal(r.index, 0);
  assert.equal((r.code.match(/user ref/g) ?? []).length, 1, 'one field, not several');
});

test('references name their target column, so every implied line ends on a column', () => {
  const d = parseDiagram('erd', 'a {\n  id int pk\n}\nb {\n  id int pk\n  a_id int -> a\n}');
  assert.deepEqual(d.relations.map((r) => [r.fromCol, r.toCol]), [['a_id', 'id']]);
});

test('a relationship between whole tables is found by the checks and can be given its columns', async () => {
  const { dbAttachColumns } = await import('../src/core/erdEdit.ts');
  const { validateDb } = await import('../src/core/validate.ts');
  const code = `${shop}\nposts > users: wrote`;
  const found = validateDb(parseDiagram('erd', code)).filter((f) => f.fix === 'connect-columns');
  assert.equal(found.length, 1);
  assert.match(found[0].message, /whole tables/);
  const fixed = dbAttachColumns('erd', code, found[0].relation!);
  const d = parseDiagram('erd', fixed.code);
  assert.deepEqual(d.relations.map((r) => [r.from, r.fromCol, r.to, r.toCol, r.fromCard, r.toCard, r.label]), [['posts', 'user_id', 'users', 'id', '0..*', '1..1', 'wrote']]);
  assert.deepEqual(validateDb(d).filter((f) => f.fix === 'connect-columns'), []);
  assert.equal(dbAttachColumns('erd', fixed.code, fixed.index).code, fixed.code, 'already column to column: nothing to do');
  const m2m = dbAttachColumns('erd', `${shop}\nposts <> users`, 0);
  assert.deepEqual(parseDiagram('erd', m2m.code).relations.map((r) => [r.fromCol, r.toCol, r.op]), [['id', 'id', '<>']]);
});

test('switching many-to-one and one-to-many turns the relationship round instead of reusing the wrong column', async () => {
  const { dbConnect, dbSetRelationKind } = await import('../src/core/erdEdit.ts');
  const { buildSchema } = await import('../src/core/dbSchema.ts');
  const c = dbConnect('erd', shop, { from: 'posts', to: 'users' });
  const flipped = dbSetRelationKind('erd', c.code, c.index, 'one-to-many');
  const r = parseDiagram('erd', flipped.code).relations[flipped.index];
  assert.deepEqual([r.from, r.fromCol, r.to, r.toCol, r.fromCard, r.toCard], ['users', 'id', 'posts', 'user_id', '1..1', '0..*']);
  // The foreign key still lands in posts.user_id, not in posts.id.
  const fk = buildSchema(parseDiagram('erd', flipped.code)).byId.get('posts')!.fks[0];
  assert.deepEqual([fk.cols, fk.refTable, fk.refCols], [['user_id'], 'users', ['id']]);
  const back = dbSetRelationKind('erd', flipped.code, flipped.index, 'many-to-one');
  assert.deepEqual(parseDiagram('erd', back.code).relations.map((x) => [x.from, x.fromCol, x.to, x.toCol]), [['posts', 'user_id', 'users', 'id']]);
  const one = dbSetRelationKind('erd', c.code, c.index, 'one-to-one');
  assert.deepEqual(parseDiagram('erd', one.code).relations.map((x) => [x.fromCard, x.toCard]), [['1..1', '1..1']]);
  assert.equal(dbSetRelationKind('erd', c.code, c.index, 'many-to-one').code, c.code);
});
