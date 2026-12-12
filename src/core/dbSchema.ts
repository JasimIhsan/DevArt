// A relational schema worked out from a database diagram: real tables, columns and foreign keys, with the
// relationships turned into key columns and join tables. SQL, ORM export and validation all start from this.
import { isMany, isRequired, relationKind } from './dbModel.ts';
import type { ErdColumn, ErdRelation, ParsedDiagram } from './dsl.ts';

export interface SchemaColumn {
  name: string;
  type: string;
  pk: boolean;
  notNull: boolean;
  unique: boolean;
  auto: boolean;
  index: boolean;
  default?: string;
  check?: string;
  /** Added because a relationship needed a key column, rather than written in the diagram. */
  added?: boolean;
}
export interface SchemaFk {
  name: string;
  cols: string[];
  refTable: string;
  refCols: string[];
  onDelete?: 'CASCADE' | 'SET NULL';
  /** The key column holds at most one row per parent, so a parent has one child at most. */
  unique: boolean;
  relation?: ErdRelation;
}
export interface SchemaTable {
  id: string;
  description?: string;
  columns: SchemaColumn[];
  pk: string[];
  fks: SchemaFk[];
  uniques: string[][];
  indexes: { cols: string[]; unique: boolean }[];
  /** A table made to hold a many-to-many relationship. */
  join?: { a: string; b: string };
}
export interface Schema { tables: SchemaTable[]; byId: Map<string, SchemaTable> }

const SIMPLE = (c: ErdColumn): c is ErdColumn => !c.container && c.depth === 0;

/** The primary key column a relationship points at when it names none. */
export function primaryKeyOf(t: SchemaTable): SchemaColumn | undefined {
  return t.columns.find((c) => c.pk) ?? t.columns.find((c) => c.name === 'id') ?? t.columns[0];
}

