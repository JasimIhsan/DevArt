// SQL out and in: CREATE TABLE statements for a database diagram (Postgres, MySQL, SQLite, or portable SQL),
// and a reader that turns CREATE TABLE statements back into diagram code.
import { buildSchema, creationOrder, parentsOf, type Schema, type SchemaColumn, type SchemaTable } from './dbSchema.ts';
import { formatColumn } from './dbModel.ts';
import type { ParsedDiagram } from './dsl.ts';
import type { SqlDialect } from './types.ts';

/** `ansi` is portable SQL with no vendor types, for the plain "SQL" copy. */
export type SqlFlavor = SqlDialect | 'ansi';

export interface SqlOptions {
  dialect?: SqlFlavor;
  /** Only these tables (the rest of the design is left out). */
  tables?: string[];
  /** With `tables`: also the tables they depend on (parents and many-to-many partners), so the output runs on its own. */
  includeRelated?: boolean;
  /** Add `IF NOT EXISTS`. */
  ifNotExists?: boolean;
}

// ---- names ----

const RESERVED = new Set(['user', 'order', 'group', 'table', 'select', 'where', 'from', 'index', 'key', 'primary', 'references', 'check', 'default', 'column', 'constraint', 'unique', 'limit', 'offset', 'desc', 'asc', 'join', 'left', 'right', 'by', 'as', 'to', 'all', 'and', 'or', 'not', 'null', 'in', 'is', 'like', 'case', 'when', 'then', 'end', 'values', 'update', 'delete', 'insert', 'into', 'set', 'create', 'drop', 'alter', 'grant', 'union', 'having', 'distinct', 'trigger', 'view', 'rank', 'row', 'rows', 'range', 'time', 'timestamp', 'date']);
export const isReservedWord = (s: string) => RESERVED.has(s.toLowerCase());

export function quoteIdent(name: string, flavor: SqlFlavor) {
  if (/^[a-z_][a-z0-9_]*$/.test(name) && !RESERVED.has(name)) return name;
  return flavor === 'mysql' ? `\`${name.replace(/`/g, '``')}\`` : `"${name.replace(/"/g, '""')}"`;
}

// ---- types ----

