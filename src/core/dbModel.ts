// Shared pieces of the database designer: the column and relation model, and the small parsers and formatters
// for them. No imports from dsl.ts, so the DSL parser, the editor, and the exporters can all use this.
import { RELATION_BADGE, type Cardinality, type RelationKind } from './types.ts';

export const RELATION_BADGE_TEXT = RELATION_BADGE;

export type Props = Record<string, string>;

export interface ErdColumn {
  name: string;
  type: string;
  /** The flags as written, e.g. `pk`, `unique`, `not null`. Shown next to the type. */
  attrs: string[];
  pk: boolean;
  fk: boolean;
  unique: boolean;
  index: boolean;
  notNull: boolean;
  auto: boolean;
  default?: string;
  check?: string;
  /** `-> table.col` or a `ref(table)` type: draws a relationship from this column. */
  ref?: { table: string; col?: string };
  /** Document databases: nesting level (0 for a top-level field), the dotted path, and whether it is a list. */
  depth: number;
  path: string;
  array: boolean;
  /** An embedded object (or list of objects) that holds the fields nested under it. */
  container: boolean;
  line: number;
}
export interface ErdIndex { cols: string[]; unique: boolean; line: number }
export interface ErdTable { id: string; props: Props; columns: ErdColumn[]; indexes: ErdIndex[]; line: number }
export interface ErdRelation {
  from: string;
  fromCol?: string;
  to: string;
  toCol?: string;
  /** Kept for the older one-character grammar: `>` many-to-one, `<` one-to-many, `-` one-to-one, `<>` many-to-many. */
  op: string;
  fromCard: Cardinality;
  toCard: Cardinality;
  label?: string;
  line: number;
  /** Came from a column's `->` or `ref(...)` rather than a line of its own. */
  implied?: boolean;
}

// ---- cardinality ----

const CARD_WORDS: Record<string, Cardinality> = {
  '1..1': '1..1', '0..1': '0..1', '1..*': '1..*', '0..*': '0..*', '1..n': '1..*', '0..n': '0..*',
  '1': '1..1', one: '1..1', '*': '0..*', n: '0..*', many: '0..*',
};
export const CARD_TOKEN = String.raw`(?:1\.\.1|0\.\.1|1\.\.[*n]|0\.\.[*n]|1|\*|n|one|many)`;
export const parseCard = (t: string): Cardinality | undefined => CARD_WORDS[t.toLowerCase()];

/** `A 1..1 -- 0..* B`: the two sides' cardinalities around a `--`. */
const EXPLICIT = new RegExp(String.raw`^(.+?)\s+(${CARD_TOKEN})\s+--\s+(${CARD_TOKEN})\s+(.+)$`, 'i');
export function splitCardinality(stmt: string): { left: string; right: string; fromCard: Cardinality; toCard: Cardinality } | null {
  const m = EXPLICIT.exec(stmt.trim());
  if (!m) return null;
  return { left: m[1].trim(), right: m[4].trim(), fromCard: parseCard(m[2])!, toCard: parseCard(m[3])! };
}

export const isMany = (c: Cardinality) => c.endsWith('*');
export const isRequired = (c: Cardinality) => c.startsWith('1');

/** The cardinalities a one-character operator stands for. */
export function cardsFor(op: string): [Cardinality, Cardinality] {
  if (op === '>') return ['0..*', '1..1'];
  if (op === '<') return ['1..1', '0..*'];
  if (op === '<>') return ['0..*', '0..*'];
  return ['1..1', '1..1'];
}
export function opFor(from: Cardinality, to: Cardinality) {
  const a = isMany(from), b = isMany(to);
  return a && b ? '<>' : a ? '>' : b ? '<' : '-';
}
/** `from` and `to` describe the two sides, as in a relation line: `posts > users` is many-to-one. */
export function relationKind(from: Cardinality, to: Cardinality): RelationKind {
  const a = isMany(from), b = isMany(to);
  return a && b ? 'many-to-many' : a ? 'many-to-one' : b ? 'one-to-many' : 'one-to-one';
}
/** True when the cardinalities are exactly what the one-character operator would give, so it can be written short. */
export const isDefaultCards = (op: string, from: Cardinality, to: Cardinality) => {
  const [a, b] = cardsFor(op);
  return a === from && b === to;
};

/** A cardinality from whether this side is many and whether it must be present. */
export const makeCard = (many: boolean, required: boolean): Cardinality => (many ? (required ? '1..*' : '0..*') : required ? '1..1' : '0..1');
/** The cardinalities for a relationship type, as written in a relation line (`from` side first). */
export function cardsForKind(kind: RelationKind, opts: { fromRequired?: boolean; toRequired?: boolean } = {}): [Cardinality, Cardinality] {
  const fromMany = kind === 'many-to-one' || kind === 'many-to-many';
  const toMany = kind === 'one-to-many' || kind === 'many-to-many';
  // Many sides default to optional ("zero or more"), one sides to required ("exactly one"), which is what the operators mean.
  return [makeCard(fromMany, opts.fromRequired ?? !fromMany), makeCard(toMany, opts.toRequired ?? !toMany)];
}

// ---- table.column references ----

export function unquoteName(s: string) {
  const t = s.trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).replace(/\\"/g, '"') : t;
}

/** Splits `table.col` (or `"my table".a.b`) at the first dot outside quotes. A name without a dot has no column. */
export function splitRef(s: string): { table: string; col?: string } {
  const t = s.trim();
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '"') quoted = !quoted;
    else if (!quoted && t[i] === '.') return { table: unquoteName(t.slice(0, i)), col: t.slice(i + 1).trim() || undefined };
  }
  return { table: unquoteName(t) };
}

// ---- columns ----

