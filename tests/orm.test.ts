import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDiagram } from '../src/core/dsl.ts';
import { camel, pascal, singular, toDrizzle, toJavaScript, toJsonSchema, toMongoose, toPrisma, toTypeOrm, toTypeScript } from '../src/core/orm.ts';
import { copyAs, copyChoices } from '../src/core/copyAs.ts';
import { validateDb } from '../src/core/validate.ts';

const shop = parseDiagram('erd', `users {
  id uuid pk
  email varchar(255) unique not null
  created_at timestamptz default now()
}
posts {
  id uuid pk
  author_id uuid -> users.id
  title text not null
  views int default 0
  index (author_id)
}
tags {
  id int pk auto
  name text unique
}
posts.id <> tags.id
employees {
  id int pk
  boss_id int -> employees.id
}`);

const store = parseDiagram('docdb', `users {
  _id objectId pk
  email string unique required
  address {
    city string
  }
  roles string[]
  created date default now()
}
orders {
  _id objectId pk
  user ref(users)
  items {
    sku string required
    qty int
  }[]
  watchers ref(users)[]
}`);

test('names', () => {
  assert.equal(camel('author_id'), 'authorId');
  assert.equal(pascal('post_tags'), 'PostTags');
  assert.deepEqual(['users', 'categories', 'address', 'status', 'boxes'].map(singular), ['user', 'category', 'address', 'status', 'box']);
});

