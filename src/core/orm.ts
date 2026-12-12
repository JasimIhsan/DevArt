// Code generators for a database diagram: Prisma, Drizzle, TypeORM, Mongoose, TypeScript types, JSON Schema, and a
// plain JavaScript description of a table. Relational ones start from the schema in dbSchema.ts (so relationships
// are already keys and join tables); document ones read the diagram's fields directly.
import { buildSchema, type SchemaColumn, type SchemaTable } from './dbSchema.ts';
import { tablesFor } from './sql.ts';
import type { ErdColumn, ErdTable, ParsedDiagram } from './dsl.ts';
import type { SqlDialect } from './types.ts';

// ---- names ----

const words = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean);
export const camel = (s: string) => words(s).map((w, i) => (i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join('') || 'x';
export const pascal = (s: string) => words(s).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('') || 'X';
export function singular(s: string) {
  if (/ies$/i.test(s)) return s.slice(0, -3) + 'y';
  if (/(ss|us|is)$/i.test(s)) return s;
  if (/(ches|shes|xes|ses)$/i.test(s)) return s.slice(0, -2);
  return /s$/i.test(s) ? s.slice(0, -1) : s;
}
const modelName = (table: string) => pascal(singular(table));
const jsKey = (s: string) => (/^[A-Za-z_$][\w$]*$/.test(s) ? s : JSON.stringify(s));
const str = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

const baseType = (t: string) => /^([^(\[]*)/.exec(t.trim())![1].trim().toLowerCase();
const typeArgs = (t: string) => (/\(([^)]*)\)/.exec(t)?.[1] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const isNumberLiteral = (v: string) => /^-?\d+(\.\d+)?$/.test(v);
const isNow = (v: string) => /^(now\(\)|current_timestamp(\(\))?)$/i.test(v);
const stripQuotes = (v: string) => v.replace(/^'(.*)'$/s, '$1');

type Kind = 'string' | 'int' | 'bigint' | 'float' | 'decimal' | 'boolean' | 'datetime' | 'date' | 'time' | 'json' | 'bytes' | 'uuid' | 'objectid';
function kindOf(type: string): Kind {
  switch (baseType(type)) {
    case 'uuid': return 'uuid';
    case 'objectid': return 'objectid';
    case 'int': case 'integer': case 'int4': case 'smallint': case 'int2': case 'serial': return 'int';
    case 'bigint': case 'int8': case 'long': return 'bigint';
    case 'float': case 'double': case 'real': case 'number': return 'float';
    case 'decimal': case 'numeric': case 'money': case 'decimal128': return 'decimal';
    case 'bool': case 'boolean': return 'boolean';
    case 'timestamp': case 'timestamptz': case 'datetime': return 'datetime';
    case 'date': return 'date';
    case 'time': return 'time';
    case 'json': case 'jsonb': case 'object': case 'mixed': return 'json';
    case 'bytes': case 'blob': case 'bytea': case 'binary': return 'bytes';
    default: return 'string';
  }
}

// ---- Prisma ----

const PRISMA_TYPE: Record<Kind, string> = { string: 'String', int: 'Int', bigint: 'BigInt', float: 'Float', decimal: 'Decimal', boolean: 'Boolean', datetime: 'DateTime', date: 'DateTime', time: 'DateTime', json: 'Json', bytes: 'Bytes', uuid: 'String', objectid: 'String' };

function prismaDefault(c: SchemaColumn, k: Kind) {
  if (c.auto) return '@default(autoincrement())';
  if (c.default === undefined) return k === 'uuid' && c.pk ? '@default(uuid())' : '';
  const v = c.default;
  if (isNow(v)) return '@default(now())';
  if (isNumberLiteral(v) || /^(true|false)$/i.test(v)) return `@default(${v.toLowerCase()})`;
  if (/^[\w$]+\(.*\)$/.test(v)) return `@default(dbgenerated(${JSON.stringify(v)}))`;
  return `@default(${JSON.stringify(stripQuotes(v))})`;
}

export function toPrisma(d: ParsedDiagram, tables?: string[], includeRelated = false): string {
  const schema = buildSchema(d);
  const list = tablesFor(schema, tables, includeRelated);
  const dialect = (d.directives.dialect as SqlDialect | undefined) ?? 'postgres';
  const provider = dialect === 'postgres' ? 'postgresql' : dialect;
  const inSet = new Set(list.map((t) => t.id));

  // Fields each model gets from relationships, on both sides of every foreign key.
  const extra = new Map<string, string[]>();
  const used = new Map<string, Set<string>>(list.map((t) => [t.id, new Set(t.columns.map((c) => c.name))]));
  const claim = (table: string, want: string) => {
    const taken = used.get(table) ?? new Set();
    let name = want;
    for (let i = 2; taken.has(name); i++) name = `${want}${i}`;
    taken.add(name);
    used.set(table, taken);
    return name;
  };
  const pairCount = new Map<string, number>();
  for (const t of list) for (const fk of t.fks) pairCount.set(`${t.id}>${fk.refTable}`, (pairCount.get(`${t.id}>${fk.refTable}`) ?? 0) + 1);
  for (const t of list) {
    for (const fk of t.fks) {
      if (!inSet.has(fk.refTable)) continue;
      const parent = schema.byId.get(fk.refTable)!;
      const named = (pairCount.get(`${t.id}>${fk.refTable}`) ?? 0) > 1 || t.id === fk.refTable;
      const relName = named ? `"${t.id}_${fk.cols[0]}", ` : '';
      const col = t.columns.find((c) => c.name === fk.cols[0])!;
      const optional = !col.notNull;
      const action = fk.onDelete === 'CASCADE' ? ', onDelete: Cascade' : fk.onDelete === 'SET NULL' ? ', onDelete: SetNull' : '';
      const field = claim(t.id, camel(fk.cols[0].replace(/_?id$/i, '')) || camel(parent.id));
      const back = claim(parent.id, named ? camel(`${t.id}_by_${fk.cols[0]}`) : camel(t.id));
      extra.set(t.id, [...(extra.get(t.id) ?? []), `${field} ${modelName(parent.id)}${optional ? '?' : ''} @relation(${relName}fields: [${fk.cols[0]}], references: [${fk.refCols[0]}]${action})`]);
      extra.set(parent.id, [...(extra.get(parent.id) ?? []), `${back} ${modelName(t.id)}${fk.unique ? '?' : '[]'}${named ? ` @relation(${JSON.stringify(`${t.id}_${fk.cols[0]}`)})` : ''}`]);
    }
  }

  const models = list.map((t) => {
    const lines: string[] = [];
    for (const c of t.columns) {
      const k = kindOf(c.type);
      const attrs: string[] = [];
      if (t.pk.length === 1 && t.pk[0] === c.name) attrs.push('@id');
      if (c.unique && !t.pk.includes(c.name)) attrs.push('@unique');
      const def = prismaDefault(c, k);
      if (def) attrs.push(def);
      if (k === 'uuid') attrs.push('@db.Uuid');
      else if (baseType(c.type) === 'varchar' && typeArgs(c.type)[0]) attrs.push(`@db.VarChar(${typeArgs(c.type)[0]})`);
      else if (k === 'decimal' && typeArgs(c.type).length === 2) attrs.push(`@db.Decimal(${typeArgs(c.type).join(', ')})`);
      else if (baseType(c.type) === 'timestamptz') attrs.push('@db.Timestamptz()');
      else if (k === 'date') attrs.push('@db.Date');
      lines.push(`${c.name} ${PRISMA_TYPE[k]}${c.notNull ? '' : '?'}${attrs.length ? ` ${attrs.join(' ')}` : ''}`);
    }
    lines.push(...(extra.get(t.id) ?? []));
    if (t.pk.length > 1) lines.push(`@@id([${t.pk.join(', ')}])`);
    for (const u of t.uniques) lines.push(`@@unique([${u.join(', ')}])`);
    for (const ix of t.indexes) lines.push(`@@index([${ix.cols.join(', ')}])`);
    for (const c of t.columns) if (c.index && !c.unique) lines.push(`@@index([${c.name}])`);
    lines.push(`@@map(${JSON.stringify(t.id)})`);
    return `model ${modelName(t.id)} {\n${lines.map((l) => `  ${l}`).join('\n')}\n}`;
  });
  const head = `generator client {\n  provider = "prisma-client-js"\n}\n\ndatasource db {\n  provider = "${provider}"\n  url      = env("DATABASE_URL")\n}\n`;
  return `${head}\n${models.join('\n\n')}\n`;
}

// ---- Drizzle ----

interface DrizzleDialect { pkg: string; table: string; any: string }
const DRIZZLE: Record<SqlDialect, DrizzleDialect> = {
  postgres: { pkg: 'drizzle-orm/pg-core', table: 'pgTable', any: 'AnyPgColumn' },
  mysql: { pkg: 'drizzle-orm/mysql-core', table: 'mysqlTable', any: 'AnyMySqlColumn' },
  sqlite: { pkg: 'drizzle-orm/sqlite-core', table: 'sqliteTable', any: 'AnySQLiteColumn' },
};

function drizzleColumn(c: SchemaColumn, t: SchemaTable, dialect: SqlDialect, uses: Set<string>): string {
  const k = kindOf(c.type);
  const [a, b] = typeArgs(c.type);
  const q = str(c.name);
  const use = (fn: string) => { uses.add(fn); return fn; };
  let expr: string;
  if (dialect === 'postgres') {
    switch (k) {
      case 'uuid': expr = `${use('uuid')}(${q})`; break;
      case 'int': expr = `${use('integer')}(${q})`; break;
      case 'bigint': expr = `${use('bigint')}(${q}, { mode: 'number' })`; break;
      case 'float': expr = `${use('doublePrecision')}(${q})`; break;
      case 'decimal': expr = `${use('numeric')}(${q}${a ? `, { precision: ${a}${b ? `, scale: ${b}` : ''} }` : ''})`; break;
      case 'boolean': expr = `${use('boolean')}(${q})`; break;
      case 'datetime': expr = `${use('timestamp')}(${q}${baseType(c.type) === 'timestamptz' ? ', { withTimezone: true }' : ''})`; break;
      case 'date': expr = `${use('date')}(${q})`; break;
      case 'time': expr = `${use('time')}(${q})`; break;
      case 'json': expr = `${use(baseType(c.type) === 'jsonb' ? 'jsonb' : 'json')}(${q})`; break;
      default: expr = baseType(c.type) === 'varchar' ? `${use('varchar')}(${q}, { length: ${a ?? 255} })` : `${use('text')}(${q})`;
    }
  } else if (dialect === 'mysql') {
    switch (k) {
      case 'uuid': expr = `${use('varchar')}(${q}, { length: 36 })`; break;
      case 'int': expr = `${use('int')}(${q})`; break;
      case 'bigint': expr = `${use('bigint')}(${q}, { mode: 'number' })`; break;
      case 'float': expr = `${use('double')}(${q})`; break;
      case 'decimal': expr = `${use('decimal')}(${q}${a ? `, { precision: ${a}${b ? `, scale: ${b}` : ''} }` : ''})`; break;
      case 'boolean': expr = `${use('boolean')}(${q})`; break;
      case 'datetime': expr = `${use('datetime')}(${q})`; break;
      case 'date': expr = `${use('date')}(${q})`; break;
      case 'time': expr = `${use('time')}(${q})`; break;
      case 'json': expr = `${use('json')}(${q})`; break;
      default: expr = baseType(c.type) === 'text' ? `${use('text')}(${q})` : `${use('varchar')}(${q}, { length: ${a ?? 255} })`;
    }
  } else {
    switch (k) {
      case 'int': case 'bigint': expr = `${use('integer')}(${q})`; break;
      case 'float': case 'decimal': expr = `${use('real')}(${q})`; break;
      case 'boolean': expr = `${use('integer')}(${q}, { mode: 'boolean' })`; break;
      case 'datetime': case 'date': expr = `${use('text')}(${q})`; break;
      case 'bytes': expr = `${use('blob')}(${q})`; break;
      default: expr = `${use('text')}(${q})`;
    }
  }
  const chain: string[] = [];
  const solePk = t.pk.length === 1 && t.pk[0] === c.name;
  if (solePk) chain.push(dialect === 'sqlite' && c.auto ? 'primaryKey({ autoIncrement: true })' : 'primaryKey()');
  if (c.auto && dialect === 'postgres') chain.push('generatedByDefaultAsIdentity()');
  else if (c.auto && dialect === 'mysql') chain.push('autoincrement()');
  if (c.notNull && !solePk) chain.push('notNull()');
  if (c.unique && !solePk) chain.push('unique()');
  if (c.default !== undefined) {
    const v = c.default;
    if (isNow(v)) chain.push('defaultNow()');
    else if (isNumberLiteral(v) || /^(true|false)$/i.test(v)) chain.push(`default(${v.toLowerCase()})`);
    else if (/^[\w$]+\(.*\)$/.test(v)) { uses.add('sql'); chain.push(`default(sql\`${v}\`)`); }
    else chain.push(`default(${str(stripQuotes(v))})`);
  } else if (solePk && k === 'uuid' && dialect === 'postgres') chain.push('defaultRandom()');
  return expr + chain.map((x) => `.${x}`).join('');
}

export function toDrizzle(d: ParsedDiagram, dialect?: SqlDialect, tables?: string[], includeRelated = false): string {
  const dia = dialect ?? (d.directives.dialect as SqlDialect | undefined) ?? 'postgres';
  const schema = buildSchema(d);
  const list = tablesFor(schema, tables, includeRelated);
  const spec = DRIZZLE[dia];
  const uses = new Set<string>([spec.table]);
  const names = new Map(list.map((t) => [t.id, camel(t.id)]));
  const hasSelfRef = list.some((t) => t.fks.some((f) => f.refTable === t.id));
  const body = list.map((t) => {
    const cols = t.columns.map((c) => {
      let line = drizzleColumn(c, t, dia, uses);
      const fk = t.fks.find((f) => f.cols[0] === c.name);
      if (fk) {
        const target = `${names.get(fk.refTable) ?? camel(fk.refTable)}.${camel(fk.refCols[0])}`;
        const action = fk.onDelete ? `, { onDelete: ${str(fk.onDelete.toLowerCase())} }` : '';
        line += fk.refTable === t.id ? `.references((): ${spec.any} => ${target}${action})` : `.references(() => ${target}${action})`;
      }
      return `  ${camel(c.name)}: ${line},`;
    });
    const extras: string[] = [];
    if (t.pk.length > 1) { uses.add('primaryKey'); extras.push(`primaryKey({ columns: [${t.pk.map((p) => `t.${camel(p)}`).join(', ')}] })`); }
    for (const u of t.uniques) { uses.add('unique'); extras.push(`unique().on(${u.map((p) => `t.${camel(p)}`).join(', ')})`); }
    for (const ix of t.indexes) { uses.add('index'); extras.push(`index(${str(`idx_${t.id}_${ix.cols.join('_')}`)}).on(${ix.cols.map((p) => `t.${camel(p)}`).join(', ')})`); }
    for (const c of t.columns) if (c.index && !c.unique) { uses.add('index'); extras.push(`index(${str(`idx_${t.id}_${c.name}`)}).on(t.${camel(c.name)})`); }
    const third = extras.length ? `, (t) => [\n${extras.map((e) => `  ${e},`).join('\n')}\n]` : '';
    return `export const ${names.get(t.id)} = ${spec.table}(${str(t.id)}, {\n${cols.join('\n')}\n}${third});`;
  });
  if (hasSelfRef) uses.add(spec.any);
  const sqlImport = uses.delete('sql') ? "import { sql } from 'drizzle-orm';\n" : '';
  const typeNames = [...uses].filter((u) => u === spec.any);
  const fnNames = [...uses].filter((u) => u !== spec.any).sort();
  const imports = `${sqlImport}import { ${[...fnNames, ...typeNames.map((n) => `type ${n}`)].join(', ')} } from '${spec.pkg}';\n`;
  return `${imports}\n${body.join('\n\n')}\n`;
}

// ---- TypeORM ----

const TS_TYPE: Record<Kind, string> = { string: 'string', int: 'number', bigint: 'string', float: 'number', decimal: 'string', boolean: 'boolean', datetime: 'Date', date: 'Date', time: 'string', json: 'Record<string, unknown>', bytes: 'Buffer', uuid: 'string', objectid: 'string' };

export function toTypeOrm(d: ParsedDiagram, tables?: string[], includeRelated = false): string {
  const schema = buildSchema(d);
  const list = tablesFor(schema, tables, includeRelated);
  const inSet = new Set(list.map((t) => t.id));
  const used = new Set(['Entity', 'Column']);
  const back = new Map<string, string[]>();
  const claimed = new Map<string, Set<string>>(list.map((t) => [t.id, new Set(t.columns.map((c) => c.name))]));
  const claim = (table: string, want: string) => { const s = claimed.get(table) ?? new Set(); let n = want; for (let i = 2; s.has(n); i++) n = `${want}${i}`; s.add(n); claimed.set(table, s); return n; };
  const relField = new Map<string, string>();
  for (const t of list) for (const fk of t.fks) relField.set(`${t.id}.${fk.cols[0]}`, claim(t.id, camel(fk.cols[0].replace(/_?id$/i, '')) || camel(fk.refTable)));
  const backName = new Map<string, string>();
  for (const t of list) for (const fk of t.fks) if (inSet.has(fk.refTable)) backName.set(`${t.id}.${fk.cols[0]}`, claim(fk.refTable, camel(t.id)));

  const classes = list.map((t) => {
    const lines: string[] = [];
    for (const c of t.columns) {
      const k = kindOf(c.type);
      const ts = TS_TYPE[k];
      const solePk = t.pk.length === 1 && t.pk[0] === c.name;
      let deco: string;
      if (solePk && (c.auto || (k === 'uuid' && c.default === undefined))) {
        used.add('PrimaryGeneratedColumn');
        deco = `@PrimaryGeneratedColumn(${k === 'uuid' ? "'uuid'" : ''})`;
      } else if (t.pk.includes(c.name)) {
        used.add('PrimaryColumn');
        deco = `@PrimaryColumn(${typeOrmOptions(c, k, false)})`;
      } else {
        deco = `@Column(${typeOrmOptions(c, k, true)})`;
      }
      lines.push(`  ${deco}\n  ${c.name}${c.notNull ? '!' : '?'}: ${ts}${c.notNull ? '' : ' | null'};`);
    }
    for (const fk of t.fks) {
      if (!inSet.has(fk.refTable)) continue;
      const parent = modelName(fk.refTable);
      const col = t.columns.find((c) => c.name === fk.cols[0])!;
      const field = relField.get(`${t.id}.${fk.cols[0]}`)!;
      const bk = backName.get(`${t.id}.${fk.cols[0]}`)!;
      const opt = [`onDelete: '${fk.onDelete ?? 'NO ACTION'}'`, `nullable: ${!col.notNull}`].join(', ');
      used.add(fk.unique ? 'OneToOne' : 'ManyToOne'); used.add('JoinColumn');
      lines.push(`  @${fk.unique ? 'OneToOne' : 'ManyToOne'}(() => ${parent}, (p) => p.${bk}, { ${opt} })\n  @JoinColumn({ name: ${str(fk.cols[0])}, referencedColumnName: ${str(fk.refCols[0])} })\n  ${field}!: ${parent}${col.notNull ? '' : ' | null'};`);
      used.add(fk.unique ? 'OneToOne' : 'OneToMany');
      back.set(fk.refTable, [...(back.get(fk.refTable) ?? []), `  @${fk.unique ? 'OneToOne' : 'OneToMany'}(() => ${modelName(t.id)}, (c) => c.${field})\n  ${bk}!: ${modelName(t.id)}${fk.unique ? ' | null' : '[]'};`]);
    }
    return { t, lines };
  });
  const out = classes.map(({ t, lines }) => {
    const idx = [
      ...t.uniques.map((u) => `@Index([${u.map(str).join(', ')}], { unique: true })`),
      ...t.indexes.map((ix) => `@Index([${ix.cols.map(str).join(', ')}])`),
    ];
    if (idx.length) used.add('Index');
    return `${idx.join('\n')}${idx.length ? '\n' : ''}@Entity(${str(t.id)})\nexport class ${modelName(t.id)} {\n${[...lines, ...(back.get(t.id) ?? [])].join('\n\n')}\n}`;
  });
  return `import { ${[...used].sort().join(', ')} } from 'typeorm';\n\n${out.join('\n\n')}\n`;
}

function typeOrmOptions(c: SchemaColumn, k: Kind, nullable: boolean): string {
  const o: string[] = [];
  const [a, b] = typeArgs(c.type);
  const base = baseType(c.type);
  const colType: Partial<Record<Kind, string>> = { uuid: 'uuid', int: 'int', bigint: 'bigint', float: 'double precision', boolean: 'boolean', datetime: base === 'timestamptz' ? 'timestamptz' : 'timestamp', date: 'date', time: 'time', json: base === 'jsonb' ? 'jsonb' : 'json', bytes: 'bytea', decimal: 'numeric' };
  if (k === 'string') o.push(base === 'varchar' ? `type: 'varchar', length: ${a ?? 255}` : "type: 'text'");
  else o.push(`type: '${colType[k] ?? 'text'}'`);
  if (k === 'decimal' && a) o.push(`precision: ${a}${b ? `, scale: ${b}` : ''}`);
  if (nullable && !c.notNull) o.push('nullable: true');
  if (c.unique) o.push('unique: true');
  if (c.default !== undefined) o.push(isNow(c.default) ? "default: () => 'CURRENT_TIMESTAMP'" : isNumberLiteral(c.default) || /^(true|false)$/i.test(c.default) ? `default: ${c.default.toLowerCase()}` : `default: ${str(stripQuotes(c.default))}`);
  return `{ ${o.join(', ')} }`;
}

// ---- document fields ----

export interface Field { col: ErdColumn; children: Field[] }
/** Rebuilds the nesting of a collection's fields from their flat list. */
export function fieldTree(t: ErdTable): Field[] {
  const roots: Field[] = [];
  const stack: Field[] = [];
  for (const col of t.columns) {
    const f: Field = { col, children: [] };
    stack.length = col.depth;
    (col.depth ? stack[col.depth - 1]?.children ?? roots : roots).push(f);
    stack[col.depth] = f;
  }
  return roots;
}
const refName = (col: ErdColumn) => (col.ref ? modelName(col.ref.table) : undefined);

// ---- Mongoose ----

const MONGOOSE_TYPE: Record<Kind, string> = { string: 'String', int: 'Number', bigint: 'Number', float: 'Number', decimal: 'Schema.Types.Decimal128', boolean: 'Boolean', datetime: 'Date', date: 'Date', time: 'String', json: 'Schema.Types.Mixed', bytes: 'Buffer', uuid: 'Schema.Types.UUID', objectid: 'Schema.Types.ObjectId' };

function mongooseField(f: Field, indent: string): string {
  const { col } = f;
  const inner = indent + '  ';
  if (col.container) {
    const obj = `{\n${f.children.map((c) => `${inner}${jsKey(c.col.name)}: ${mongooseField(c, inner)},`).join('\n')}\n${indent}}`;
    return col.array ? `[${obj}]` : obj;
  }
  const kind = kindOf(col.type.replace(/\[\]$/, '').replace(/^ref\(.*\)$/i, 'objectId'));
  const type = MONGOOSE_TYPE[kind];
  const opts: string[] = [`type: ${type}`];
  if (col.ref) opts.push(`ref: ${str(refName(col)!)}`);
  if (col.notNull && !col.pk) opts.push('required: true');
  if (col.unique) opts.push('unique: true');
  if (col.index) opts.push('index: true');
  if (col.default !== undefined) opts.push(isNow(col.default) ? 'default: Date.now' : isNumberLiteral(col.default) || /^(true|false)$/i.test(col.default) ? `default: ${col.default.toLowerCase()}` : `default: ${str(stripQuotes(col.default))}`);
  const one = opts.length === 1 ? type : `{ ${opts.join(', ')} }`;
  return col.array ? `[${one}]` : one;
}

export function toMongoose(d: ParsedDiagram, tables?: string[], includeRelated = false): string {
  const chosen = pickTables(d, tables, includeRelated);
  const blocks = chosen.map((t) => {
    const roots = fieldTree(t);
    const pk = roots.find((f) => f.col.pk);
    const customId = pk && kindOf(pk.col.type) !== 'objectid' ? pk : undefined;
    const fields = roots.filter((f) => f !== pk || customId).map((f) => `  ${jsKey(f === customId ? '_id' : f.col.name)}: ${mongooseField(f, '  ')},`);
    const name = modelName(t.id);
    const idx = [
      ...t.indexes.map((ix) => `${camel(modelName(t.id))}Schema.index({ ${ix.cols.map((c) => `${jsKey(c)}: 1`).join(', ')} }${ix.unique ? ', { unique: true }' : ''});`),
    ];
    return `const ${camel(modelName(t.id))}Schema = new Schema({\n${fields.join('\n')}\n}${t.props.timestamps === 'true' ? ', { timestamps: true }' : ''});${idx.length ? `\n${idx.join('\n')}` : ''}\n\nexport const ${name} = model(${str(name)}, ${camel(modelName(t.id))}Schema);`;
  });
  return `import { Schema, model } from 'mongoose';\n\n${blocks.join('\n\n')}\n`;
}

/** The diagram's own tables for a document or relational copy, with what they reference when asked. */
export function pickTables(d: ParsedDiagram, ids?: string[], related = false): ErdTable[] {
  if (!ids?.length) return d.tables;
  const want = new Set(ids);
  if (related) {
    const queue = [...want];
    while (queue.length) {
      const t = d.tables.find((k) => k.id === queue.pop());
      for (const c of t?.columns ?? []) if (c.ref && !want.has(c.ref.table) && d.tables.some((k) => k.id === c.ref!.table)) { want.add(c.ref.table); queue.push(c.ref.table); }
    }
  }
  return d.tables.filter((t) => want.has(t.id));
}

// ---- TypeScript types ----

function tsField(f: Field, docs: boolean, indent: string): string {
  const { col } = f;
  let type: string;
  if (col.container) type = `{\n${f.children.map((c) => `${indent}  ${tsField(c, docs, indent + '  ')};`).join('\n')}\n${indent}}`;
  else type = TS_TYPE[kindOf(col.type.replace(/\[\]$/, '').replace(/^ref\(.*\)$/i, 'objectId'))];
  if (col.array) type = `${type}[]`;
  const optional = docs ? !col.notNull && !col.pk : false;
  const nullable = !docs && !col.notNull && !col.pk;
  return `${jsKey(col.name)}${optional ? '?' : ''}: ${type}${nullable ? ' | null' : ''}`;
}

export function toTypeScript(d: ParsedDiagram, tables?: string[], includeRelated = false): string {
  const docs = d.type === 'docdb';
  return pickTables(d, tables, includeRelated).map((t) => `export interface ${modelName(t.id)} {\n${fieldTree(t).map((f) => `  ${tsField(f, docs, '  ')};`).join('\n')}\n}`).join('\n\n') + '\n';
}

// ---- JSON Schema ----

function jsonType(col: ErdColumn, docs: boolean): Record<string, unknown> {
  const k = kindOf(col.type.replace(/\[\]$/, '').replace(/^ref\(.*\)$/i, 'objectId'));
  if (docs) {
    const bson: Record<Kind, string> = { string: 'string', int: 'int', bigint: 'long', float: 'double', decimal: 'decimal', boolean: 'bool', datetime: 'date', date: 'date', time: 'string', json: 'object', bytes: 'binData', uuid: 'binData', objectid: 'objectId' };
    return { bsonType: bson[k] };
  }
  const base: Record<Kind, Record<string, unknown>> = {
    string: { type: 'string' }, int: { type: 'integer' }, bigint: { type: 'integer' }, float: { type: 'number' }, decimal: { type: 'string' }, boolean: { type: 'boolean' },
    datetime: { type: 'string', format: 'date-time' }, date: { type: 'string', format: 'date' }, time: { type: 'string', format: 'time' }, json: { type: 'object' }, bytes: { type: 'string', contentEncoding: 'base64' }, uuid: { type: 'string', format: 'uuid' }, objectid: { type: 'string' },
  };
  return { ...base[k] };
}

export function jsonObject(fields: Field[], docs: boolean): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const f of fields) {
    const { col } = f;
    let schema: Record<string, unknown>;
    if (col.container) schema = jsonObject(f.children, docs);
    else schema = jsonType(col, docs);
    if (col.array) schema = docs ? { bsonType: 'array', items: schema } : { type: 'array', items: schema };
    if (!col.notNull && !docs && !col.pk && !col.container) schema = { ...schema, type: [schema.type, 'null'] };
    properties[col.name] = schema;
    if (col.notNull || col.pk) required.push(col.name);
  }
  return docs ? { bsonType: 'object', ...(required.length ? { required } : {}), properties } : { type: 'object', ...(required.length ? { required } : {}), properties, additionalProperties: false };
}

/** JSON Schema for each table; for collections, the `$jsonSchema` validator MongoDB takes. */
export function toJsonSchema(d: ParsedDiagram, tables?: string[], includeRelated = false): string {
  const docs = d.type === 'docdb';
  const out: Record<string, unknown> = {};
  for (const t of pickTables(d, tables, includeRelated)) {
    const body = jsonObject(fieldTree(t), docs);
    out[t.id] = docs ? { $jsonSchema: body } : { $schema: 'https://json-schema.org/draft/2020-12/schema', title: modelName(t.id), ...body };
  }
  return JSON.stringify(out, null, 2) + '\n';
}

// ---- a table as a plain JavaScript object ----

function jsColumn(c: SchemaColumn, t: SchemaTable): string {
  const parts = [`type: ${str(c.type)}`];
  if (t.pk.length === 1 && t.pk[0] === c.name) parts.push('primaryKey: true');
  if (c.auto) parts.push('autoIncrement: true');
  parts.push(`nullable: ${!c.notNull}`);
  if (c.unique && !t.pk.includes(c.name)) parts.push('unique: true');
  if (c.default !== undefined) parts.push(`default: ${isNumberLiteral(c.default) ? c.default : /^(true|false)$/i.test(c.default) ? c.default.toLowerCase() : str(c.default)}`);
  if (c.check) parts.push(`check: ${str(c.check)}`);
  const fk = t.fks.find((f) => f.cols[0] === c.name);
  if (fk) parts.push(`references: { table: ${str(fk.refTable)}, column: ${str(fk.refCols[0])}${fk.onDelete ? `, onDelete: ${str(fk.onDelete)}` : ''} }`);
  return `{ ${parts.join(', ')} }`;
}

/** Relational tables as plain objects (name, columns, keys, relations); collections as Mongoose schemas. */
export function toJavaScript(d: ParsedDiagram, tables?: string[], includeRelated = false): string {
  if (d.type === 'docdb') return toMongoose(d, tables, includeRelated);
  const schema = buildSchema(d);
  const list = tablesFor(schema, tables, includeRelated);
  return list.map((t) => {
    const lines = [`  name: ${str(t.id)},`, '  columns: {', ...t.columns.map((c) => `    ${jsKey(c.name)}: ${jsColumn(c, t)},`), '  },'];
    if (t.pk.length) lines.push(`  primaryKey: [${t.pk.map(str).join(', ')}],`);
    if (t.uniques.length) lines.push(`  unique: [${t.uniques.map((u) => `[${u.map(str).join(', ')}]`).join(', ')}],`);
    const idx = [...t.indexes.map((i) => i.cols), ...t.columns.filter((c) => c.index && !c.unique).map((c) => [c.name])];
    if (idx.length) lines.push(`  indexes: [${idx.map((u) => `[${u.map(str).join(', ')}]`).join(', ')}],`);
    const rels: string[] = [];
    for (const fk of t.fks) rels.push(`    ${jsKey(camel(fk.cols[0].replace(/_?id$/i, '')) || camel(fk.refTable))}: { type: 'belongsTo', table: ${str(fk.refTable)}, foreignKey: ${str(fk.cols[0])}, references: ${str(fk.refCols[0])} },`);
    for (const other of list) for (const fk of other.fks) if (fk.refTable === t.id && other.id !== t.id) rels.push(`    ${jsKey(camel(other.id))}: { type: ${str(fk.unique ? 'hasOne' : 'hasMany')}, table: ${str(other.id)}, foreignKey: ${str(fk.cols[0])}, references: ${str(fk.refCols[0])} },`);
    if (rels.length) lines.push('  relations: {', ...rels, '  },');
    return `export const ${camel(t.id)} = {\n${lines.join('\n')}\n};`;
  }).join('\n\n') + '\n';
}

