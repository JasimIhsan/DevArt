// A data dictionary: the design written out as Markdown for a wiki or a pull request.
import { relationKind, RELATION_BADGE_TEXT } from './dbModel.ts';
import { pickTables } from './orm.ts';
import type { ParsedDiagram } from './dsl.ts';

const cell = (s: string | undefined) => (s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function toDictionary(d: ParsedDiagram, tables?: string[], includeRelated = false): string {
  const docs = d.type === 'docdb';
  const noun = docs ? 'collection' : 'table';
  const chosen = pickTables(d, tables, includeRelated);
  const names = new Set(chosen.map((t) => t.id));
  const out: string[] = [`# ${d.directives.title ?? (docs ? 'Document database' : 'Database')}`, ''];
  out.push(`${chosen.length} ${noun}${chosen.length === 1 ? '' : 's'}${!docs && d.directives.dialect ? `, ${d.directives.dialect}` : ''}.`, '');
  for (const t of chosen) {
    out.push(`## ${t.props.label ?? t.id}`, '');
    if (t.props.description) out.push(t.props.description, '');
    out.push(`| ${docs ? 'Field' : 'Column'} | Type | ${docs ? 'Required' : 'Nullable'} | Key | Default | References | Notes |`, '| --- | --- | --- | --- | --- | --- | --- |');
    for (const c of t.columns) {
      const key = [c.pk && 'primary', c.unique && 'unique', c.index && 'indexed', c.auto && 'auto'].filter(Boolean).join(', ');
      const required = c.notNull || c.pk;
      out.push(`| ${'  '.repeat(c.depth)}${cell(c.name)} | ${cell(c.type)} | ${docs ? (required ? 'yes' : 'no') : required ? 'no' : 'yes'} | ${key} | ${cell(c.default)} | ${c.ref ? cell(`${c.ref.table}${c.ref.col ? `.${c.ref.col}` : ''}`) : ''} | ${cell(c.check ? `check: ${c.check}` : c.container ? (c.array ? 'list of objects' : 'embedded object') : c.array ? 'list' : '')} |`);
    }
    out.push('');
    if (t.indexes.length) out.push('Indexes: ' + t.indexes.map((i) => `${i.unique ? 'unique ' : ''}(${i.cols.join(', ')})`).join('; '), '');
    const rels = d.relations.filter((r) => r.from === t.id || r.to === t.id);
    if (rels.length) {
      out.push('Relationships:', '');
      for (const r of rels) {
        const other = r.from === t.id ? r.to : r.from;
        const k = relationKind(r.fromCard, r.toCard);
        out.push(`- ${r.from}${r.fromCol ? `.${r.fromCol}` : ''} → ${r.to}${r.toCol ? `.${r.toCol}` : ''}: ${k} (${RELATION_BADGE_TEXT[k]})${r.label ? `, ${r.label}` : ''}${names.has(other) ? '' : ' (outside this export)'}`);
      }
      out.push('');
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
