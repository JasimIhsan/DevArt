// Visual edits to database designs (ERD and document databases). Like dslEdit.ts, each function takes code and
// returns new code, leaving every line it doesn't need to touch exactly as written.
import { cardsForKind, formatColumn, isDefaultCards, opFor, parseColumn, parseTableConstraint, relationKind } from './dbModel.ts';
import { parseDiagram, stripComment, splitNameProps, type ErdColumn, type ErdRelation, type ErdTable, type ParsedDiagram, type Props } from './dsl.ts';
import type { Cardinality, DiagramType, RelationKind } from './types.ts';

const clean = (s: string) => s.replace(/"/g, "'").replace(/\s*\n\s*/g, ' ').trim();
const quoteName = (s: string) => (/^[\w$-]+$/.test(s) ? s : `"${clean(s)}"`);
const propValue = (s: string) => (/^[\w#.-]+$/.test(s) ? s : `"${clean(s)}"`);
const indentOf = (line: string) => /^\s*/.exec(line)![0];
const refText = (table: string, col?: string) => quoteName(table) + (col ? `.${col}` : '');

function header(id: string, props: Props) {
  const entries = Object.entries(props).filter(([, v]) => v !== undefined && v !== '');
  return quoteName(id) + (entries.length ? ` [${entries.map(([k, v]) => `${k}: ${propValue(v)}`).join(', ')}]` : '');
}

/** One relationship as a line: the short operator when the cardinalities are its defaults, else `A 1..1 -- 0..* B`. */
export function formatRelation(r: Pick<ErdRelation, 'from' | 'fromCol' | 'to' | 'toCol' | 'fromCard' | 'toCard' | 'label'>) {
  const op = opFor(r.fromCard, r.toCard);
  const a = refText(r.from, r.fromCol), b = refText(r.to, r.toCol);
  const link = isDefaultCards(op, r.fromCard, r.toCard) ? `${a} ${op} ${b}` : `${a} ${r.fromCard} -- ${r.toCard} ${b}`;
  return r.label ? `${link}: "${clean(r.label)}"` : link;
}

type Edits = Map<number, string[] | null>;
function applyEdits(lines: string[], edits: Edits) {
  const out: string[] = [];
  lines.forEach((l, i) => {
    if (!edits.has(i)) out.push(l);
    else out.push(...(edits.get(i) ?? []));
  });
  return out.join('\n');
}
const trimEnd = (lines: string[]) => { while (lines.length && !lines.at(-1)!.trim()) lines.pop(); return lines; };

/** Index just past the block that opens on line `start`, counting `}` and `}[]` as closers. */
function blockEnd(lines: string[], start: number) {
  let depth = 0;
  for (let i = start; i < lines.length; i++) {
    const s = stripComment(lines[i]).trim();
    if (s.endsWith('{')) depth++;
    else if (/^\}\s*(\[\])?$/.test(s) && --depth === 0) return i + 1;
  }
  return lines.length;
}
/** The table's `name {` line, or -1 when it is only ever mentioned in relations. */
function blockStart(lines: string[], t: ErdTable) {
  const i = t.line - 1;
  return i >= 0 && stripComment(lines[i] ?? '').trim().endsWith('{') && splitNameProps(stripComment(lines[i]).trim().slice(0, -1)).name === t.id ? i : -1;
}

const explicitOn = (d: ParsedDiagram, line: number) => d.relations.filter((r) => !r.implied && r.line === line);

/** Rewrites the line(s) holding the given relationships, keeping the ones in `keep` (each on a line of its own). */
function rewriteRelationLines(lines: string[], edits: Edits, d: ParsedDiagram, touched: ErdRelation[], keepOf: (r: ErdRelation) => ErdRelation | null) {
  for (const line of new Set(touched.map((r) => r.line))) {
    const all = explicitOn(d, line);
    const kept = all.map((r) => (touched.includes(r) ? keepOf(r) : r)).filter(Boolean) as ErdRelation[];
    const indent = indentOf(lines[line - 1]);
    edits.set(line - 1, kept.length ? kept.map((r) => indent + formatRelation(r)) : null);
  }
}

const defaultKey = (type: DiagramType) => (type === 'docdb' ? ['_id objectId pk'] : ['id uuid pk']);

export function uniqueTableName(d: ParsedDiagram, base: string) {
  const ids = new Set(d.tables.map((t) => t.id));
  if (!ids.has(base)) return base;
  for (let i = 2; ; i++) if (!ids.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** Adds a table (or collection) with a primary key. Returns the code and the new id. */
export function dbAddTable(type: DiagramType, code: string, base: string, props: Props = {}) {
  const d = parseDiagram(type, code);
  const id = uniqueTableName(d, base);
  const lines = trimEnd(code.split(/\r?\n/));
  lines.push(`${header(id, props)} {`, ...defaultKey(type).map((c) => `  ${c}`), '}');
  return { code: lines.join('\n'), id };
}

/** Deletes only a table's block, leaving relationships and references to it in place (they will point at another table of that name). */
export function dbDropBlock(type: DiagramType, code: string, id: string) {
  const t = parseDiagram(type, code).tables.find((k) => k.id === id);
  if (!t) return code;
  const lines = code.split(/\r?\n/);
  const start = blockStart(lines, t);
  if (start < 0) return code;
  lines.splice(start, blockEnd(lines, start) - start);
  return lines.join('\n');
}

// ---- references written in columns ----

const arrow = /\s*->\s*("[^"]+"|[\w$-]+)(?:\.[\w$.-]+)?/;
const refType = /ref\(([^)]*)\)/i;

/** A column line without its `->` (relational) or with a plain id type instead of `ref(...)` (documents). */
function withoutRef(type: DiagramType, line: string) {
  return type === 'docdb' ? line.replace(refType, 'objectId') : line.replace(arrow, '');
}
/** A column line with its reference pointed somewhere else, or the same place under a new table or column name. */
function retarget(type: DiagramType, line: string, from: { table: string; col?: string }, to: { table: string; col?: string }) {
  const swap = (target: string) => {
    const [t, ...rest] = target.split('.');
    const col = rest.join('.');
    if (t.replace(/^"|"$/g, '') !== from.table) return target;
    const nextCol = from.col === undefined || col === from.col || col.startsWith(`${from.col}.`) ? (to.col !== undefined && from.col !== undefined ? to.col + col.slice(from.col.length) : col) : null;
    if (nextCol === null) return target;
    return quoteName(to.table) + (nextCol ? `.${nextCol}` : '');
  };
  if (type === 'docdb') return line.replace(refType, (_m, inner: string) => `ref(${swap(inner.trim())})`);
  return line.replace(arrow, (_m, name: string) => {
    const full = /->\s*("[^"]+"|[\w$-]+)((?:\.[\w$.-]+)?)/.exec(_m)!;
    return ` -> ${swap(full[1] + full[2])}`;
  });
}

/** Columns in other tables that point at `table` (and `col`, when given). */
function referrers(d: ParsedDiagram, table: string, col?: string) {
  const hit = (c: ErdColumn) => c.ref && c.ref.table === table && (col === undefined || (c.ref.col !== undefined && (c.ref.col === col || c.ref.col.startsWith(`${col}.`))));
  return d.tables.flatMap((t) => t.columns.filter(hit).map((c) => ({ table: t, col: c })));
}

// ---- tables ----

/** Deletes a table, the relationships that touch it, and every column elsewhere that points at it. */
export function dbRemoveTable(type: DiagramType, code: string, id: string) {
  const d = parseDiagram(type, code);
  const t = d.tables.find((k) => k.id === id);
  if (!t) return code;
  const lines = code.split(/\r?\n/);
  const edits: Edits = new Map();
  const start = blockStart(lines, t);
  if (start >= 0) for (let i = start; i < blockEnd(lines, start); i++) edits.set(i, null);
  rewriteRelationLines(lines, edits, d, d.relations.filter((r) => !r.implied && (r.from === id || r.to === id)), () => null);
  for (const { table, col } of referrers(d, id)) {
    if (table.id === id || edits.has(col.line - 1)) continue;
    edits.set(col.line - 1, [withoutRef(type, lines[col.line - 1])]);
  }
  return applyEdits(lines, edits);
}

/** Renames a table everywhere it is named: its block, relationships, and the columns that reference it. */
export function dbRenameTable(type: DiagramType, code: string, id: string, next: string) {
  const name = clean(next);
  if (!name || name === id) return code;
  const d = parseDiagram(type, code);
  if (!d.tables.some((t) => t.id === id) || d.tables.some((t) => t.id === name)) return code;
  const lines = code.split(/\r?\n/);
  const edits: Edits = new Map();
  const t = d.tables.find((k) => k.id === id)!;
  const start = blockStart(lines, t);
  if (start >= 0) edits.set(start, [`${indentOf(lines[start])}${header(name, t.props)} {`]);
  const touching = d.relations.filter((r) => !r.implied && (r.from === id || r.to === id));
  rewriteRelationLines(lines, edits, d, touching, (r) => ({ ...r, from: r.from === id ? name : r.from, to: r.to === id ? name : r.to }));
  for (const { col } of referrers(d, id)) {
    if (!edits.has(col.line - 1)) edits.set(col.line - 1, [retarget(type, lines[col.line - 1], { table: id }, { table: name })]);
  }
  return applyEdits(lines, edits);
}

/**
 * Sets or clears a table's properties (`icon`, `color`, `description`). A `label` is a rename, because in a database
 * design the name is what ends up in the SQL.
 */
export function dbSetTableProps(type: DiagramType, code: string, id: string, patch: Record<string, string | number | boolean | null | undefined>) {
  let current = code;
  let tableId = id;
  if (typeof patch.label === 'string' && patch.label.trim()) {
    const renamed = dbRenameTable(type, current, id, patch.label);
    if (renamed !== current) { current = renamed; tableId = clean(patch.label); }
  }
  const d = parseDiagram(type, current);
  const t = d.tables.find((k) => k.id === tableId);
  if (!t) return current;
  const props: Props = { ...t.props };
  delete props.label;
  for (const [k, raw] of Object.entries(patch)) {
    if (k === 'label') continue;
    if (raw === undefined || raw === null || raw === false || raw === '') delete props[k];
    else props[k] = String(raw);
  }
  const lines = current.split(/\r?\n/);
  const start = blockStart(lines, t);
  if (start >= 0) lines[start] = `${indentOf(lines[start])}${header(tableId, props)} {`;
  else lines.push(header(tableId, props));
  return lines.join('\n');
}

// ---- relationships ----

export interface RelationPatch {
  label?: string;
  fromCol?: string;
  toCol?: string;
  fromCard?: Cardinality;
  toCard?: Cardinality;
}

/** The index in `relations` of the one between these ends, after an edit moved things about. */
const indexOfRelation = (d: ParsedDiagram, r: Pick<ErdRelation, 'from' | 'fromCol' | 'to' | 'toCol'>) =>
  d.relations.findIndex((k) => k.from === r.from && k.to === r.to && k.fromCol === r.fromCol && k.toCol === r.toCol);

/** Adds a relationship line. Returns the code and the new relationship's index. */
export function dbAddRelation(type: DiagramType, code: string, r: { from: string; to: string; fromCol?: string; toCol?: string; kind?: RelationKind; fromCard?: Cardinality; toCard?: Cardinality; label?: string }) {
  const [a, b] = r.fromCard && r.toCard ? [r.fromCard, r.toCard] : cardsForKind(r.kind ?? 'many-to-one');
  const lines = trimEnd(code.split(/\r?\n/));
  lines.push(formatRelation({ from: r.from, fromCol: r.fromCol, to: r.to, toCol: r.toCol, fromCard: a, toCard: b, label: r.label }));
  const next = lines.join('\n');
  return { code: next, index: indexOfRelation(parseDiagram(type, next), r) };
}

const singularOf = (s: string) => (/ies$/i.test(s) ? `${s.slice(0, -3)}y` : /(ss|us|is)$/i.test(s) ? s : /s$/i.test(s) ? s.slice(0, -1) : s);

/** The column a table's relationships point at when none is named: its primary key, else `id` or `_id`, else its first column. */
export function keyColumnOf(t: ErdTable): ErdColumn | undefined {
  const top = t.columns.filter((c) => c.depth === 0 && !c.container);
  return top.find((c) => c.pk) ?? top.find((c) => c.name === 'id' || c.name === '_id') ?? top[0];
}

export interface Connected { code: string; index: number; /** The column added to hold the link, when none was named. */ created?: string; /** What happened, in words, for a message. */ note: string }

/**
 * Relates one column to another. A table with no column named stands for its key: dropping on a table means its
 * primary key, and starting from a table adds a foreign key column to hold the link (`user_id`, or `parent_id` for a
 * table related to itself). So a relationship is always between two columns.
 */
export function dbConnect(type: DiagramType, code: string, o: { from: string; to: string; fromCol?: string; toCol?: string; kind?: RelationKind; label?: string }): Connected {
  let { from, to, fromCol, toCol } = o;
  let kind = o.kind ?? 'many-to-one';
  // "One to many" is many-to-one seen from the other end, and the key column lives on the many side.
  if (kind === 'one-to-many') { [from, to, fromCol, toCol] = [to, from, toCol, fromCol]; kind = 'many-to-one'; }
  let next = code;
  let d = parseDiagram(type, next);
  if (!d.tables.some((t) => t.id === from) || !d.tables.some((t) => t.id === to)) return { code, index: -1, note: 'That table no longer exists.' };
  const docs = type === 'docdb';

  // The far end: the named column, or the target's key (a table with no columns gets one).
  let target = d.tables.find((t) => t.id === to)!;
  if (!toCol && !keyColumnOf(target)) { next = dbAddColumn(type, next, to, { name: docs ? '_id' : 'id', type: docs ? 'objectId' : 'uuid', pk: true }).code; d = parseDiagram(type, next); target = d.tables.find((t) => t.id === to)!; }
  const named = !!toCol;
  const key = toCol ? target.columns.find((c) => c.path === toCol) : keyColumnOf(target);
  toCol = toCol ?? key?.path;

  const done = (index: number, created: string | undefined, note: string): Connected => ({ code: next, index, created, note });
  const exists = () => parseDiagram(type, next).relations.findIndex((r) => r.from === from && r.to === to && r.fromCol === fromCol && r.toCol === toCol);

  if (kind === 'many-to-many') {
    fromCol = fromCol ?? keyColumnOf(d.tables.find((t) => t.id === from)!)?.path;
    const r = dbAddRelation(type, next, { from, fromCol, to, toCol, kind });
    next = r.code;
    return done(r.index, undefined, `${from}.${fromCol} and ${to}.${toCol} are many-to-many. A join table is made for them in SQL.`);
  }

  let created: string | undefined;
  if (!fromCol) {
    const parent = from === to ? 'parent' : singularOf(to);
    if (docs) {
      // A document points at another with a reference field, which draws the line itself.
      const added = dbAddColumn(type, next, from, { name: from === to ? 'parent' : singularOf(to), type: named && toCol ? `ref(${to}.${toCol})` : `ref(${to})` });
      next = added.code;
      created = added.path;
      const i = parseDiagram(type, next).relations.findIndex((r) => r.from === from && r.fromCol === created && r.to === to);
      return done(i, created, `Added the field ${from}.${created} referencing ${to}.`);
    } else {
      const base = `${parent}_${(key?.name ?? 'id').replace(/^_+/, '')}`;
      const added = dbAddColumn(type, next, from, { name: base, type: (key?.type ?? 'uuid').replace(/\s+/g, ''), fk: true });
      next = added.code;
      created = added.path;
      fromCol = created;
    }
  } else if (!docs) {
    // An existing column used as a key is marked as one, so SQL puts the foreign key there.
    const col = parseDiagram(type, next).tables.find((t) => t.id === from)?.columns.find((c) => c.path === fromCol);
    if (col && !col.fk && !col.ref) next = dbUpdateColumn(type, next, from, fromCol, { fk: true });
  }
  const already = exists();
  if (already >= 0) return done(already, created, `${from}.${fromCol} already points at ${to}.${toCol}.`);
  const r = dbAddRelation(type, next, { from, fromCol, to, toCol, kind, label: o.label });
  next = r.code;
  return done(r.index, created, created ? `Added ${from}.${created} and linked it to ${to}.${toCol}.` : `Linked ${from}.${fromCol} to ${to}.${toCol}.`);
}

/** Gives a relationship between whole tables its columns: the far end's key, and a new key column at the near end. */
export function dbAttachColumns(type: DiagramType, code: string, index: number): Connected {
  const d = parseDiagram(type, code);
  const r = d.relations[index];
  if (!r) return { code, index, note: '' };
  if (r.fromCol && r.toCol) return { code, index, note: '' };
  const kind = relationKind(r.fromCard, r.toCard);
  const removed = r.implied ? dropShorthand(type, code, r) : dbRemoveRelation(type, code, index);
  const c = dbConnect(type, removed, { from: r.from, to: r.to, fromCol: r.fromCol, toCol: r.toCol, kind, label: r.label });
  if (c.index < 0) return { code, index, note: c.note };
  // Keep the cardinality the relationship already had, which `kind` only approximates.
  const keep = dbUpdateRelation(type, c.code, c.index, { fromCard: kind === 'one-to-many' ? r.toCard : r.fromCard, toCard: kind === 'one-to-many' ? r.fromCard : r.toCard });
  return { ...c, code: keep.code, index: keep.index };
}

/**
 * Changes a relationship's type. Many-to-one and one-to-many are the same relationship from either end, so switching
 * between them turns it round, keeping each column with its table. Other changes only change the cardinality.
 */
export function dbSetRelationKind(type: DiagramType, code: string, index: number, kind: RelationKind) {
  const d = parseDiagram(type, code);
  const r = d.relations[index];
  if (!r) return { code, index };
  const cur = relationKind(r.fromCard, r.toCard);
  if (cur === kind) return { code, index };
  if ((cur === 'many-to-one' && kind === 'one-to-many') || (cur === 'one-to-many' && kind === 'many-to-one')) return dbReverseRelation(type, code, index);
  const [a, b] = cardsForKind(kind);
  return dbUpdateRelation(type, code, index, { fromCard: a, toCard: b });
}

/** Removes the `->` or `ref(...)` on `col`'s line, which is what drew the relationship. */
function dropShorthand(type: DiagramType, code: string, r: ErdRelation) {
  const lines = code.split(/\r?\n/);
  lines[r.line - 1] = withoutRef(type, lines[r.line - 1]);
  return lines.join('\n');
}

const samePair = (a: ErdRelation, b: ErdRelation) =>
  (a.from === b.from && a.to === b.to && (a.fromCol ?? b.fromCol) === b.fromCol && (a.toCol ?? b.toCol) === b.toCol) ||
  (a.from === b.to && a.to === b.from && (a.fromCol ?? b.toCol) === b.toCol && (a.toCol ?? b.fromCol) === b.fromCol);

/** Deletes a relationship, including the column shorthand that would otherwise bring it straight back. */
export function dbRemoveRelation(type: DiagramType, code: string, index: number) {
  let d = parseDiagram(type, code);
  const r = d.relations[index];
  if (!r) return code;
  let next = code;
  if (r.implied) next = dropShorthand(type, code, r);
  else {
    const lines = code.split(/\r?\n/);
    const edits: Edits = new Map();
    rewriteRelationLines(lines, edits, d, [r], () => null);
    next = applyEdits(lines, edits);
  }
  for (let guard = 0; guard < 4; guard++) {
    d = parseDiagram(type, next);
    const back = d.relations.find((k) => k.implied && samePair(k, r));
    if (!back) break;
    next = dropShorthand(type, next, back);
  }
  return next;
}

/**
 * Changes a relationship's label, ends, or cardinality. A relationship drawn by a column's `->` gets a line of its own
 * (which takes over from the shorthand), so only its label and cardinality can change that way.
 * Returns the code and the relationship's index afterwards.
 */
export function dbUpdateRelation(type: DiagramType, code: string, index: number, patch: RelationPatch) {
  const d = parseDiagram(type, code);
  const r = d.relations[index];
  if (!r) return { code, index };
  const merged: ErdRelation = { ...r };
  if ('label' in patch) merged.label = patch.label || undefined;
  if (patch.fromCard) merged.fromCard = patch.fromCard;
  if (patch.toCard) merged.toCard = patch.toCard;
  if (!r.implied) {
    if ('fromCol' in patch) merged.fromCol = patch.fromCol || undefined;
    if ('toCol' in patch) merged.toCol = patch.toCol || undefined;
  }
  merged.op = opFor(merged.fromCard, merged.toCard);
  return replaceRelation(type, code, d, r, merged);
}

/** Swaps the two ends, with their columns and cardinalities. */
export function dbReverseRelation(type: DiagramType, code: string, index: number) {
  const d = parseDiagram(type, code);
  const r = d.relations[index];
  if (!r) return { code, index };
  return replaceRelation(type, code, d, r, { ...r, from: r.to, fromCol: r.toCol, to: r.from, toCol: r.fromCol, fromCard: r.toCard, toCard: r.fromCard, op: opFor(r.toCard, r.fromCard) });
}

function replaceRelation(type: DiagramType, code: string, d: ParsedDiagram, r: ErdRelation, merged: ErdRelation) {
  const lines = code.split(/\r?\n/);
  if (r.implied) {
    lines.push(formatRelation(merged));
  } else {
    const edits: Edits = new Map();
    rewriteRelationLines(lines, edits, d, [r], () => merged);
    const next = applyEdits(lines, edits);
    return { code: next, index: indexOfRelation(parseDiagram(type, next), merged) };
  }
  const next = trimEnd(lines).join('\n');
  return { code: next, index: indexOfRelation(parseDiagram(type, next), merged) };
}

// ---- columns ----

/** Fields of a column the editor can change. `ref` is for relational tables; documents put references in the type. */
export type ColumnPatch = Partial<Pick<ErdColumn, 'name' | 'type' | 'pk' | 'fk' | 'unique' | 'index' | 'notNull' | 'auto' | 'default' | 'check' | 'ref'>>;

const toColumn = (c: ErdColumn, patch: ColumnPatch): ErdColumn => ({ ...c, ...patch });

/** One line for a field, or the lines of an embedded object (or list of objects) with nothing in it yet. */
const fieldLines = (text: string, indent: string, container?: 'object' | 'list') =>
  container ? [`${indent}${text} {`, container === 'list' ? `${indent}}[]` : `${indent}}`] : [indent + text];

/** Adds a column at the end of a table, or of an embedded object when `parent` is its path. Returns the code and the column's path. */
export function dbAddColumn(type: DiagramType, code: string, tableId: string, col: ColumnPatch = {}, parent?: string, container?: 'object' | 'list') {
  const d = parseDiagram(type, code);
  const t = d.tables.find((k) => k.id === tableId);
  if (!t) return { code, path: '' };
  const siblings = new Set(t.columns.filter((c) => c.path.startsWith(parent ? `${parent}.` : '') && c.depth === (parent ? parent.split('.').length : 0)).map((c) => c.name));
  let name = col.name ?? 'column';
  if (siblings.has(name)) for (let i = 2; ; i++) if (!siblings.has(`${name}_${i}`)) { name = `${name}_${i}`; break; }
  const text = container ? quoteName(name) : formatColumn({ pk: false, fk: false, unique: false, index: false, notNull: false, auto: false, ...col, name, type: col.type ?? 'string' }, type === 'docdb');
  const lines = code.split(/\r?\n/);
  const start = blockStart(lines, t);
  const path = parent ? `${parent}.${name}` : name;
  if (start < 0) {
    const out = trimEnd(lines);
    out.push(`${header(t.id, t.props)} {`, ...fieldLines(text, '  ', container), '}');
    return { code: out.join('\n'), path };
  }
  let at = blockEnd(lines, start) - 1;
  let indent = `${indentOf(lines[start])}  `;
  if (parent) {
    const container = t.columns.find((c) => c.path === parent && c.container);
    if (container) { at = blockEnd(lines, container.line - 1) - 1; indent = `${indentOf(lines[container.line - 1])}  `; }
  }
  lines.splice(at, 0, ...fieldLines(text, indent, container));
  return { code: lines.join('\n'), path };
}

/**
 * Adds columns from text written the way the diagram code writes them, one per line:
 * `email varchar(255) unique not null`, `author_id uuid -> users.id`. Returns the code and the new columns' paths.
 */
export function dbAddColumnLines(type: DiagramType, code: string, tableId: string, text: string, parent?: string) {
  let next = code;
  const paths: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const c = parseColumn(line, 0);
    if (!c.name) continue;
    const r = dbAddColumn(type, next, tableId, { name: c.name, type: c.type || (type === 'docdb' ? 'string' : 'text'), pk: c.pk, fk: c.fk, unique: c.unique, index: c.index, notNull: c.notNull, auto: c.auto, default: c.default, check: c.check, ref: c.ref }, parent);
    if (r.code === next) continue;
    next = r.code;
    paths.push(r.path);
  }
  return { code: next, paths };
}

/** Changes one column. Renaming also renames it in relationships, other tables' references, and the table's indexes. */
export function dbUpdateColumn(type: DiagramType, code: string, tableId: string, path: string, patch: ColumnPatch) {
  const d = parseDiagram(type, code);
  const t = d.tables.find((k) => k.id === tableId);
  const c = t?.columns.find((k) => k.path === path);
  if (!t || !c) return code;
  const lines = code.split(/\r?\n/);
  const edits: Edits = new Map();
  const indent = indentOf(lines[c.line - 1]);
  const newName = patch.name !== undefined ? clean(patch.name) : c.name;
  if (!newName) return code;
  const parentPath = path.includes('.') ? path.slice(0, path.lastIndexOf('.')) : '';
  const newPath = parentPath ? `${parentPath}.${newName}` : newName;
  if (newPath !== path && t.columns.some((k) => k.path === newPath)) return code;
  const next = toColumn(c, { ...patch, name: newName });
  if (c.container) {
    if (newName !== c.name) edits.set(c.line - 1, [`${indent}${quoteName(newName)} {`]);
  } else {
    edits.set(c.line - 1, [indent + formatColumn(next, type === 'docdb')]);
  }
  if (newPath !== path) {
    const under = (p: string) => p === path || p.startsWith(`${path}.`);
    const moved = (p: string) => newPath + p.slice(path.length);
    rewriteRelationLines(lines, edits, d, d.relations.filter((r) => !r.implied && ((r.from === tableId && r.fromCol && under(r.fromCol)) || (r.to === tableId && r.toCol && under(r.toCol)))), (r) => ({
      ...r,
      fromCol: r.from === tableId && r.fromCol && under(r.fromCol) ? moved(r.fromCol) : r.fromCol,
      toCol: r.to === tableId && r.toCol && under(r.toCol) ? moved(r.toCol) : r.toCol,
    }));
    for (const ref of referrers(d, tableId, path)) {
      if (!edits.has(ref.col.line - 1)) edits.set(ref.col.line - 1, [retarget(type, lines[ref.col.line - 1], { table: tableId, col: path }, { table: tableId, col: newPath })]);
    }
    for (const ix of constraintLines(lines, t)) {
      if (ix.cols.includes(c.name)) edits.set(ix.line, [`${indentOf(lines[ix.line])}${ix.kind} (${ix.cols.map((k) => (k === c.name ? newName : k)).join(', ')})`]);
    }
  }
  return applyEdits(lines, edits);
}

function constraintLines(lines: string[], t: ErdTable) {
  const start = blockStart(lines, t);
  if (start < 0) return [];
  const out: { line: number; kind: string; cols: string[] }[] = [];
  for (let i = start + 1; i < blockEnd(lines, start); i++) {
    const k = parseTableConstraint(stripComment(lines[i]).trim());
    if (k) out.push({ line: i, kind: k.kind, cols: k.cols });
  }
  return out;
}

/** Deletes a column (or an embedded object with its fields), plus relationships and references that used it. */
export function dbRemoveColumn(type: DiagramType, code: string, tableId: string, path: string) {
  const d = parseDiagram(type, code);
  const t = d.tables.find((k) => k.id === tableId);
  const c = t?.columns.find((k) => k.path === path);
  if (!t || !c) return code;
  const lines = code.split(/\r?\n/);
  const edits: Edits = new Map();
  const end = c.container ? blockEnd(lines, c.line - 1) : c.line;
  for (let i = c.line - 1; i < end; i++) edits.set(i, null);
  const under = (p: string) => p === path || p.startsWith(`${path}.`);
  rewriteRelationLines(lines, edits, d, d.relations.filter((r) => !r.implied && ((r.from === tableId && r.fromCol && under(r.fromCol)) || (r.to === tableId && r.toCol && under(r.toCol)))), () => null);
  for (const ref of referrers(d, tableId, path)) {
    if (ref.table.id === tableId && ref.col.line - 1 >= c.line - 1 && ref.col.line - 1 < end) continue;
    if (!edits.has(ref.col.line - 1)) edits.set(ref.col.line - 1, [withoutRef(type, lines[ref.col.line - 1])]);
  }
  for (const ix of constraintLines(lines, t)) {
    if (!ix.cols.includes(c.name)) continue;
    const left = ix.cols.filter((k) => k !== c.name);
    edits.set(ix.line, left.length ? [`${indentOf(lines[ix.line])}${ix.kind} (${left.join(', ')})`] : null);
  }
  return applyEdits(lines, edits);
}

/** Moves a plain column up or down by swapping with its neighbour. Embedded objects are moved in the code. */
export function dbMoveColumn(type: DiagramType, code: string, tableId: string, path: string, delta: -1 | 1) {
  const d = parseDiagram(type, code);
  const t = d.tables.find((k) => k.id === tableId);
  const i = t ? t.columns.findIndex((k) => k.path === path) : -1;
  if (!t || i < 0) return code;
  const a = t.columns[i], b = t.columns[i + delta];
  if (!b || a.container || b.container || a.depth !== b.depth) return code;
  const lines = code.split(/\r?\n/);
  [lines[a.line - 1], lines[b.line - 1]] = [lines[b.line - 1], lines[a.line - 1]];
  return lines.join('\n');
}

/** Copies a table's block under a new name. Relationships to other tables are not copied. */
export function dbDuplicateTable(type: DiagramType, code: string, id: string) {
  const d = parseDiagram(type, code);
  const t = d.tables.find((k) => k.id === id);
  if (!t) return { code, id };
  const lines = code.split(/\r?\n/);
  const start = blockStart(lines, t);
  const name = uniqueTableName(d, `${id}_copy`);
  if (start < 0) return { code, id };
  const block = lines.slice(start, blockEnd(lines, start)).map((l) => l);
  block[0] = `${indentOf(block[0])}${header(name, t.props)} {`;
  // `-> table.col` would draw the same relationship again from the copy, so the copy keeps plain columns.
  const copy = block.map((l, i) => (i ? withoutRef(type, l) : l));
  const out = trimEnd(lines);
  out.push(...copy);
  return { code: out.join('\n'), id: name };
}

// ---- diagram-wide settings ----

/** Sets (or, with no value, removes) a top-level directive such as `dialect postgres` or `badges off`. */
export function setDirective(code: string, key: string, value?: string) {
  const lines = code.split(/\r?\n/);
  let depth = 0, at = -1, title = -1;
  lines.forEach((raw, i) => {
    const s = stripComment(raw).trim();
    if (!depth) {
      if (new RegExp(`^${key}\\s+`).test(s)) at = i;
      if (/^title\s+/.test(s)) title = i;
    }
    if (s.endsWith('{')) depth++;
    else if (/^\}\s*(\[\])?$/.test(s)) depth = Math.max(0, depth - 1);
  });
  if (value === undefined) { if (at >= 0) lines.splice(at, 1); }
  else if (at >= 0) lines[at] = `${key} ${value}`;
  else lines.splice(title >= 0 ? title + 1 : 0, 0, `${key} ${value}`);
  return lines.join('\n');
}

/** Replaces a many-to-many relationship with a join table and two many-to-one relationships. */
export function dbExpandManyToMany(type: DiagramType, code: string, index: number) {
  const d = parseDiagram(type, code);
  const r = d.relations[index];
  if (!r || relationKind(r.fromCard, r.toCard) !== 'many-to-many') return code;
  const key = (table: string, col?: string) => {
    const t = d.tables.find((k) => k.id === table);
    const pk = (col && t?.columns.find((k) => k.path === col)) || t?.columns.find((k) => k.pk);
    return { name: pk?.name ?? 'id', type: type === 'docdb' ? 'objectId' : pk?.type || 'uuid' };
  };
  const a = key(r.from, r.fromCol), b = key(r.to, r.toCol);
  const joinBase = `${r.from}_${r.to}`;
  const join = uniqueTableName(d, joinBase);
  const colA = r.from === r.to ? `${r.from}_a_id` : `${r.from}_id`, colB = r.from === r.to ? `${r.to}_b_id` : `${r.to}_id`;
  let next = dbRemoveRelation(type, code, index);
  const lines = trimEnd(next.split(/\r?\n/));
  lines.push(`${quoteName(join)} {`, `  ${colA} ${a.type} pk`, `  ${colB} ${b.type} pk`, '}');
  lines.push(formatRelation({ from: join, fromCol: colA, to: r.from, toCol: a.name, fromCard: '0..*', toCard: '1..1' }));
  lines.push(formatRelation({ from: join, fromCol: colB, to: r.to, toCol: b.name, fromCard: '0..*', toCard: '1..1' }));
  next = lines.join('\n');
  return next;
}