test('Prisma: models, keys, relations on both sides, join model, and maps back to the table name', () => {
  const p = toPrisma(shop);
  assert.match(p, /provider = "postgresql"/);
  assert.match(p, /model User \{[\s\S]*id String @id @default\(uuid\(\)\) @db\.Uuid/);
  assert.match(p, /email String @unique @db\.VarChar\(255\)/);
  assert.match(p, /created_at DateTime\? @default\(now\(\)\) @db\.Timestamptz\(\)/);
  assert.match(p, /author User\? @relation\(fields: \[author_id\], references: \[id\], onDelete: SetNull\)/);
  assert.match(p, /posts Post\[\]/);
  assert.match(p, /id Int @id @default\(autoincrement\(\)\)/);
  assert.match(p, /model PostsTag \{[\s\S]*@@id\(\[posts_id, tags_id\]\)/);
  assert.match(p, /@@map\("posts"\)/);
  assert.match(p, /@@index\(\[author_id\]\)/);
  // A self-reference gets a named relation on both ends.
  assert.match(p, /boss Employee\? @relation\("employees_boss_id"/);
  assert.match(p, /@relation\("employees_boss_id"\)/);
});

test('Drizzle: imports, columns, references, composite keys, and the other dialects', () => {
  const s = toDrizzle(shop);
  assert.match(s, /from 'drizzle-orm\/pg-core'/);
  assert.match(s, /export const users = pgTable\('users', \{/);
  assert.match(s, /id: uuid\('id'\)\.primaryKey\(\)\.defaultRandom\(\)/);
  assert.match(s, /email: varchar\('email', \{ length: 255 \}\)\.notNull\(\)\.unique\(\)/);
  assert.match(s, /createdAt: timestamp\('created_at', \{ withTimezone: true \}\)\.defaultNow\(\)/);
  assert.match(s, /authorId: uuid\('author_id'\)\.references\(\(\) => users\.id, \{ onDelete: 'set null' \}\)/);
  assert.match(s, /primaryKey\(\{ columns: \[t\.postsId, t\.tagsId\] \}\)/);
  assert.match(s, /bossId: integer\('boss_id'\)\.references\(\(\): AnyPgColumn => employees\.id/);
  assert.match(s, /import \{[^}]*type AnyPgColumn[^}]*\}/);
  assert.match(toDrizzle(shop, 'mysql'), /mysqlTable\('tags'[\s\S]*autoincrement\(\)/);
  assert.match(toDrizzle(shop, 'sqlite'), /sqliteTable\('users'/);
});

test('TypeORM: entities, decorators, relations both ways', () => {
  const t = toTypeOrm(shop);
  assert.match(t, /from 'typeorm'/);
  assert.match(t, /@Entity\('users'\)\nexport class User \{/);
  assert.match(t, /@PrimaryGeneratedColumn\('uuid'\)\n  id!: string;/);
  assert.match(t, /@ManyToOne\(\(\) => User, \(p\) => p\.posts, \{ onDelete: 'SET NULL', nullable: true \}\)/);
  assert.match(t, /@JoinColumn\(\{ name: 'author_id', referencedColumnName: 'id' \}\)/);
  assert.match(t, /@OneToMany\(\(\) => Post, \(c\) => c\.author\)\n  posts!: Post\[\];/);
});

test('Mongoose: nested objects, lists, references, required and unique', () => {
  const m = toMongoose(store);
  assert.match(m, /import \{ Schema, model \} from 'mongoose';/);
  assert.match(m, /email: \{ type: String, required: true, unique: true \}/);
  assert.match(m, /address: \{\n    city: String,\n  \}/);
  assert.match(m, /roles: \[String\]/);
  assert.match(m, /user: \{ type: Schema\.Types\.ObjectId, ref: 'User' \}/);
  assert.match(m, /items: \[\{\n    sku: \{ type: String, required: true \},\n    qty: Number,\n  \}\]/);
  assert.match(m, /watchers: \[\{ type: Schema\.Types\.ObjectId, ref: 'User' \}\]/);
  assert.match(m, /created: \{ type: Date, default: Date\.now \}/);
  assert.match(m, /export const User = model\('User', userSchema\);/);
  assert.ok(!/\n  _id:/.test(m), 'an ObjectId _id is left to Mongoose');
  assert.equal(toJavaScript(store), m);
});

test('TypeScript types: relational are nullable, documents optional and nested', () => {
  const rel = toTypeScript(shop);
  assert.match(rel, /export interface User \{\n  id: string;\n  email: string;\n  created_at: Date \| null;\n\}/);
  const doc = toTypeScript(store);
  assert.match(doc, /address\?: \{\n    city\?: string;\n  \};/);
  assert.match(doc, /roles\?: string\[\];/);
  assert.match(doc, /items\?: \{\n    sku: string;\n    qty\?: number;\n  \}\[\];/);
});

test('JSON Schema: standard for tables, $jsonSchema for collections', () => {
  const rel = JSON.parse(toJsonSchema(shop, ['users']));
  assert.deepEqual(rel.users.required, ['id', 'email']);
  assert.deepEqual(rel.users.properties.created_at, { type: ['string', 'null'], format: 'date-time' });
  assert.equal(rel.users.properties.id.format, 'uuid');
  const doc = JSON.parse(toJsonSchema(store));
  assert.equal(doc.users.$jsonSchema.properties.address.properties.city.bsonType, 'string');
  assert.equal(doc.orders.$jsonSchema.properties.items.bsonType, 'array');
  assert.equal(doc.orders.$jsonSchema.properties.user.bsonType, 'objectId');
});

test('JavaScript for a table: columns, keys, references and relations in both directions', () => {
  const js = toJavaScript(shop, ['posts']);
  assert.match(js, /export const posts = \{\n  name: 'posts',/);
  assert.match(js, /id: \{ type: 'uuid', primaryKey: true, nullable: false \}/);
  assert.match(js, /author_id: \{ type: 'uuid', nullable: true, references: \{ table: 'users', column: 'id', onDelete: 'SET NULL' \} \}/);
  assert.match(js, /views: \{ type: 'int', nullable: true, default: 0 \}/);
  assert.match(js, /primaryKey: \['id'\]/);
  assert.match(js, /indexes: \[\['author_id'\]\]/);
  assert.match(js, /author: \{ type: 'belongsTo', table: 'users', foreignKey: 'author_id', references: 'id' \}/);
  assert.ok(!js.includes('export const users'));
  const both = toJavaScript(shop, ['users', 'posts']);
  assert.match(both, /posts: \{ type: 'hasMany', table: 'posts', foreignKey: 'author_id', references: 'id' \}/);
  assert.doesNotThrow(() => new Function(js.replace(/export const /g, 'const ')));
});

test('copyAs picks the format and honours the table choice', () => {
  assert.match(copyAs(shop, 'sql', { tables: ['users'] }), /VARCHAR\(255\)/);
  assert.match(copyAs(shop, 'postgres', { tables: ['users'] }), /timestamptz/);
  assert.ok(copyAs(shop, 'sql', { tables: ['posts'], includeRelated: true }).includes('CREATE TABLE users'));
  assert.deepEqual(copyChoices('erd').slice(0, 3).map((c) => c.id), ['sql', 'postgres', 'javascript']);
  assert.deepEqual(copyChoices('docdb').map((c) => c.id), ['javascript', 'typescript', 'mongoose', 'jsonschema', 'mongodb', 'firestore', 'dynamodb', 'sampledata', 'dictionary']);
  for (const c of copyChoices('erd')) assert.ok(copyAs(shop, c.id).length > 10, c.id);
  for (const c of copyChoices('docdb')) assert.ok(copyAs(store, c.id).length > 10, c.id);
});

test('validation flags the usual problems', () => {
  const d = parseDiagram('erd', `a {
  name text
}
order {
  id int pk
  a_id uuid -> a.id
}
CamelTable {
  id int pk
}
lonely {
  id int pk
}
x {
  id int pk
}
y {
  id int pk
}
x.id <> y.id
x.id > y.id`);
  const msgs = validateDb(d).map((f) => f.message);
  assert.ok(msgs.some((m) => /"a" has no primary key/.test(m)));
  assert.ok(msgs.some((m) => /"order" is a reserved word/.test(m)));
  assert.ok(msgs.some((m) => /Types differ across order\.a_id \(uuid\) and a\.id/.test(m)) === false, 'a has no id column, so nothing to compare');
  assert.ok(msgs.some((m) => /"CamelTable" is not snake_case/.test(m) || /Table "CamelTable"/.test(m)));
  assert.ok(msgs.some((m) => /"lonely" isn't related/.test(m)));
  assert.ok(msgs.some((m) => /x and y are many-to-many/.test(m)));
  assert.ok(msgs.some((m) => /related twice/.test(m)));
  assert.equal(validateDb(d).find((f) => f.fix === 'expand-many-to-many')?.relation, 0);
});

test('validation: FK types, empty tables, and documents', () => {
  const d = parseDiagram('erd', 'a {\n id uuid pk\n}\nb {\n id int pk\n a_id int -> a.id\n}\nghost.x > a.id');
  const msgs = validateDb(d).map((f) => f.message);
  assert.ok(msgs.some((m) => /Types differ across b\.a_id \(int\) and a\.id \(uuid\)/.test(m)));
  assert.ok(msgs.some((m) => /"ghost" has no columns/.test(m)));
  assert.deepEqual(validateDb(parseDiagram('docdb', 'a {\n _id objectId pk\n b ref(c)\n}\nc {\n _id objectId pk\n}')), []);
  assert.ok(validateDb(parseDiagram('docdb', 'a {\n b string\n}')).some((f) => /no primary key field/.test(f.message)));
});