/** Reads one token, treating anything inside parentheses as part of it, so `decimal(10, 2)` stays together. */
function takeToken(s: string): [string, string] {
  let depth = 0, quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === '(') depth++;
    else if (!quoted && c === ')') depth--;
    else if (!quoted && depth <= 0 && /\s/.test(c)) return [s.slice(0, i), s.slice(i).trim()];
  }
  return [s, ''];
}

const blankColumn = (name: string, type: string, line: number): ErdColumn => ({
  name, type, attrs: [], pk: false, fk: false, unique: false, index: false, notNull: false, auto: false,
  depth: 0, path: name, array: false, container: false, line,
});

/**
 * Parses a column line: `name type flag...`. Flags are `pk`, `fk`, `unique`, `index`, `not null`, `null`, `required`, `auto`,
 * `default <value>`, `check "<expr>"`, and `-> table.col` (which also draws the relationship).
 * Document fields may have a `ref(collection)` type and a trailing `[]` for lists.
 */
export function parseColumn(text: string, line: number, parents: string[] = []): ErdColumn {
  const [rawName, afterName] = takeToken(text.trim());
  const [type, flags] = takeToken(afterName);
  const col = blankColumn(unquoteName(rawName), type, line);
  col.depth = parents.length;
  col.path = [...parents, col.name].join('.');
  let t = type;
  if (t.endsWith('[]')) { col.array = true; t = t.slice(0, -2); }
  const ref = /^ref\(([^)]*)\)$/i.exec(t);
  if (ref) col.ref = splitRef(ref[1]);

  let rest = flags;
  const push = (a: string) => col.attrs.push(a);
  while (rest) {
    let m: RegExpExecArray | null;
    if ((m = /^->\s*("[^"]+"|[\w$-]+)(?:\.([\w$.-]+))?/.exec(rest))) { col.ref = { table: unquoteName(m[1]), col: m[2] }; rest = rest.slice(m[0].length).trim(); continue; }
    if ((m = /^default\s+("[^"]*"|'[^']*'|\S+)/i.exec(rest))) { col.default = unquoteName(m[1]).replace(/^'(.*)'$/s, '$1'); push(`default ${m[1]}`); rest = rest.slice(m[0].length).trim(); continue; }
    if ((m = /^check\s+("[^"]*"|\(.*\)|\S+)/i.exec(rest))) { col.check = unquoteName(m[1]); push(`check ${m[1]}`); rest = rest.slice(m[0].length).trim(); continue; }
    const [word, tail] = takeToken(rest);
    const w = word.toLowerCase();
    if (w === 'pk' || w === 'primary') { col.pk = true; push('pk'); if (w === 'primary' && /^key\b/i.test(tail)) { rest = tail.replace(/^key\s*/i, ''); continue; } }
    else if (w === 'fk') { col.fk = true; push('fk'); }
    else if (w === 'unique' || w === 'uk') { col.unique = true; push('unique'); }
    else if (w === 'index' || w === 'idx') { col.index = true; push('index'); }
    else if (w === 'required' || w === 'notnull') { col.notNull = true; push('not null'); }
    else if (w === 'not' && /^null\b/i.test(tail)) { col.notNull = true; push('not null'); rest = tail.replace(/^null\s*/i, ''); continue; }
    else if (w === 'null' || w === 'nullable') { col.notNull = false; }
    else if (w === 'auto' || w === 'autoincrement' || w === 'identity') { col.auto = true; push('auto'); }
    else push(word);
    rest = tail;
  }
  if (col.ref && !col.fk && !ref) { col.fk = true; col.attrs.push('fk'); }
  return col;
}

/** Writes a column back as a line, in the order `parseColumn` reads. */
export function formatColumn(c: Pick<ErdColumn, 'name' | 'type' | 'pk' | 'fk' | 'unique' | 'index' | 'notNull' | 'auto' | 'default' | 'check' | 'ref'> & { attrs?: string[]; array?: boolean }, docdbRef = false): string {
  const quoteIf = (s: string) => (/^[\w$-]+$/.test(s) ? s : `"${s.replace(/"/g, "'")}"`);
  const parts = [quoteIf(c.name), c.type || 'string'];
  if (c.pk) parts.push('pk');
  if (c.fk && !(c.ref && !docdbRef)) parts.push('fk');
  if (c.unique) parts.push('unique');
  if (c.index) parts.push('index');
  if (c.notNull && !c.pk) parts.push('not null');
  if (c.auto) parts.push('auto');
  if (c.default !== undefined) parts.push(`default ${/^[\w$().:+-]+$/.test(c.default) ? c.default : `"${c.default.replace(/"/g, "'")}"`}`);
  if (c.check) parts.push(`check "${c.check.replace(/"/g, "'")}"`);
  if (c.ref && !docdbRef) parts.push(`-> ${quoteIf(c.ref.table)}${c.ref.col ? `.${c.ref.col}` : ''}`);
  return parts.join(' ');
}

/** The short flags shown beside a column's type in the diagram. */
export const displayAttrs = (c: ErdColumn, documents = false) => [c.pk && 'pk', c.fk && !c.pk && 'fk', c.unique && 'unique', c.index && 'index', c.notNull && !c.pk && (documents ? 'required' : 'not null')].filter(Boolean) as string[];

// ---- table-level lines inside a block: `index (a, b)`, `unique (a, b)`, `pk (a, b)` ----

export function parseTableConstraint(s: string): { kind: 'index' | 'unique' | 'pk'; cols: string[] } | null {
  const m = /^(index|unique|pk)\s*\(([^)]*)\)$/i.exec(s.trim());
  if (!m) return null;
  const cols = m[2].split(',').map((x) => unquoteName(x.trim())).filter(Boolean);
  return cols.length ? { kind: m[1].toLowerCase() as 'index' | 'unique' | 'pk', cols } : null;
}
