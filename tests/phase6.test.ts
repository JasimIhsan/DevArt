import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { parseDiagram } from '../src/core/dsl.ts';
import { fromSql, toSql } from '../src/core/sql.ts';
import { buildSchema } from '../src/core/dbSchema.ts';
import { sampleJson, sampleSql } from '../src/core/sampleData.ts';
import { toDictionary } from '../src/core/dictionary.ts';
import { suggestDocuments } from '../src/core/suggest.ts';
import { toDynamoDb, toFirestoreRules, toMongoShell } from '../src/core/docExport.ts';
import { copyAs, copyChoices } from '../src/core/copyAs.ts';
import { TEMPLATES } from '../src/core/templates.ts';

const rel = TEMPLATES.filter((t) => t.type === 'erd');
const docs = TEMPLATES.filter((t) => t.type === 'docdb');

for (const t of rel) {
  test(`${t.id}: the SQLite schema and the sample data load into a real database with foreign keys enforced`, () => {
    const d = parseDiagram('erd', t.code);
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec(toSql(d, { dialect: 'sqlite' }));
    db.exec(sampleSql(d, { dialect: 'sqlite' }));
    for (const table of d.tables) {
      const n = (db.prepare(`SELECT count(*) AS n FROM "${table.id}"`).get() as { n: number }).n;
      assert.equal(n, 3, `${t.id}.${table.id}`);
    }
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  });
}

test('SQL import of exported SQL gives back the same tables and relationships, in every dialect', () => {
  for (const t of rel) {
    const d = parseDiagram('erd', t.code);
    for (const dialect of ['postgres', 'mysql', 'sqlite'] as const) {
      const r = fromSql(toSql(d, { dialect }));
      const back = parseDiagram('erd', r.code);
      assert.deepEqual(r.skipped, [], `${t.id} ${dialect}`);
      assert.deepEqual(back.issues, [], `${t.id} ${dialect}: ${r.code}`);
      assert.deepEqual(back.tables.map((x) => x.id).sort(), d.tables.map((x) => x.id).sort(), `${t.id} ${dialect}`);
      // Same keys: every foreign key survives the trip (join tables only appear when a design has many-to-many).
      assert.equal(back.relations.length, buildSchema(d).tables.reduce((n, x) => n + x.fks.length, 0), `${t.id} ${dialect}`);
    }
  }
});

test('sample data is deterministic, honours column sizes and types, and fills partial copies', () => {
  const d = parseDiagram('erd', 'users {\n id int pk\n email varchar(8) unique\n active boolean\n born date\n}\nposts {\n id int pk\n user_id int not null -> users.id\n}');
  assert.equal(sampleSql(d), sampleSql(d));
  const s = sampleSql(d, { dialect: 'postgres' });
  assert.match(s, /INSERT INTO users \(id, email, active, born\) VALUES\n  \(1, 'user1@ex', TRUE, '2024-01-01'\),/);
  assert.match(s, /INSERT INTO posts \(id, user_id\) VALUES\n  \(1, 1\),\n  \(2, 2\),\n  \(3, 3\);/);
  assert.match(sampleSql(d, { dialect: 'mysql', tables: ['users'] }), /1, 'user1@ex', 1,/);
  assert.match(sampleSql(d, { tables: ['posts'] }), /INSERT INTO posts/);
  assert.equal((sampleSql(d, { rows: 5 }).match(/\n  \(/g) ?? []).length, 10);
});

test('a self reference starts with a row that has no parent', () => {
  const d = parseDiagram('erd', 'emp {\n id int pk\n boss_id int -> emp.id\n}');
  assert.match(sampleSql(d), /\(1, NULL\),\n  \(2, 1\),\n  \(3, 2\)/);
});

for (const t of docs) {
  test(`${t.id}: sample JSON refers only to documents that exist`, () => {
    const d = parseDiagram('docdb', t.code);
    const seed = JSON.parse(sampleJson(d)) as Record<string, Record<string, unknown>[]>;
    const ids = new Set(Object.values(seed).flatMap((rows) => rows.map((r) => r._id)));
    const refs: unknown[] = [];
    const walk = (value: unknown, key = ''): void => {
      if (Array.isArray(value)) value.forEach((v) => walk(v, key));
      else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, k);
      else if (d.tables.some((c) => c.columns.some((col) => col.ref && col.name === key))) refs.push(value);
    };
    walk(seed);
    assert.equal(refs.length > 0, d.tables.some((c) => c.columns.some((col) => col.ref)));
    for (const r of refs) assert.ok(ids.has(r), `dangling reference ${String(r)}`);
  });
}

