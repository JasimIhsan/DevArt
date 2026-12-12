// The column types offered in the type dropdown, grouped, for relational tables and for document collections.

export interface TypeGroup { label: string; types: string[] }

const RELATIONAL: TypeGroup[] = [
  { label: 'Text', types: ['text', 'varchar(255)', 'char(1)'] },
  { label: 'Numbers', types: ['int', 'bigint', 'smallint', 'numeric(10,2)', 'float'] },
  { label: 'Date and time', types: ['timestamptz', 'timestamp', 'date', 'time'] },
  { label: 'Other', types: ['uuid', 'boolean', 'jsonb', 'bytea'] },
];

const DOCUMENT: TypeGroup[] = [
  { label: 'Text', types: ['string', 'objectId'] },
  { label: 'Numbers', types: ['int', 'long', 'double', 'decimal'] },
  { label: 'Other', types: ['bool', 'date', 'json'] },
  { label: 'Lists', types: ['string[]', 'int[]', 'objectId[]'] },
];

/**
 * The groups to offer. Collections add references to each other (`ref(users)`, `ref(users)[]`), and a type the column
 * already has that isn't in the list is shown first, so it can always be picked again.
 */
export function typeGroups(documents: boolean, collections: string[] = [], current?: string): TypeGroup[] {
  const groups = (documents ? DOCUMENT : RELATIONAL).map((g) => ({ ...g, types: [...g.types] }));
  if (documents && collections.length) groups.push({ label: 'References', types: collections.slice(0, 8).flatMap((c) => [`ref(${c})`, `ref(${c})[]`]) });
  const known = new Set(groups.flatMap((g) => g.types));
  if (current && !known.has(current)) groups.unshift({ label: 'Current', types: [current] });
  return groups;
}
