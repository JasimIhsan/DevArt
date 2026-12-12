import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDiagram } from '../src/core/dsl.ts';
import { relationKind } from '../src/core/dbModel.ts';
import { renderDiagram, graphLayout } from '../src/core/render.ts';

const erd = (code: string) => parseDiagram('erd', code);
const rel = (code: string) => erd(code).relations.map((r) => [r.from, r.fromCol, r.fromCard, r.toCard, r.to, r.toCol, relationKind(r.fromCard, r.toCard)]);

test('the one-character operators mean the four relationship types', () => {
  assert.deepEqual(rel('a.x > b.y'), [['a', 'x', '0..*', '1..1', 'b', 'y', 'many-to-one']]);
  assert.deepEqual(rel('a.x < b.y'), [['a', 'x', '1..1', '0..*', 'b', 'y', 'one-to-many']]);
  assert.deepEqual(rel('a.x - b.y'), [['a', 'x', '1..1', '1..1', 'b', 'y', 'one-to-one']]);
  assert.deepEqual(rel('a.x <> b.y'), [['a', 'x', '0..*', '0..*', 'b', 'y', 'many-to-many']]);
});

test('explicit cardinality says how many on each side, with optional and required', () => {
  assert.deepEqual(rel('users.id 1..1 -- 0..1 profiles.user_id'), [['users', 'id', '1..1', '0..1', 'profiles', 'user_id', 'one-to-one']]);
  assert.deepEqual(rel('a 0..1 -- 1..* b: has')[0].slice(2, 4), ['0..1', '1..*']);
  assert.equal(erd('a 1 -- many b').relations[0].toCard, '0..*');
  const r = erd('a.x 1..1 -- 0..* b.y: owns').relations[0];
  assert.equal(r.label, 'owns');
  assert.equal(r.op, '<');
});

test('relations name tables that are not declared, and chains make several relations', () => {
  const d = erd('a > b > c');
  assert.deepEqual(d.tables.map((t) => t.id), ['a', 'b', 'c']);
  assert.equal(d.relations.length, 2);
  assert.equal(d.edges.length, 2);
});

test('columns: types with parameters, flags, defaults, and the -> shorthand', () => {
  const d = erd(`orders {
  id uuid pk
  total decimal(10, 2) not null default 0
  note text null check "length(note) < 200"
  user_id uuid fk -> users.id
  slug varchar(80) unique index
  seq int auto
}`);
  const [id, total, note, user, slug, seq] = d.tables[0].columns;
  assert.equal(id.pk, true);
  assert.equal(id.notNull, false, 'a key is not-null by being a key, so the flag is kept for what was written');
  assert.equal(total.type, 'decimal(10, 2)');
  assert.equal(total.notNull, true);
  assert.equal(total.default, '0');
  assert.equal(note.notNull, false);
  assert.equal(note.check, 'length(note) < 200');
  assert.deepEqual(user.ref, { table: 'users', col: 'id' });
  assert.equal(user.fk, true);
  assert.equal(slug.unique && slug.index, true);
  assert.equal(seq.auto, true);
  assert.deepEqual(d.issues, []);
});

test('-> draws a many-to-one relationship, one-to-one when the column is unique, unless a line of its own says so', () => {
  const d = erd('posts {\n id uuid pk\n author uuid not null -> users.id\n}\nprofiles {\n user_id uuid unique -> users.id\n}');
  assert.deepEqual(d.relations.map((r) => [r.from, r.fromCard, r.toCard, r.implied]), [['posts', '0..*', '1..1', true], ['profiles', '0..1', '0..1', true]]);
  const dup = erd('posts {\n author uuid -> users.id\n}\nposts.author > users.id');
  assert.equal(dup.relations.length, 1);
  assert.equal(dup.relations[0].implied, undefined);
});

test('table-level pk, unique and index lines', () => {
  const t = erd('post_tags {\n post_id uuid\n tag_id uuid\n pk (post_id, tag_id)\n unique (tag_id)\n index (post_id, tag_id)\n}').tables[0];
  assert.deepEqual(t.columns.map((c) => c.pk), [true, true]);
  assert.deepEqual(t.indexes.map((i) => [i.cols, i.unique]), [[['tag_id'], true], [['post_id', 'tag_id'], false]]);
});

test('a column called title is a column, not the diagram title', () => {
  const d = erd('title Blog\nposts {\n title string\n}');
  assert.equal(d.directives.title, 'Blog');
  assert.equal(d.tables[0].columns[0].name, 'title');
});

test('warns about a relation that names a missing column, and about duplicates', () => {
  const d = erd('a {\n id int\n id int\n}\nb {\n id int\n}\na.nope > b.id');
  assert.deepEqual(d.issues.map((i) => i.severity), ['warning', 'warning']);
  assert.match(d.issues[1].message, /no column "nope"/);
});

test('renders markers for every cardinality, relationship badges, and self references', () => {
  const code = 'emp {\n id int pk\n boss_id int\n}\nemp.boss_id 0..1 -- 0..* emp.id: manages\nemp.id 1..1 -- 1..* x\nemp.id 0..1 -- 0..1 y';
  const r = renderDiagram('erd', code);
  assert.deepEqual(r.issues, []);
  assert.match(r.svg, /data-edge="0"/);
  assert.match(r.svg, /1:N/);
  assert.match(r.svg, /<circle/);
  assert.ok(!renderDiagram('erd', `badges off\n${code}`).svg.includes('>1:N<'));
});

test('tables are nodes with boxes, so they can be selected and dragged', () => {
  const L = graphLayout('erd', 'a {\n id int\n}\nb {\n id int\n}\na > b');
  assert.deepEqual([...L.boxes.keys()], ['a', 'b']);
  const moved = graphLayout('erd', 'a {\n id int\n}\nb {\n id int\n}\na > b', { a: { x: 200, y: 0 } });
  assert.notEqual(moved.boxes.get('a')!.x, L.boxes.get('a')!.x);
});

test('document databases: nested objects, lists, and references', () => {
  const d = parseDiagram('docdb', `users {
  _id objectId pk
  address {
    city string
  }
  tags string[]
  items {
    sku string
  }[]
}
orders {
  user ref(users)
  user_ids ref(users)[]
}`);
  const users = d.tables.find((t) => t.id === 'users')!;
  assert.deepEqual(users.columns.map((c) => [c.path, c.depth, c.container, c.array]), [
    ['_id', 0, false, false], ['address', 0, true, false], ['address.city', 1, false, false], ['tags', 0, false, true], ['items', 0, true, true], ['items.sku', 1, false, false],
  ]);
  assert.deepEqual(d.relations.map((r) => [r.from, r.fromCol, r.fromCard, r.toCard, r.to]), [['orders', 'user', '0..*', '0..1', 'users'], ['orders', 'user_ids', '1..1', '0..*', 'users']]);
  assert.deepEqual(d.issues, []);
});

test('nested blocks are an error in a relational diagram', () => {
  assert.equal(erd('a {\n b {\n }\n}').issues[0].severity, 'error');
});

test('a column in a composite primary key is not one-to-one on its own', () => {
  const d = erd('items {\n  order_id uuid -> orders.id\n  product_id uuid -> products.id\n  pk (order_id, product_id)\n}');
  assert.deepEqual(d.relations.map((r) => r.fromCard), ['0..*', '0..*']);
  const sole = erd('profiles {\n  user_id uuid pk -> users.id\n}');
  assert.equal(sole.relations[0].fromCard, '0..1');
});