function splitType(type: string): { base: string; args: string } {
  const m = /^([^(]*)(\(.*\))?$/.exec(type.trim().replace(/\[\]$/, ''));
  return { base: (m?.[1] ?? type).trim().toLowerCase(), args: (m?.[2] ?? '').replace(/\s+/g, '') };
}

/** The type to write for a column type as written in the diagram, in the given SQL flavour. */
export function sqlType(type: string, flavor: SqlFlavor): string {
  const out = rawSqlType(type, flavor);
  return flavor === 'postgres' ? out.toLowerCase() : out;
}
function rawSqlType(type: string, flavor: SqlFlavor): string {
  const { base, args } = splitType(type);
  const f = flavor;
  switch (base) {
    case 'uuid': return f === 'postgres' ? 'uuid' : f === 'sqlite' ? 'TEXT' : 'CHAR(36)';
    case 'objectid': return f === 'mysql' ? 'CHAR(24)' : f === 'sqlite' ? 'TEXT' : 'VARCHAR(24)';
    case 'string': return f === 'postgres' ? 'text' : f === 'sqlite' ? 'TEXT' : 'VARCHAR(255)';
    case 'text': return f === 'postgres' ? 'text' : 'TEXT';
    case 'varchar': case 'char': case 'character': return f === 'sqlite' ? 'TEXT' : `${base === 'varchar' ? 'VARCHAR' : 'CHAR'}${args || (base === 'varchar' ? '(255)' : '(1)')}`;
    case 'int': case 'integer': case 'int4': return f === 'mysql' ? 'INT' : 'INTEGER';
    case 'smallint': case 'int2': return f === 'sqlite' ? 'INTEGER' : 'SMALLINT';
    case 'bigint': case 'int8': case 'long': return f === 'sqlite' ? 'INTEGER' : 'BIGINT';
    case 'bool': case 'boolean': return f === 'mysql' ? 'TINYINT(1)' : f === 'sqlite' ? 'INTEGER' : 'BOOLEAN';
    case 'float': case 'double': case 'real': case 'number': return f === 'postgres' ? 'double precision' : f === 'sqlite' ? 'REAL' : 'DOUBLE';
    case 'decimal': case 'numeric': case 'money': return f === 'sqlite' ? 'NUMERIC' : `${f === 'mysql' ? 'DECIMAL' : 'NUMERIC'}${args}`;
    case 'date': return f === 'sqlite' ? 'TEXT' : 'DATE';
    case 'time': return f === 'sqlite' ? 'TEXT' : 'TIME';
    case 'timestamp': case 'datetime': return f === 'postgres' ? 'timestamp' : f === 'mysql' ? 'DATETIME' : f === 'sqlite' ? 'TEXT' : 'TIMESTAMP';
    case 'timestamptz': return f === 'postgres' ? 'timestamptz' : f === 'mysql' ? 'DATETIME' : f === 'sqlite' ? 'TEXT' : 'TIMESTAMP WITH TIME ZONE';
    case 'json': return f === 'sqlite' ? 'TEXT' : 'JSON';
    case 'jsonb': return f === 'postgres' ? 'jsonb' : f === 'sqlite' ? 'TEXT' : 'JSON';
    case 'bytes': case 'blob': case 'bytea': case 'binary': return f === 'postgres' ? 'bytea' : 'BLOB';
    default: return base ? `${base.toUpperCase()}${args}` : 'TEXT';
  }
}

/** A default value as SQL: numbers, booleans, null and function calls as they are, anything else as a string. */
function sqlDefault(value: string, flavor: SqlFlavor) {
  const v = value.trim();
  if (/^(now\(\)|current_timestamp(\(\))?)$/i.test(v)) return flavor === 'postgres' ? 'now()' : 'CURRENT_TIMESTAMP';
  if (/^-?\d+(\.\d+)?$/.test(v) || /^(true|false|null)$/i.test(v)) return v.toUpperCase() === v || /^-?\d/.test(v) ? v : v.toUpperCase();
  if (/^[\w$]+\(.*\)$/.test(v) || /^current_\w+$/i.test(v)) return v;
  return `'${v.replace(/'/g, "''")}'`;
}

// ---- statements ----

const idents = (cols: string[], f: SqlFlavor) => cols.map((c) => quoteIdent(c, f)).join(', ');

function columnSql(t: SchemaTable, c: SchemaColumn, f: SqlFlavor): string {
  const single = t.pk.length === 1 && t.pk[0] === c.name;
  const parts = [quoteIdent(c.name, f)];
  // SQLite only allows AUTOINCREMENT on a one-column INTEGER PRIMARY KEY, written inline.
  if (f === 'sqlite' && c.auto && single) return `${parts[0]} INTEGER PRIMARY KEY AUTOINCREMENT`;
  parts.push(sqlType(c.type, f));
  // An identity column is never null, so Postgres leaves NOT NULL out.
  if (c.notNull && !(c.auto && f !== 'mysql')) parts.push('NOT NULL');
  if (c.auto) parts.push(f === 'mysql' ? 'AUTO_INCREMENT' : 'GENERATED BY DEFAULT AS IDENTITY');
  if (c.unique && !single) parts.push('UNIQUE');
  if (c.default !== undefined) parts.push(`DEFAULT ${sqlDefault(c.default, f)}`);
  else if (f === 'postgres' && single && /^uuid$/i.test(splitType(c.type).base)) parts.push('DEFAULT gen_random_uuid()');
  if (c.check) parts.push(`CHECK (${c.check})`);
  return parts.join(' ');
}

function fkSql(t: SchemaTable, fk: SchemaTable['fks'][number], f: SqlFlavor) {
  const clause = `FOREIGN KEY (${idents(fk.cols, f)}) REFERENCES ${quoteIdent(fk.refTable, f)} (${idents(fk.refCols, f)})${fk.onDelete ? ` ON DELETE ${fk.onDelete}` : ''}`;
  return `CONSTRAINT ${quoteIdent(fk.name, f)} ${clause}`;
}

/** The statements that create one table: the table, then its indexes and (Postgres) comments. */
function tableStatements(t: SchemaTable, f: SqlFlavor, created: Set<string>, inOutput: Set<string>, deferred: string[], ifNotExists: boolean): string[] {
  const lines = t.columns.map((c) => columnSql(t, c, f));
  const inlinePk = f === 'sqlite' && t.pk.length === 1 && t.columns.find((c) => c.name === t.pk[0])?.auto;
  if (t.pk.length && !inlinePk) lines.push(`PRIMARY KEY (${idents(t.pk, f)})`);
  for (const u of t.uniques) lines.push(`UNIQUE (${idents(u, f)})`);
  for (const fk of t.fks) {
    // A key to a table that doesn't exist yet (a cycle) is added after both exist.
    // A table outside this output is assumed to exist already, so its key stays inline.
    if (fk.refTable === t.id || created.has(fk.refTable) || !inOutput.has(fk.refTable)) lines.push(fkSql(t, fk, f));
    else if (f !== 'sqlite') deferred.push(`ALTER TABLE ${quoteIdent(t.id, f)} ADD ${fkSql(t, fk, f)};`);
    else lines.push(fkSql(t, fk, f));
  }
  const out = [`CREATE TABLE ${ifNotExists ? 'IF NOT EXISTS ' : ''}${quoteIdent(t.id, f)} (\n${lines.map((l) => `  ${l}`).join(',\n')}\n);`];
  for (const c of t.columns) {
    if (c.index && !c.unique && !t.pk.includes(c.name)) out.push(`CREATE INDEX ${quoteIdent(`idx_${t.id}_${c.name}`, f)} ON ${quoteIdent(t.id, f)} (${quoteIdent(c.name, f)});`);
  }
  for (const ix of t.indexes) out.push(`CREATE INDEX ${quoteIdent(`idx_${t.id}_${ix.cols.join('_')}`, f)} ON ${quoteIdent(t.id, f)} (${idents(ix.cols, f)});`);
  // Foreign key columns are looked up by their parent's key, so each gets an index unless one already covers it.
  if (f === 'mysql') { /* InnoDB indexes foreign keys itself. */ } else {
    for (const fk of t.fks) {
      const covered = t.pk[0] === fk.cols[0] || t.columns.find((c) => c.name === fk.cols[0])?.unique || t.columns.find((c) => c.name === fk.cols[0])?.index || t.indexes.some((ix) => ix.cols[0] === fk.cols[0]);
      if (!covered && !t.join) out.push(`CREATE INDEX ${quoteIdent(`idx_${t.id}_${fk.cols[0]}`, f)} ON ${quoteIdent(t.id, f)} (${idents(fk.cols, f)});`);
    }
  }
  if (f === 'postgres' && t.description) out.push(`COMMENT ON TABLE ${quoteIdent(t.id, f)} IS '${t.description.replace(/'/g, "''")}';`);
  return out;
}

/** Which tables to write: the chosen ones, plus what they need to run on their own when `includeRelated` is set. */
export function tablesFor(schema: Schema, ids?: string[], includeRelated = false): SchemaTable[] {
  if (!ids?.length) return creationOrder(schema.tables);
  const want = new Set(ids.filter((i) => schema.byId.has(i)));
  if (includeRelated) {
    const queue = [...want];
    while (queue.length) {
      const t = schema.byId.get(queue.pop()!)!;
      const add = (id: string) => { if (!want.has(id) && schema.byId.has(id)) { want.add(id); queue.push(id); } };
      for (const p of parentsOf(t)) add(p);
      // A join table belongs to both of its tables, so it comes along with either of them.
      for (const j of schema.tables) if (j.join && (j.join.a === t.id || j.join.b === t.id)) { add(j.join.a); add(j.join.b); add(j.id); }
    }
  }
  // A join table is written when both of its tables are.
  for (const j of schema.tables) if (j.join && want.has(j.join.a) && want.has(j.join.b)) want.add(j.id);
  return creationOrder(schema.tables.filter((t) => want.has(t.id)));
}

/** CREATE TABLE statements for a database diagram, or for some of its tables. Document diagrams have no SQL form. */
export function toSql(d: ParsedDiagram, opts: SqlOptions = {}): string {
  if (d.type === 'docdb') return '-- SQL export is for relational diagrams. Use the JSON Schema or Mongoose export for documents.';
  const f: SqlFlavor = opts.dialect ?? (d.directives.dialect as SqlDialect | undefined) ?? 'postgres';
  const schema = buildSchema(d);
  const list = tablesFor(schema, opts.tables, opts.includeRelated);
  const created = new Set<string>();
  const inOutput = new Set(list.map((t) => t.id));
  const deferred: string[] = [];
  const blocks: string[] = [];
  for (const t of list) {
    blocks.push(tableStatements(t, f, created, inOutput, deferred, !!opts.ifNotExists).join('\n'));
    created.add(t.id);
  }
  if (deferred.length) blocks.push(deferred.join('\n'));
  return blocks.join('\n\n') + (blocks.length ? '\n' : '');
}

// ---- reading SQL ----

export interface SqlImport { code: string; tables: number; relations: number; skipped: string[] }

/** Splits text on a separator that is outside quotes and parentheses. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0, quote = '', cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { cur += c; if (c === quote) quote = ''; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; cur += c; continue; }
    if (c === '[' && /[\s(,]/.test(s[i - 1] ?? ' ')) { const end = s.indexOf(']', i); if (end > i) { cur += s.slice(i, end + 1); i = end; continue; } }
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === sep && depth === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Statements a dump is full of that say nothing about the design, so they are not worth reporting as skipped. */
const HARMLESS = /^(set|reset|select|begin|commit|start transaction|grant|revoke|analyze|vacuum|comment on|create (extension|schema|sequence|type|domain)|alter (sequence|schema|type|extension)|alter table .* owner to|alter table .* alter column .* (set default|add generated))\b/i;
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^'])--[^\n]*/g, '$1');
const unq = (s: string) => s.trim().replace(/^["`[]|["`\]]$/g, '').replace(/""/g, '"');
/** `public."users"` and `users` both give `users`. */
const bare = (s: string) => unq(s.trim().split('.').pop()!.trim());
const colList = (s: string) => splitTop(s, ',').map((x) => unq(x.trim().split(/\s+/)[0]));

const TYPE_ALIASES: [RegExp, string][] = [
  [/^character varying/, 'varchar'], [/^timestamp\s*(\(\d+\))?\s*with time zone$/, 'timestamptz'], [/^timestamp\s*(\(\d+\))?\s*(without time zone)?$/, 'timestamp'],
  [/^time\s*(\(\d+\))?\s*(with(out)? time zone)?$/, 'time'], [/^double precision$/, 'double'], [/^int(eger)?$|^int4$/, 'int'], [/^tinyint\(1\)$/, 'boolean'],
];
function normalizeType(raw: string) {
  let t = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  const arr = /\[\]$/.test(t) ? '[]' : '';
  t = t.replace(/\[\]$/, '');
  for (const [re, to] of TYPE_ALIASES) {
    if (re.test(t)) { t = t.replace(re, (m) => (to === 'varchar' ? 'varchar' : to)); break; }
  }
  return t.replace(/\s*\(\s*/g, '(').replace(/\s*,\s*/g, ', ').replace(/\s*\)/g, ')').replace(/\s+/g, '') + arr;
}

const CONSTRAINT_WORDS = /^(not|null|primary|references|unique|default|check|constraint|generated|auto_increment|autoincrement|collate|comment|on|as|key|identity)$/i;

interface Col { name: string; type: string; pk: boolean; notNull: boolean; unique: boolean; auto: boolean; default?: string; check?: string; ref?: { table: string; col?: string } }
interface Tbl { name: string; cols: Col[]; pk: string[]; uniques: string[][]; indexes: string[][]; fks: { cols: string[]; table: string; refs: string[] }[] }

function parseColumnDef(text: string): Col | null {
  const m = /^("[^"]+"|`[^`]+`|\[[^\]]+\]|[\w$]+)\s+(.*)$/s.exec(text.trim());
  if (!m) return null;
  const col: Col = { name: unq(m[1]), type: '', pk: false, notNull: false, unique: false, auto: false };
  let rest = m[2].trim();
  // The type runs up to the first constraint word, keeping a parenthesised size with it.
  const typeTokens: string[] = [];
  while (rest) {
    const w = /^[^\s(]+/.exec(rest)?.[0] ?? '';
    if (!w || CONSTRAINT_WORDS.test(w)) break;
    let tok = w;
    let after = rest.slice(w.length);
    const paren = /^\s*\(([^)]*)\)/.exec(after);
    if (paren) { tok += `(${paren[1]})`; after = after.slice(paren[0].length); }
    typeTokens.push(tok);
    rest = after.trim();
  }
  let type = normalizeType(typeTokens.join(' '));
  if (/^bigserial$/.test(type)) { type = 'bigint'; col.auto = true; }
  else if (/^(serial|smallserial)$/.test(type)) { type = type === 'serial' ? 'int' : 'smallint'; col.auto = true; }
  col.type = type || 'text';
  const grab = (re: RegExp) => { const x = re.exec(rest); if (x) rest = rest.replace(re, ' '); return x; };
  if (grab(/\bnot\s+null\b/i)) col.notNull = true;
  if (grab(/\bprimary\s+key\b/i)) { col.pk = true; col.notNull = true; }
  if (grab(/\bunique\b(?!\s*\()/i)) col.unique = true;
  if (grab(/\b(auto_increment|autoincrement|generated\s+(always|by\s+default)\s+as\s+identity(\s*\([^)]*\))?)/i)) col.auto = true;
  const ref = grab(/\breferences\s+("[^"]+"|`[^`]+`|[\w$.]+)\s*(?:\(\s*([^)]+?)\s*\))?/i);
  if (ref) col.ref = { table: bare(ref[1]), col: ref[2] ? unq(ref[2].split(',')[0]) : undefined };
  const chk = grab(/\bcheck\s*(\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))/i);
  if (chk) col.check = chk[1].slice(1, -1).trim();
  const def = /\bdefault\s+('(?:[^']|'')*'(?:::[\w ]+)?|\((?:[^()]|\([^()]*\))*\)|[\w$.+-]+(?:\([^)]*\))?(?:::[\w ]+)?)/i.exec(rest);
  if (def) {
    let v = def[1].replace(/::[\w ]+$/, '');
    if (v.startsWith("'")) v = v.slice(1, -1).replace(/''/g, "'");
    else if (v.startsWith('(')) v = v.slice(1, -1).trim();
    col.default = v;
  }
  return col;
}