export function buildSchema(d: ParsedDiagram): Schema {
  const tables: SchemaTable[] = d.tables.map((t) => ({
    id: t.id,
    description: t.props.description,
    columns: t.columns.filter(SIMPLE).map((c) => ({
      name: c.name, type: c.type || 'string', pk: c.pk, notNull: c.notNull || c.pk, unique: c.unique, auto: c.auto, index: c.index, default: c.default, check: c.check,
    })),
    pk: t.columns.filter((c) => SIMPLE(c) && c.pk).map((c) => c.name),
    fks: [],
    uniques: t.indexes.filter((i) => i.unique).map((i) => i.cols),
    indexes: t.indexes.filter((i) => !i.unique).map((i) => ({ cols: i.cols, unique: false })),
  }));
  const byId = new Map(tables.map((t) => [t.id, t]));
  const colOf = (table: string, name?: string) => (name ? byId.get(table)?.columns.find((c) => c.name === name) : undefined);
  const declared = (r: ErdRelation, end: 'from' | 'to') => d.tables.find((t) => t.id === r[end])?.columns.find((c) => c.path === (end === 'from' ? r.fromCol : r.toCol));

  const freeName = (base: string) => {
    if (!byId.has(base)) return base;
    for (let i = 2; ; i++) if (!byId.has(`${base}_${i}`)) return `${base}_${i}`;
  };
  const addColumn = (t: SchemaTable, base: string, like: SchemaColumn | undefined, extra: Partial<SchemaColumn>) => {
    let name = base;
    for (let i = 2; t.columns.some((c) => c.name === name); i++) name = `${base}_${i}`;
    t.columns.push({ name, type: like?.type ?? 'uuid', pk: false, notNull: false, unique: false, auto: false, index: false, added: true, ...extra });
    return name;
  };

  for (const r of d.relations) {
    const A = byId.get(r.from), B = byId.get(r.to);
    if (!A || !B) continue;
    const kind = relationKind(r.fromCard, r.toCard);

    if (kind === 'many-to-many') {
      const pa = primaryKeyOf(A), pb = primaryKeyOf(B);
      const name = freeName(r.from === r.to ? `${r.from}_links` : `${r.from}_${r.to}`);
      const join: SchemaTable = { id: name, columns: [], pk: [], fks: [], uniques: [], indexes: [], join: { a: A.id, b: B.id } };
      const ca = addColumn(join, r.from === r.to ? `${A.id}_a_id` : `${A.id}_id`, pa, { pk: true, notNull: true });
      const cb = addColumn(join, r.from === r.to ? `${B.id}_b_id` : `${B.id}_id`, pb, { pk: true, notNull: true });
      join.pk = [ca, cb];
      join.fks.push(
        { name: `fk_${name}_${ca}`, cols: [ca], refTable: A.id, refCols: [pa?.name ?? 'id'], onDelete: 'CASCADE', unique: false, relation: r },
        { name: `fk_${name}_${cb}`, cols: [cb], refTable: B.id, refCols: [pb?.name ?? 'id'], onDelete: 'CASCADE', unique: false, relation: r },
      );
      tables.push(join);
      byId.set(name, join);
      continue;
    }

    // The side that holds the foreign key: the "many" side, or for one-to-one the side that says so.
    let childIsFrom: boolean;
    if (kind === 'many-to-one') childIsFrom = true;
    else if (kind === 'one-to-many') childIsFrom = false;
    else {
      const a = declared(r, 'from'), b = declared(r, 'to');
      childIsFrom = !!(a?.ref || a?.fk) && !(b?.ref || b?.fk) ? true : !!(b?.ref || b?.fk) ? false : !!(a?.pk && !b?.pk) ? false : !!(b?.pk && !a?.pk);
    }
    const child = childIsFrom ? A : B, parent = childIsFrom ? B : A;
    const childColName = childIsFrom ? r.fromCol : r.toCol;
    const parentColName = (childIsFrom ? r.toCol : r.fromCol) ?? primaryKeyOf(parent)?.name ?? 'id';
    const parentCol = colOf(parent.id, parentColName) ?? primaryKeyOf(parent);
    // Each child has exactly one parent when the parent's end is "1..1" (and so the key column cannot be empty).
    const required = isRequired(childIsFrom ? r.toCard : r.fromCard);
    const single = !isMany(childIsFrom ? r.fromCard : r.toCard);

    let col = colOf(child.id, childColName);
    let colName = childColName;
    if (!col) colName = addColumn(child, childColName ?? `${parent.id}_id`, parentCol, { notNull: required, unique: single });
    else {
      if (required) col.notNull = true;
      if (single && !child.pk.includes(col.name)) col.unique = true;
    }
    col = colOf(child.id, colName)!;
    if (child.fks.some((f) => f.cols[0] === colName && f.refTable === parent.id)) continue;
    child.fks.push({
      name: `fk_${child.id}_${colName}`,
      cols: [colName!],
      refTable: parent.id,
      refCols: [parentCol?.name ?? parentColName],
      onDelete: child.pk.includes(colName!) ? 'CASCADE' : col.notNull ? undefined : 'SET NULL',
      unique: single,
      relation: r,
    });
  }
  return { tables, byId };
}

/** Tables a table's foreign keys point at (not counting itself). */
export const parentsOf = (t: SchemaTable) => [...new Set(t.fks.map((f) => f.refTable).filter((x) => x !== t.id))];

/** Orders tables so each comes after the tables it references; tables in a cycle keep their written order. */
export function creationOrder(tables: SchemaTable[]): SchemaTable[] {
  const out: SchemaTable[] = [];
  const done = new Set<string>();
  const ids = new Set(tables.map((t) => t.id));
  let left = [...tables];
  while (left.length) {
    const ready = left.filter((t) => parentsOf(t).every((p) => done.has(p) || !ids.has(p)));
    const next = ready.length ? ready : [left[0]];
    for (const t of next) { out.push(t); done.add(t.id); }
    left = left.filter((t) => !done.has(t.id));
  }
  return out;
}