test('data dictionary lists columns, keys, references and relationships', () => {
  const md = toDictionary(parseDiagram('erd', 'title Shop\nusers [description: "People"] {\n id int pk\n email text unique not null\n}\norders {\n id int pk\n user_id int not null default 0 -> users.id\n}'));
  assert.match(md, /^# Shop\n\n2 tables\./);
  assert.match(md, /## users\n\nPeople/);
  assert.match(md, /\| email \| text \| no \| unique \|/);
  assert.match(md, /\| user_id \| int \| no \|  \| 0 \| users\.id \|/);
  assert.match(md, /- orders\.user_id → users\.id: many-to-one \(N:1\)/);
  assert.match(toDictionary(parseDiagram('docdb', 'a {\n _id objectId pk\n b {\n  c string required\n }[]\n}')), /\|   c \| string \| yes \|/);
});

test('relational to documents: embeds dependents, references shared parents, folds join tables into lists', () => {
  const d = parseDiagram('erd', `users {
  id uuid pk
  email text not null
}
posts {
  id uuid pk
  author_id uuid not null -> users.id
  title text
}
comments {
  id uuid pk
  post_id uuid not null -> posts.id
  body text not null
}
profiles {
  id uuid pk
  user_id uuid unique not null -> users.id
  bio text
}
tags {
  id uuid pk
  name text
}
post_tags {
  post_id uuid -> posts.id
  tag_id uuid -> tags.id
  pk (post_id, tag_id)
}`);
  const r = suggestDocuments(d);
  const out = parseDiagram('docdb', r.code);
  assert.deepEqual(out.issues, [], r.code);
  assert.deepEqual(out.tables.map((t) => t.id), ['users', 'posts', 'tags']);
  const posts = out.tables.find((t) => t.id === 'posts')!;
  assert.ok(posts.columns.some((c) => c.name === 'author_id' && c.ref?.table === 'users'));
  assert.ok(posts.columns.some((c) => c.name === 'comments' && c.container && c.array), 'comments embedded as a list');
  assert.ok(posts.columns.some((c) => c.name === 'tag_ids' && c.array && c.ref?.table === 'tags'), 'join table folded');
  const users = out.tables.find((t) => t.id === 'users')!;
  assert.ok(users.columns.some((c) => c.name === 'profile' && c.container && !c.array), 'one-to-one embedded as an object');
  assert.ok(r.notes.length >= 3);
  assert.ok(!r.code.includes('post_tags'));
});

test('MongoDB, Firestore and DynamoDB exports', () => {
  const d = parseDiagram('docdb', docs.find((t) => t.id === 'store-documents')!.code);
  const mongo = toMongoShell(d, ['users']);
  assert.match(mongo, /db\.createCollection\("users", \{\n  validator: \{\n    "\$jsonSchema"|db\.createCollection\("users"/);
  assert.match(mongo, /db\.users\.createIndex\(\{ "email": 1 \}, \{ unique: true \}\);/);
  assert.doesNotThrow(() => new Function('db', mongo.replace(/db\.users\./g, 'db.users.')) );
  const rules = toFirestoreRules(d, ['orders']);
  assert.match(rules, /rules_version = '2';/);
  assert.match(rules, /function isOrders\(data\)/);
  assert.match(rules, /data\.keys\(\)\.hasAll\(\['user'\]\)/);
  assert.match(rules, /data\.items is list/);
  assert.match(rules, /\(!\('status' in data\) \|\| data\.status is string\)/);
  assert.match(rules, /match \/orders\/\{id\}/);
  const dynamo = JSON.parse(toDynamoDb(parseDiagram('docdb', 'a {\n pk string pk\n sk int pk\n email string index\n body string\n}')));
  assert.deepEqual(dynamo.a.KeySchema, [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }]);
  assert.deepEqual(dynamo.a.AttributeDefinitions.map((x: { AttributeType: string }) => x.AttributeType), ['S', 'N', 'S']);
  assert.equal(dynamo.a.GlobalSecondaryIndexes[0].IndexName, 'email-index');
});

test('every copy format works for every template of its kind', () => {
  for (const t of TEMPLATES) {
    if (t.type !== 'erd' && t.type !== 'docdb') continue;
    const d = parseDiagram(t.type, t.code);
    for (const c of copyChoices(t.type)) {
      const text = copyAs(d, c.id);
      assert.ok(text.trim().length > 20, `${t.id} as ${c.id}`);
      assert.ok(!/undefined|\[object Object\]|NaN/.test(text), `${t.id} as ${c.id} has a bad value`);
    }
  }
});

test('a cycle of foreign keys is filled with NULLs first and updated afterwards, so it loads into a real database', () => {
  const d = parseDiagram('erd', 'a {\n id int pk\n b_id int -> b.id\n}\nb {\n id int pk\n a_id int -> a.id\n}');
  const sql = toSql(d, { dialect: 'sqlite' }) + sampleSql(d, { dialect: 'sqlite' });
  assert.match(sampleSql(d), /UPDATE a SET b_id = 1 WHERE id = 1;/);
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(sql.replace(/ALTER TABLE[^\n]*\n/g, ''));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