/** Reads CREATE TABLE (and the ALTER TABLE and CREATE INDEX statements that add keys) into diagram code. */
export function fromSql(sql: string): SqlImport {
  const skipped: string[] = [];
  const tables = new Map<string, Tbl>();
  const table = (name: string) => tables.get(name);
  for (const raw of splitTop(stripComments(sql.replace(/^\\.*$/gm, '')), ';')) {
    const stmt = raw.replace(/\s+/g, ' ').trim();
    if (!stmt) continue;
    const create = /^create\s+(?:temporary\s+|temp\s+|unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?("[^"]+"|`[^`]+`|\[[^\]]+\]|[\w$.]+)\s*\((.*)\)\s*[^)]*$/is.exec(stmt);
    if (create) {
      const t: Tbl = { name: bare(create[1]), cols: [], pk: [], uniques: [], indexes: [], fks: [] };
      for (const def of splitTop(create[2], ',')) {
        const d = def.replace(/^constraint\s+("[^"]+"|`[^`]+`|[\w$]+)\s+/i, '');
        let m: RegExpExecArray | null;
        if ((m = /^primary\s+key\s*\(([^)]*)\)/i.exec(d))) t.pk.push(...colList(m[1]));
        else if ((m = /^foreign\s+key\s*\(([^)]*)\)\s*references\s+("[^"]+"|`[^`]+`|[\w$.]+)\s*(?:\(([^)]*)\))?/i.exec(d))) t.fks.push({ cols: colList(m[1]), table: bare(m[2]), refs: m[3] ? colList(m[3]) : [] });
        else if ((m = /^unique(?:\s+(?:key|index))?\s*(?:("[^"]+"|`[^`]+`|[\w$]+)\s*)?\(([^)]*)\)/i.exec(d))) t.uniques.push(colList(m[2]));
        else if ((m = /^(?:key|index)\s*(?:("[^"]+"|`[^`]+`|[\w$]+)\s*)?\(([^)]*)\)/i.exec(d))) t.indexes.push(colList(m[2]));
        else if (/^check\s*\(/i.test(d)) skipped.push(`Table-level CHECK on ${t.name}`);
        else if (/^(exclude|like|period)\b/i.test(d)) skipped.push(`${d.split(' ')[0].toUpperCase()} clause on ${t.name}`);
        else {
          const col = parseColumnDef(d);
          if (col) t.cols.push(col); else skipped.push(`Could not read "${d.slice(0, 40)}" in ${t.name}`);
        }
      }
      tables.set(t.name, t);
      continue;
    }
    let m: RegExpExecArray | null;
    if ((m = /^alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?("[^"]+"|`[^`]+`|[\w$.]+)\s+add\s+(?:constraint\s+("[^"]+"|`[^`]+`|[\w$]+)\s+)?(.*)$/i.exec(stmt))) {
      const t = table(bare(m[1]));
      const body = m[3];
      let k: RegExpExecArray | null;
      if (t && (k = /^foreign\s+key\s*\(([^)]*)\)\s*references\s+("[^"]+"|`[^`]+`|[\w$.]+)\s*(?:\(([^)]*)\))?/i.exec(body))) t.fks.push({ cols: colList(k[1]), table: bare(k[2]), refs: k[3] ? colList(k[3]) : [] });
      else if (t && (k = /^primary\s+key\s*\(([^)]*)\)/i.exec(body))) t.pk.push(...colList(k[1]));
      else if (t && (k = /^unique\s*\(([^)]*)\)/i.exec(body))) t.uniques.push(colList(k[1]));
      else skipped.push(stmt.slice(0, 60));
      continue;
    }
    if ((m = /^create\s+(unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(?:"[^"]+"|`[^`]+`|[\w$.]+)\s+on\s+(?:only\s+)?("[^"]+"|`[^`]+`|[\w$.]+)\s*(?:using\s+\w+\s*)?\(([^)]*)\)/i.exec(stmt))) {
      const t = table(bare(m[2]));
      if (t) (m[1] ? t.uniques : t.indexes).push(colList(m[3]));
      continue;
    }
    if (!HARMLESS.test(stmt)) skipped.push(stmt.slice(0, 60) + (stmt.length > 60 ? '…' : ''));
  }

  const out: string[] = [];
  let relations = 0;
  const pending: string[] = [];
  for (const t of tables.values()) {
    for (const k of t.pk) { const c = t.cols.find((x) => x.name === k); if (c) { c.pk = true; c.notNull = true; } }
    for (const fk of t.fks) {
      if (fk.cols.length === 1) {
        const c = t.cols.find((x) => x.name === fk.cols[0]);
        if (c) c.ref = { table: fk.table, col: fk.refs[0] };
      } else if (fk.cols.length > 1) {
        pending.push(`${fmt(t.name)} > ${fmt(fk.table)}`);
        skipped.push(`Composite foreign key on ${t.name} drawn as a plain relationship`);
      }
    }
    // A unique constraint on one column is just that column being unique.
    const composite: string[][] = [];
    for (const u of t.uniques) { if (u.length === 1) { const c = t.cols.find((x) => x.name === u[0]); if (c) c.unique = true; } else composite.push(u); }
    const compositePk = t.pk.length > 1;
    out.push(`${fmt(t.name)} {`);
    for (const c of t.cols) {
      if (c.ref) relations++;
      out.push(`  ${formatColumn({ name: c.name, type: c.type, pk: c.pk && !compositePk, fk: false, unique: c.unique, index: false, notNull: c.notNull && !c.pk, auto: c.auto, default: c.default, check: c.check, ref: c.ref })}`);
    }
    if (compositePk) out.push(`  pk (${t.pk.join(', ')})`);
    for (const u of composite) out.push(`  unique (${u.join(', ')})`);
    for (const ix of t.indexes) out.push(`  index (${ix.join(', ')})`);
    out.push('}');
  }
  out.push(...pending);
  relations += pending.length;
  return { code: out.join('\n'), tables: tables.size, relations, skipped };
}
const fmt = (s: string) => (/^[\w$-]+$/.test(s) ? s : `"${s.replace(/"/g, "'")}"`);

