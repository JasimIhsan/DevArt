// Suggests a document design for a relational one: what to embed inside its parent, what to reference, and what
// to turn from a join table into a list of references. It is a starting point, and says why it chose each.
import { formatColumn } from './dbModel.ts';
import { buildSchema, type SchemaColumn, type SchemaTable } from './dbSchema.ts';
import { singular } from './orm.ts';
import type { ParsedDiagram } from './dsl.ts';

export interface DocSuggestion { code: string; notes: string[] }

const baseOf = (t: string) => t.replace(/\[\]$/, '').replace(/\(.*\)$/, '').trim().toLowerCase();
function docType(t: string): string {
  switch (baseOf(t)) {
    case 'uuid': case 'string': case 'text': case 'varchar': case 'char': case 'objectid': return 'string';
    case 'int': case 'integer': case 'smallint': case 'int4': case 'serial': return 'int';
    case 'bigint': case 'int8': case 'long': return 'long';
    case 'decimal': case 'numeric': case 'money': return 'decimal';
    case 'float': case 'double': case 'real': case 'number': return 'double';
    case 'bool': case 'boolean': return 'bool';
    case 'date': case 'timestamp': case 'timestamptz': case 'datetime': case 'time': return 'date';
    case 'json': case 'jsonb': return 'json';
    case 'bytes': case 'blob': case 'bytea': case 'binary': return 'bytes';
    default: return t.trim() || 'string';
  }
}
const quote = (s: string) => (/^[\w$-]+$/.test(s) ? s : `"${s.replace(/"/g, "'")}"`);

export function suggestDocuments(d: ParsedDiagram): DocSuggestion {
  const schema = buildSchema(d);
  const notes: string[] = [];
  const referencedBy = (id: string) => schema.tables.filter((t) => t.id !== id && t.fks.some((f) => f.refTable === id));
  const outgoing = (t: SchemaTable) => t.fks.filter((f) => f.refTable !== t.id);

  /** A table that only links two others: its columns are its two keys. */
  const junction = (t: SchemaTable) => outgoing(t).length === 2 && t.fks.length === 2 && t.columns.every((c) => t.fks.some((f) => f.cols[0] === c.name));
  const kind = new Map<string, 'junction' | 'embedded' | 'collection'>();
  for (const t of schema.tables) {
    if (junction(t)) kind.set(t.id, 'junction');
    else if (outgoing(t).length === 1 && t.fks.length === 1 && !referencedBy(t.id).length && !t.pk.includes(t.fks[0].cols[0]) ) kind.set(t.id, 'embedded');
    else kind.set(t.id, 'collection');
  }

  const field = (c: SchemaColumn, extra: { ref?: string } = {}) => {
    const type = extra.ref ? `ref(${extra.ref})` : docType(c.type);
    return formatColumn({ name: c.name, type, pk: false, fk: false, unique: c.unique, index: c.index, notNull: c.notNull, auto: false, default: c.default }, true);
  };

  const out: string[] = [];
  if (d.directives.title) out.push(`title ${d.directives.title} (documents)`);
  for (const t of schema.tables) {
    if (kind.get(t.id) !== 'collection') continue;
    const lines: string[] = ['  _id objectId pk'];
    const fkCols = new Map(t.fks.map((f) => [f.cols[0], f]));
    for (const c of t.columns) {
      if (t.pk.includes(c.name)) continue;
      const fk = fkCols.get(c.name);
      lines.push(`  ${field(c, fk ? { ref: fk.refTable } : {})}`);
    }
    for (const child of schema.tables) {
      if (child.id === t.id) continue;
      if (kind.get(child.id) === 'embedded' && child.fks[0].refTable === t.id) {
        const fk = child.fks[0];
        const name = fk.unique ? singular(child.id) : child.id;
        lines.push(`  ${quote(name)} {`, ...child.columns.filter((c) => c.name !== fk.cols[0] && !child.pk.includes(c.name)).map((c) => `    ${field(c)}`), fk.unique ? '  }' : '  }[]');
        notes.push(`${child.id} is embedded in ${t.id} as ${fk.unique ? 'one object' : 'a list'}: it only exists for one ${singular(t.id)}, so it is read and written with it.`);
      }
      if (kind.get(child.id) === 'junction') {
        const [a, b] = outgoing(child);
        if (a.refTable === t.id) {
          lines.push(`  ${quote(`${singular(b.refTable)}_ids`)} ref(${b.refTable})[]`);
          notes.push(`${child.id} (a join table) becomes a list of ${b.refTable} references on ${t.id}. Add the same list on ${b.refTable} too if you query from that side.`);
        }
      }
    }
    for (const f of t.fks) if (kind.get(f.refTable) === 'collection') notes.push(`${t.id}.${f.cols[0]} references ${f.refTable} instead of embedding it, because other ${t.id === f.refTable ? 'documents' : f.refTable} documents are shared.`);
    out.push(`${quote(t.id)} {\n${lines.join('\n')}\n}`);
  }
  return { code: out.join('\n'), notes: [...new Set(notes)] };
}
