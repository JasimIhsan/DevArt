// Sample data for a design: INSERT statements for tables, or a JSON seed for collections. Values are made up
// deterministically (the same design always gives the same rows), and foreign keys point at rows that exist.
import { buildSchema, type Schema, type SchemaColumn, type SchemaTable } from './dbSchema.ts';
import { quoteIdent, tablesFor, type SqlFlavor } from './sql.ts';
import { fieldTree, pickTables, singular, type Field } from './orm.ts';
import type { ParsedDiagram } from './dsl.ts';
import type { SqlDialect } from './types.ts';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const base = (t: string) => t.replace(/\[\]$/, '').replace(/\(.*\)$/, '').trim().toLowerCase();
const sizeOf = (t: string) => Number(/\((\d+)/.exec(t)?.[1]) || undefined;

type Value = string | number | boolean | null;

/** The made-up value for one cell: table `tableIndex`, column `c`, row `i` (from 0). */
function cell(schema: Schema, t: SchemaTable, c: SchemaColumn, i: number, rows: number): Value {
  const fk = t.fks.find((f) => f.cols[0] === c.name);
  if (fk) {
    const parent = schema.byId.get(fk.refTable);
    const pc = parent?.columns.find((k) => k.name === fk.refCols[0]);
    // A table's first row has no parent when it points at itself and may be empty.
    if (fk.refTable === t.id && !c.notNull && i === 0) return null;
    if (parent && pc) return cell(schema, parent, pc, fk.refTable === t.id ? Math.max(0, i - 1) : i % rows, rows);
  }
  const k = base(c.type);
  const n = i + 1;
  const ti = schema.tables.indexOf(t);
  const name = c.name.toLowerCase();
  if (k === 'uuid') return `00000000-0000-4000-8000-${pad(ti * 100 + n, 12)}`;
  if (['int', 'integer', 'int4', 'smallint', 'bigint', 'int8', 'long', 'serial'].includes(k)) return n;
  if (['boolean', 'bool'].includes(k)) return n % 2 === 1;
  if (['decimal', 'numeric', 'money'].includes(k)) return `${n * 10}.50`;
  if (['float', 'double', 'real', 'number'].includes(k)) return n + 0.5;
  if (k === 'date') return `2024-01-${pad(n)}`;
  if (['timestamp', 'timestamptz', 'datetime'].includes(k)) return `2024-01-${pad(n)} 12:00:00`;
  if (k === 'time') return `${pad(8 + n)}:00:00`;
  if (['json', 'jsonb'].includes(k)) return '{}';
  if (['bytes', 'blob', 'bytea', 'binary'].includes(k)) return null;
  let text = /e-?mail/.test(name) ? `user${n}@example.com` : name === 'name' || name.endsWith('_name') ? `${singular(t.id)} ${n}` : /url|link/.test(name) ? `https://example.com/${t.id}/${n}` : `${c.name} ${n}`;
  const max = sizeOf(c.type);
  if (max && text.length > max) text = text.slice(0, max);
  return text;
}

const literal = (v: Value, f: SqlFlavor) => (v === null ? 'NULL' : typeof v === 'boolean' ? (f === 'postgres' || f === 'ansi' ? (v ? 'TRUE' : 'FALSE') : v ? '1' : '0') : typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`);

export interface SampleOptions { dialect?: SqlFlavor; tables?: string[]; includeRelated?: boolean; rows?: number }

/** INSERT statements, parents first, three rows per table unless `rows` says otherwise. */
export function sampleSql(d: ParsedDiagram, opts: SampleOptions = {}): string {
  if (d.type === 'docdb') return sampleJson(d, opts);
  const f: SqlFlavor = opts.dialect ?? (d.directives.dialect as SqlDialect | undefined) ?? 'postgres';
  const rows = Math.min(Math.max(opts.rows ?? 3, 1), 50);
  const schema = buildSchema(d);
  const list = tablesFor(schema, opts.tables, opts.includeRelated);
  const at = new Map(list.map((t, i) => [t.id, i]));
  const later = (t: SchemaTable, c: SchemaColumn) => {
    const fk = t.fks.find((k) => k.cols[0] === c.name);
    return !!fk && fk.refTable !== t.id && (at.get(fk.refTable) ?? -1) > (at.get(t.id) ?? 0);
  };
  const fixes: string[] = [];
  const out = list.map((t) => {
    const pk = t.pk.length === 1 ? t.columns.find((c) => c.name === t.pk[0]) : undefined;
    const values = Array.from({ length: rows }, (_, i) => {
      const cells = t.columns.map((c) => {
        const v = cell(schema, t, c, i, rows);
        // A key to a table that is filled later (a cycle) is set afterwards, when that row exists.
        if (later(t, c) && !c.notNull && v !== null) {
          if (pk) fixes.push(`UPDATE ${quoteIdent(t.id, f)} SET ${quoteIdent(c.name, f)} = ${literal(v, f)} WHERE ${quoteIdent(pk.name, f)} = ${literal(cell(schema, t, pk, i, rows), f)};`);
          return 'NULL';
        }
        return literal(v, f);
      });
      return `  (${cells.join(', ')})`;
    });
    return `INSERT INTO ${quoteIdent(t.id, f)} (${t.columns.map((c) => quoteIdent(c.name, f)).join(', ')}) VALUES\n${values.join(',\n')};`;
  });
  if (fixes.length) out.push(fixes.join('\n'));
  return out.join('\n\n') + (out.length ? '\n' : '');
}

// ---- documents ----

const hex24 = (n: number) => n.toString(16).padStart(24, '0');

/** A JSON seed, `{ collection: [documents] }`, ready for `mongoimport` or a script. */
export function sampleJson(d: ParsedDiagram, opts: SampleOptions = {}): string {
  const rows = Math.min(Math.max(opts.rows ?? 3, 1), 50);
  const chosen = pickTables(d, opts.tables, opts.includeRelated);
  const all = d.tables;
  /** A document's primary key, in the type the collection says it has, so a reference can name it. */
  const idOf = (table: string, i: number): unknown => {
    const pk = all.find((t) => t.id === table)?.columns.find((c) => c.pk && c.depth === 0);
    const k = pk ? base(pk.type) : 'objectid';
    if (['int', 'long', 'bigint', 'integer'].includes(k)) return i + 1;
    if (k === 'objectid' || !pk) return hex24((all.findIndex((t) => t.id === table) + 1) * 256 + i + 1);
    return `${table}-${i + 1}`;
  };
  const scalar = (col: Field['col'], coll: string, i: number): unknown => {
    if (col.ref) return idOf(col.ref.table, i % rows);
    if (col.pk) return idOf(coll, i);
    const k = base(col.type);
    const n = i + 1;
    if (k === 'objectid') return hex24((all.findIndex((t) => t.id === coll) + 1) * 4096 + n);
    if (['int', 'long', 'bigint', 'integer'].includes(k)) return n;
    if (['double', 'float', 'number'].includes(k)) return n + 0.5;
    if (k === 'decimal') return `${n * 10}.50`;
    if (['bool', 'boolean'].includes(k)) return n % 2 === 1;
    if (['date', 'timestamp', 'datetime'].includes(k)) return `2024-01-${pad(n)}T12:00:00.000Z`;
    if (['json', 'object', 'mixed'].includes(k)) return {};
    const name = col.name.toLowerCase();
    return /e-?mail/.test(name) ? `user${n}@example.com` : `${col.name} ${n}`;
  };
  const build = (fields: Field[], coll: string, i: number): Record<string, unknown> => {
    const doc: Record<string, unknown> = {};
    for (const f of fields) {
      const { col } = f;
      if (col.container) {
        const one = () => build(f.children, coll, i);
        doc[col.name] = col.array ? [one(), one()] : one();
      } else doc[col.name] = col.array ? [scalar(col, coll, i), scalar(col, coll, i + 1)] : scalar(col, coll, i);
    }
    return doc;
  };
  const seed: Record<string, unknown[]> = {};
  for (const t of chosen) seed[t.id] = Array.from({ length: rows }, (_, i) => build(fieldTree(t), t.id, i));
  return JSON.stringify(seed, null, 2) + '\n';
}

