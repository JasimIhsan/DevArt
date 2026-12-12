// Exports specific to document databases: a MongoDB shell script, Firestore security rules, and DynamoDB tables.
import { fieldTree, jsonObject, pickTables, type Field } from './orm.ts';
import type { ErdColumn, ParsedDiagram } from './dsl.ts';

const base = (c: ErdColumn) => c.type.replace(/\[\]$/, '').replace(/^ref\(.*\)$/i, 'objectId').replace(/\(.*\)$/, '').toLowerCase();

// ---- MongoDB ----

/** A `mongosh` script: each collection with its `$jsonSchema` validator, plus its indexes. */
export function toMongoShell(d: ParsedDiagram, tables?: string[], includeRelated = false): string {
  const out = pickTables(d, tables, includeRelated).map((t) => {
    const fields = fieldTree(t);
    const schema = JSON.stringify({ $jsonSchema: jsonObject(fields, true) }, null, 2).replace(/^/gm, '  ').trimStart();
    const lines = [`db.createCollection(${JSON.stringify(t.id)}, {\n  validator: ${schema},\n});`];
    const idx = (keys: string[], unique: boolean) => `db.${/^[A-Za-z_]\w*$/.test(t.id) ? t.id : `getCollection(${JSON.stringify(t.id)})`}.createIndex({ ${keys.map((k) => `${JSON.stringify(k)}: 1`).join(', ')} }${unique ? ', { unique: true }' : ''});`;
    for (const f of fields) if (!f.col.pk && !f.col.container && (f.col.unique || f.col.index)) lines.push(idx([f.col.path], f.col.unique));
    for (const ix of t.indexes) lines.push(idx(ix.cols, ix.unique));
    return lines.join('\n');
  });
  return `// Run with mongosh against your database.\n${out.join('\n\n')}\n`;
}

// ---- Firestore ----

const RULE_TYPE: Record<string, string> = {
  string: 'string', objectid: 'string', uuid: 'string', text: 'string', int: 'int', long: 'int', bigint: 'int', double: 'float', float: 'float', number: 'number', decimal: 'number',
  bool: 'bool', boolean: 'bool', date: 'timestamp', timestamp: 'timestamp', datetime: 'timestamp', json: 'map', object: 'map', bytes: 'bytes',
};

function ruleCheck(f: Field): string {
  const { col } = f;
  const test = col.array ? 'list' : col.container ? 'map' : RULE_TYPE[base(col)] ?? 'string';
  const present = `data.${col.name} is ${test}`;
  return col.notNull || col.pk ? present : `(!('${col.name}' in data) || ${present})`;
}

/** Firestore security rules that check each collection's top-level fields. The `allow` conditions are a starting point: tighten them. */
export function toFirestoreRules(d: ParsedDiagram, tables?: string[], includeRelated = false): string {
  const chosen = pickTables(d, tables, includeRelated);
  const fn = (id: string) => `is${id.replace(/(^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_m, _s, c: string) => c.toUpperCase())}`;
  const funcs = chosen.map((t) => {
    const fields = fieldTree(t).filter((f) => !f.col.pk);
    const names = fields.map((f) => `'${f.col.name}'`);
    const required = fields.filter((f) => f.col.notNull).map((f) => `'${f.col.name}'`);
    const checks = [required.length ? `data.keys().hasAll([${required.join(', ')}])` : '', `data.keys().hasOnly([${names.join(', ')}])`, ...fields.map(ruleCheck)].filter(Boolean);
    return `    function ${fn(t.id)}(data) {\n      return ${checks.join('\n        && ')};\n    }`;
  });
  const matches = chosen.map((t) => `    match /${t.id}/{id} {\n      allow read, delete: if request.auth != null;\n      allow create, update: if request.auth != null && ${fn(t.id)}(request.resource.data);\n    }`);
  return `rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n${funcs.join('\n\n')}\n\n${matches.join('\n\n')}\n  }\n}\n`;
}

// ---- DynamoDB ----

const dynamoType = (c: ErdColumn) => (['int', 'long', 'bigint', 'double', 'float', 'number', 'decimal'].includes(base(c)) ? 'N' : base(c) === 'bytes' ? 'B' : 'S');

/** Input for `aws dynamodb create-table`, per table: the primary key fields are the key (first the partition key, then the sort key), and indexed fields get a global secondary index. */
export function toDynamoDb(d: ParsedDiagram, tables?: string[], includeRelated = false): string {
  const out: Record<string, unknown> = {};
  for (const t of pickTables(d, tables, includeRelated)) {
    const top = t.columns.filter((c) => c.depth === 0 && !c.container);
    const keys = top.filter((c) => c.pk).slice(0, 2);
    if (!keys.length && top[0]) keys.push(top[0]);
    const gsi = top.filter((c) => (c.index || c.unique) && !keys.includes(c));
    const attrs = [...new Map([...keys, ...gsi].map((c) => [c.name, { AttributeName: c.name, AttributeType: dynamoType(c) }])).values()];
    out[t.id] = {
      TableName: t.id,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: attrs,
      KeySchema: keys.map((c, i) => ({ AttributeName: c.name, KeyType: i ? 'RANGE' : 'HASH' })),
      ...(gsi.length ? { GlobalSecondaryIndexes: gsi.map((c) => ({ IndexName: `${c.name}-index`, KeySchema: [{ AttributeName: c.name, KeyType: 'HASH' }], Projection: { ProjectionType: 'ALL' } })) } : {}),
    };
  }
  return JSON.stringify(out, null, 2) + '\n';
}
