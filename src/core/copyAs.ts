// "Copy as": one table, several tables, or the whole design, as code in the format a developer asks for.
import { toDictionary } from './dictionary.ts';
import { toDynamoDb, toFirestoreRules, toMongoShell } from './docExport.ts';
import { sampleSql } from './sampleData.ts';
import { suggestDocuments } from './suggest.ts';
import { toDrizzle, toJavaScript, toJsonSchema, toMongoose, toPrisma, toTypeOrm, toTypeScript } from './orm.ts';
import { toSql } from './sql.ts';
import type { ParsedDiagram } from './dsl.ts';
import type { DiagramType } from './types.ts';

export type CopyFormat = 'sql' | 'postgres' | 'mysql' | 'sqlite' | 'javascript' | 'typescript' | 'prisma' | 'drizzle' | 'typeorm' | 'mongoose' | 'jsonschema' | 'mongodb' | 'firestore' | 'dynamodb' | 'sampledata' | 'dictionary' | 'documents';

export interface CopyChoice { id: CopyFormat; label: string; /** For a code box's syntax hint and a file extension. */ lang: string; group: 'main' | 'more' }

const ALL: (CopyChoice & { types: DiagramType[] })[] = [
  { id: 'sql', label: 'SQL', lang: 'sql', group: 'main', types: ['erd'] },
  { id: 'postgres', label: 'PostgreSQL', lang: 'sql', group: 'main', types: ['erd'] },
  { id: 'javascript', label: 'JavaScript', lang: 'js', group: 'main', types: ['erd', 'docdb'] },
  { id: 'mysql', label: 'MySQL', lang: 'sql', group: 'more', types: ['erd'] },
  { id: 'sqlite', label: 'SQLite', lang: 'sql', group: 'more', types: ['erd'] },
  { id: 'typescript', label: 'TypeScript types', lang: 'ts', group: 'more', types: ['erd', 'docdb'] },
  { id: 'prisma', label: 'Prisma schema', lang: 'prisma', group: 'more', types: ['erd'] },
  { id: 'drizzle', label: 'Drizzle (TypeScript)', lang: 'ts', group: 'more', types: ['erd'] },
  { id: 'typeorm', label: 'TypeORM entities', lang: 'ts', group: 'more', types: ['erd'] },
  { id: 'mongoose', label: 'Mongoose schemas', lang: 'js', group: 'more', types: ['docdb'] },
  { id: 'jsonschema', label: 'JSON Schema', lang: 'json', group: 'more', types: ['erd', 'docdb'] },
  { id: 'mongodb', label: 'MongoDB shell (mongosh)', lang: 'js', group: 'more', types: ['docdb'] },
  { id: 'firestore', label: 'Firestore security rules', lang: 'rules', group: 'more', types: ['docdb'] },
  { id: 'dynamodb', label: 'DynamoDB create-table JSON', lang: 'json', group: 'more', types: ['docdb'] },
  { id: 'sampledata', label: 'Sample data', lang: 'txt', group: 'more', types: ['erd', 'docdb'] },
  { id: 'dictionary', label: 'Data dictionary (Markdown)', lang: 'md', group: 'more', types: ['erd', 'docdb'] },
  { id: 'documents', label: 'Document design suggestion', lang: 'txt', group: 'more', types: ['erd'] },
];

/** Every format, for tools that take one by name. */
export const COPY_FORMATS = ALL.map((c) => c.id);

/** The formats that make sense for a relational or a document design. */
export const copyChoices = (type: DiagramType): CopyChoice[] => ALL.filter((c) => c.types.includes(type)).map(({ types: _types, ...c }) => c);

export interface CopyOptions {
  /** Only these tables; leave out for the whole design. */
  tables?: string[];
  /** Also the tables they depend on. */
  includeRelated?: boolean;
}

export function copyAs(d: ParsedDiagram, format: CopyFormat, opts: CopyOptions = {}): string {
  const { tables, includeRelated = false } = opts;
  switch (format) {
    case 'sql': return toSql(d, { dialect: 'ansi', tables, includeRelated });
    case 'postgres': return toSql(d, { dialect: 'postgres', tables, includeRelated });
    case 'mysql': return toSql(d, { dialect: 'mysql', tables, includeRelated });
    case 'sqlite': return toSql(d, { dialect: 'sqlite', tables, includeRelated });
    case 'javascript': return toJavaScript(d, tables, includeRelated);
    case 'typescript': return toTypeScript(d, tables, includeRelated);
    case 'prisma': return toPrisma(d, tables, includeRelated);
    case 'drizzle': return toDrizzle(d, undefined, tables, includeRelated);
    case 'typeorm': return toTypeOrm(d, tables, includeRelated);
    case 'mongoose': return toMongoose(d, tables, includeRelated);
    case 'jsonschema': return toJsonSchema(d, tables, includeRelated);
    case 'mongodb': return toMongoShell(d, tables, includeRelated);
    case 'firestore': return toFirestoreRules(d, tables, includeRelated);
    case 'dynamodb': return toDynamoDb(d, tables, includeRelated);
    case 'sampledata': return sampleSql(d, { tables, includeRelated });
    case 'dictionary': return toDictionary(d, tables, includeRelated);
    case 'documents': { const r = suggestDocuments(d); return `${r.notes.map((n) => `// ${n}`).join('\n')}${r.notes.length ? '\n\n' : ''}${r.code}\n`; }
  }
}
