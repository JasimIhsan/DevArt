// Design checks for a database diagram: the things a reviewer would flag before the schema ships.
import { relationKind } from './dbModel.ts';
import { isReservedWord } from './sql.ts';
import type { ParsedDiagram } from './dsl.ts';

export interface DbFinding {
  severity: 'warning' | 'info';
  message: string;
  table?: string;
  column?: string;
  /** A relationship's index, for a finding about one. */
  relation?: number;
  /** What the editor can offer to do about it. */
  fix?: 'expand-many-to-many' | 'add-primary-key' | 'connect-columns';
  line: number;
}

const snake = /^[a-z][a-z0-9_]*$/;
const baseType = (t: string) => /^([^(\[]*)/.exec(t.trim())![1].trim().toLowerCase().replace(/^(integer|int4|serial)$/, 'int').replace(/^(int8|bigserial)$/, 'bigint').replace(/^(bool)$/, 'boolean').replace(/^(string)$/, 'text');
const INTLIKE = new Set(['int', 'bigint', 'smallint']);

export function validateDb(d: ParsedDiagram): DbFinding[] {
  const out: DbFinding[] = [];
  const docs = d.type === 'docdb';
  const referenced = new Set(d.relations.flatMap((r) => [r.from, r.to]));
  const byId = new Map(d.tables.map((t) => [t.id, t]));
  const colOf = (table: string, col?: string) => (col ? byId.get(table)?.columns.find((c) => c.path === col || c.name === col) : undefined);

  for (const t of d.tables) {
    if (!t.columns.length) {
      out.push({ severity: 'warning', table: t.id, line: t.line, message: `"${t.id}" has no ${docs ? 'fields' : 'columns'} yet. It is only mentioned in a relationship.` });
      continue;
    }
    if (!t.columns.some((c) => c.pk)) {
      out.push({ severity: 'warning', table: t.id, line: t.line, fix: 'add-primary-key', message: docs ? `"${t.id}" has no primary key field. Documents usually have an _id.` : `"${t.id}" has no primary key. Rows can't be told apart or referenced.` });
    }
    if (!docs && !snake.test(t.id)) out.push({ severity: 'info', table: t.id, line: t.line, message: `Table "${t.id}" is not snake_case, so it needs quoting in SQL.` });
    if (!docs && isReservedWord(t.id)) out.push({ severity: 'warning', table: t.id, line: t.line, message: `"${t.id}" is a reserved word in SQL. It will need quoting, or a different name.` });
    for (const c of t.columns) {
      if (!docs && !c.container && !snake.test(c.name)) out.push({ severity: 'info', table: t.id, column: c.path, line: c.line, message: `Column "${t.id}.${c.name}" is not snake_case.` });
      if (!docs && isReservedWord(c.name)) out.push({ severity: 'warning', table: t.id, column: c.path, line: c.line, message: `Column "${t.id}.${c.name}" is a reserved word in SQL.` });
      if (!c.type && !c.container) out.push({ severity: 'warning', table: t.id, column: c.path, line: c.line, message: `Column "${t.id}.${c.name}" has no type.` });
    }
    if (d.tables.length > 1 && !referenced.has(t.id)) out.push({ severity: 'info', table: t.id, line: t.line, message: `"${t.id}" isn't related to any other ${docs ? 'collection' : 'table'}.` });
  }

  const seen = new Map<string, number>();
  d.relations.forEach((r, i) => {
    const kind = relationKind(r.fromCard, r.toCard);
    if (!r.fromCol || !r.toCol) {
      out.push({ severity: 'warning', relation: i, line: r.line, fix: 'connect-columns', message: `${r.from} and ${r.to} are related as whole ${docs ? 'collections' : 'tables'}. Connect them column to column so it is clear which ${docs ? 'fields' : 'columns'} relate.` });
    }
    if (kind === 'many-to-many' && !docs) {
      out.push({ severity: 'info', relation: i, line: r.line, fix: 'expand-many-to-many', message: `${r.from} and ${r.to} are many-to-many. SQL needs a join table between them; it's added for you on export, or expand it to edit it.` });
    }
    const key = [r.from, r.fromCol ?? '', r.to, r.toCol ?? ''].join('|');
    const rev = [r.to, r.toCol ?? '', r.from, r.fromCol ?? ''].join('|');
    if (seen.has(key) || seen.has(rev)) out.push({ severity: 'warning', relation: i, line: r.line, message: `${r.from} and ${r.to} are related twice over the same columns.` });
    seen.set(key, i);
    if (!docs) {
      const a = colOf(r.from, r.fromCol), b = colOf(r.to, r.toCol);
      if (a && b) {
        const ta = baseType(a.type), tb = baseType(b.type);
        const compatible = ta === tb || (INTLIKE.has(ta) && INTLIKE.has(tb));
        if (!compatible) out.push({ severity: 'warning', relation: i, table: r.from, column: a.path, line: r.line, message: `Types differ across ${r.from}.${a.name} (${a.type}) and ${r.to}.${b.name} (${b.type}); the foreign key won't work as written.` });
      }
    }
  });
  return out;
}
