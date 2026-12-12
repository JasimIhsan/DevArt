// The properties panel for database diagrams: a table or collection and its columns, a relationship, and the
// design as a whole (dialect, checks, import, and copying the code out). It edits through erdEdit.ts, so every
// change goes back into the diagram's code.
import { useEffect, useMemo, useRef, useState } from 'react';
import type * as Y from 'yjs';
import { isRequired, relationKind } from '../core/dbModel.ts';
import { copyAs, copyChoices, type CopyFormat } from '../core/copyAs.ts';
import { dbAddColumn, dbAddColumnLines, dbAttachColumns, dbConnect, dbDropBlock, dbDuplicateTable, dbExpandManyToMany, dbMoveColumn, dbRemoveColumn, dbRemoveRelation, dbRemoveTable, dbReverseRelation, dbSetRelationKind, dbSetTableProps, dbUpdateColumn, dbUpdateRelation, setDirective } from '../core/erdEdit.ts';
import { validateDb } from '../core/validate.ts';
import { fromSql } from '../core/sql.ts';
import { suggestDocuments } from '../core/suggest.ts';
import { color } from '../core/render.ts';
import { parseDiagram } from '../core/dsl.ts';
import type { ErdColumn, ErdRelation, ErdTable, GraphNode, ParsedDiagram } from '../core/dsl.ts';
import { ICON_NAMES } from '../core/icons.ts';
import { CARDINALITIES, RELATION_BADGE, SQL_DIALECTS, type Cardinality, type DiagramType, type RelationKind } from '../core/types.ts';
import type { DiagramSelection } from '../core/types.ts';
import { toast } from '../lib/ui.ts';
import { Dropdown, Field, Section, undoStep } from './controls.tsx';
import { ComboInput } from './ComboInput.tsx';
import { typeGroups } from '../core/dbTypes.ts';
import { Icon } from './ui.tsx';

const COLORS = ['blue', 'green', 'red', 'orange', 'purple', 'yellow', 'pink', 'teal', 'gray'];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

const CARD_LABEL: Record<Cardinality, string> = { '1..1': 'Exactly one', '0..1': 'Zero or one', '1..*': 'One or more', '0..*': 'Zero or more' };
const KINDS: { value: RelationKind; label: string }[] = [
  { value: 'one-to-one', label: 'One to one (1:1)' },
  { value: 'one-to-many', label: 'One to many (1:N)' },
  { value: 'many-to-one', label: 'Many to one (N:1)' },
  { value: 'many-to-many', label: 'Many to many (N:M)' },
];

interface Common {
  doc: Y.Doc;
  type: DiagramType;
  code: string;
  d: ParsedDiagram;
  title?: string;
  /** Saves new code. */
  edit: (next: string) => void;
  onSelection: (s: DiagramSelection | null) => void;
  diagramId: string;
}

/** An input that saves when it loses focus or Enter is pressed, so typing a name doesn't rename things on every key. */
function CommitInput({ value, onCommit, ariaLabel, placeholder, list, className }: { value: string; onCommit: (v: string) => void; ariaLabel: string; placeholder?: string; list?: string; className?: string }) {
  return (
    <input
      key={value} className={className} defaultValue={value} aria-label={ariaLabel} placeholder={placeholder} list={list} spellCheck={false}
      onBlur={(e) => { if (e.target.value !== value) onCommit(e.target.value); }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { (e.target as HTMLInputElement).value = value; (e.target as HTMLInputElement).blur(); } }}
    />
  );
}

// ---- copy as ----

const FORMAT_KEY = 'devart.copyFormat';
function savedFormat(type: DiagramType): CopyFormat {
  const choices = copyChoices(type);
  try { const v = localStorage.getItem(FORMAT_KEY) as CopyFormat | null; if (v && choices.some((c) => c.id === v)) return v; } catch { /* storage off */ }
  return choices[0].id;
}

/** Previews and copies the design (or chosen tables) as SQL, PostgreSQL, JavaScript and more. */
export function CopyAs({ d, type, tables, title }: { d: ParsedDiagram; type: DiagramType; tables?: string[]; title?: string }) {
  const [format, setFormat] = useState<CopyFormat>(() => savedFormat(type));
  const [related, setRelated] = useState(false);
  const [copied, setCopied] = useState(false);
  const choices = copyChoices(type);
  const choice = choices.find((c) => c.id === format) ?? choices[0];
  const text = useMemo(() => {
    try { return copyAs(d, choice.id, { tables, includeRelated: related }); } catch (e) { return `// Couldn't generate this: ${(e as Error).message}`; }
  }, [d, choice.id, tables?.join('\u0000'), related]);
  const pick = (id: CopyFormat) => { setFormat(id); try { localStorage.setItem(FORMAT_KEY, id); } catch { /* storage off */ } };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { toast("Couldn't copy. Select the code below and press Ctrl+C.", true); }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${(title || 'schema').replace(/[^\w-]+/g, '_')}.${choice.lang === 'prisma' ? 'prisma' : choice.lang}` });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <div className="prow">
        <select aria-label="Copy as" value={choice.id} onChange={(e) => pick(e.target.value as CopyFormat)}>
          <optgroup label="Common">{choices.filter((c) => c.group === 'main').map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</optgroup>
          {choices.some((c) => c.group === 'more') && <optgroup label="More">{choices.filter((c) => c.group === 'more').map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</optgroup>}
        </select>
        <button type="button" onClick={copy} disabled={!d.tables.length}><Icon name={copied ? 'check' : 'copy'} size={14} /> {copied ? 'Copied' : 'Copy'}</button>
      </div>
      {tables && <label className="chk"><input type="checkbox" checked={related} onChange={(e) => setRelated(e.target.checked)} /> Include tables it depends on</label>}
      <pre className="db-preview" tabIndex={0} aria-label={`${choice.label} code`}>{text || '// Nothing to show yet.'}</pre>
      {!tables && <button type="button" className="psec-action" onClick={download} disabled={!d.tables.length}><Icon name="download" size={12} /> Download {choice.label}</button>}
    </>
  );
}

// ---- a table ----

/** A small on/off flag on a column: NN, UQ, IX, AI. */
function Chip({ on, label, title, disabled, onClick }: { on: boolean; label: string; title: string; disabled?: boolean; onClick: () => void }) {
  return <button type="button" className={`db-chip ${on ? 'on' : ''}`} aria-pressed={on} aria-label={title} title={title} disabled={disabled} onClick={onClick}>{label}</button>;
}

function ColumnRow({ t, c, i, count, common, docs, isTarget, active, open, onToggle, onPick }: { t: ErdTable; c: ErdColumn; i: number; count: number; common: Common; docs: boolean; isTarget: (col: ErdColumn) => boolean; active: boolean; open: boolean; onToggle: () => void; onPick: (path: string) => void }) {
  const { type, code, edit, doc, d } = common;
  const el = useRef<HTMLDivElement>(null);
  // Picking a column on the canvas brings it into view here.
  useEffect(() => { if (active) el.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const step = (fn: () => string) => undoStep(doc, () => edit(fn()));
  const flag = (key: 'pk' | 'notNull' | 'unique' | 'index' | 'auto', value: boolean) => step(() => dbUpdateColumn(type, code, t.id, c.path, { [key]: value }));
  const chips = () => !c.container && (
    <><span className="db-chips-label">Constraints</span><div className="db-chips" role="group" aria-label={`Flags of column ${c.path}`}>
      <Chip on={c.notNull || c.pk} disabled={c.pk} label={docs ? 'Required' : 'Not null'} title={c.pk ? 'A primary key is never empty' : docs ? 'Required' : 'Not null'} onClick={() => flag('notNull', !c.notNull)} />
      <Chip on={c.unique} label="Unique" title="Unique" onClick={() => flag('unique', !c.unique)} />
      <Chip on={c.index} label="Index" title="Index" onClick={() => flag('index', !c.index)} />
      {!docs && <Chip on={c.auto} label="Auto number" title="Auto number" onClick={() => flag('auto', !c.auto)} />}
    </div></>
  );
  const targets = d.tables.flatMap((o) => o.columns.filter((k) => !k.container && k.depth === 0 && isTarget(k)).map((k) => ({ value: `${o.id}.${k.path}`, label: `${o.id}.${k.name}` })));
  const refValue = c.ref ? `${c.ref.table}.${c.ref.col ?? ''}` : '';
  return (
    <div ref={el} className={`db-col ${active ? 'active' : ''} ${open ? 'open' : ''} ${c.container ? 'container' : ''}`} style={{ paddingLeft: c.depth * 12 }} data-col-row={c.path} onFocusCapture={() => { if (!active) onPick(c.path); }}>
      <div className="db-col-main">
        {c.container ? <span className="db-pk-gap" /> : <Chip on={c.pk} label="PK" title={docs ? 'Key' : 'Primary key'} onClick={() => flag('pk', !c.pk)} />}
        <CommitInput className="db-col-name" value={c.name} ariaLabel={`Name of column ${c.path}`} onCommit={(v) => { const next = dbUpdateColumn(type, code, t.id, c.path, { name: v }); if (next === code) toast(`There is already a column called "${v}".`, true); else step(() => next); }} />
        {c.container
          ? <span className="muted small db-col-type">{c.array ? 'object[]' : 'object'}</span>
          : <ComboInput className="db-col-type" value={c.type} groups={typeGroups(docs, d.tables.map((o) => o.id).filter((n) => n !== t.id), c.type)} ariaLabel={`Type of column ${c.path}`}
              onPick={(v) => step(() => dbUpdateColumn(type, code, t.id, c.path, { type: v }))} onCommit={(v) => step(() => dbUpdateColumn(type, code, t.id, c.path, { type: v.trim() }))} />}
        <button type="button" className="ghost db-col-more" aria-expanded={open} aria-label={`More about column ${c.path}`} title="Constraints, default, what it points to, order, delete" onClick={onToggle}><Icon name="dots" size={14} /></button>
      </div>
      {open && (
        <div className="db-col-more-body">
          {chips()}
          {!c.container && (
            <>
              <Field label="Default"><CommitInput value={c.default ?? ''} ariaLabel={`Default of column ${c.path}`} placeholder="none" onCommit={(v) => step(() => dbUpdateColumn(type, code, t.id, c.path, { default: v.trim() || undefined }))} /></Field>
              {!docs && (
                <Field label="Points to">
                  <Dropdown ariaLabel={`Column ${c.path} references`} searchable value={refValue} placeholder="Nothing" onChange={(v) => {
                    const [table, ...rest] = v.split('.');
                    step(() => dbUpdateColumn(type, code, t.id, c.path, { ref: v ? { table, col: rest.join('.') || undefined } : undefined, fk: !!v }));
                  }} options={[{ value: '', label: 'Nothing' }, ...(c.ref && !targets.some((x) => x.value === refValue) ? [{ value: refValue, label: `${c.ref.table}${c.ref.col ? `.${c.ref.col}` : ''}` }] : []), ...targets]} />
                </Field>
              )}
            </>
          )}
          {docs && c.container && <button type="button" onClick={() => step(() => dbAddColumn(type, code, t.id, { name: 'field', type: 'string' }, c.path).code)}><Icon name="plus" size={12} /> Add field inside</button>}
          <div className="db-col-actions">
            <button type="button" disabled={i === 0} aria-label={`Move ${c.path} up`} title="Move up" onClick={() => step(() => dbMoveColumn(type, code, t.id, c.path, -1))}>↑</button>
            <button type="button" disabled={i === count - 1} aria-label={`Move ${c.path} down`} title="Move down" onClick={() => step(() => dbMoveColumn(type, code, t.id, c.path, 1))}>↓</button>
            <button type="button" className="danger" onClick={() => step(() => dbRemoveColumn(type, code, t.id, c.path))}><Icon name="trash" size={12} /> Delete</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A box to add columns by typing them the way the code writes them, one per line. Enter adds, Shift+Enter starts another line. */
function QuickAdd({ t, common, docs }: { t: ErdTable; common: Common; docs: boolean }) {
  const { doc, type, code, edit, onSelection, diagramId } = common;
  const [text, setText] = useState('');
  const add = () => {
    const r = dbAddColumnLines(type, code, t.id, text);
    if (!r.paths.length) { if (text.trim()) toast('Write a column name, then a type and any flags, like: email varchar(255) unique not null', true); return; }
    undoStep(doc, () => edit(r.code));
    onSelection({ diagramId, kind: 'node', id: t.id, col: r.paths[r.paths.length - 1] });
    setText('');
  };
  return (
    <textarea
      className="db-quick" rows={Math.min(5, Math.max(1, text.split('\n').length))} spellCheck={false} aria-label={docs ? 'Add fields' : 'Add columns'} value={text}
      placeholder={docs ? 'Add a field: tags string[] or owner ref(users)' : 'Add a column: email varchar(255) unique not null'}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); add(); } }}
    />
  );
}

export function TableForm({ common, node, activeCol }: { common: Common; node: GraphNode; activeCol?: string }) {
  const { doc, type, code, d, edit, onSelection, diagramId } = common;
  const docs = type === 'docdb';
  const t = d.tables.find((k) => k.id === node.id);
  const [kind, setKind] = useState<RelationKind>('many-to-one');
  // One column's options are open at a time, so the list never grows into several stacked cards.
  const [openCol, setOpenCol] = useState<string | null>(null);
  const [linkFrom, setLinkFrom] = useState('');
  const [linkTo, setLinkTo] = useState('');
  if (!t) return null;
  const step = (next: string) => undoStep(doc, () => edit(next));
  const props = t.props;
  const related = d.relations.map((r, i) => ({ r, i })).filter(({ r }) => r.from === t.id || r.to === t.id);
  const noun = docs ? 'collection' : 'table';
  const isTarget = (k: ErdColumn) => k.pk || k.unique;
  return (
    <div className="visual-form pform db-form">
      <Section title={cap(noun)}>
        <Field label="Name"><CommitInput value={t.id} ariaLabel={`${cap(noun)} name`} onCommit={(v) => {
          const name = v.trim();
          if (!name) return;
          const next = dbSetTableProps(type, code, t.id, { label: name });
          if (next === code) { toast(`There is already a ${noun} called "${name}".`, true); return; }
          step(next);
          onSelection({ diagramId, kind: 'node', id: name });
        }} /></Field>
        <Field label="About"><textarea rows={2} aria-label={`${cap(noun)} description`} placeholder="What it holds" value={props.description ?? ''} onChange={(e) => edit(dbSetTableProps(type, code, t.id, { description: e.target.value || undefined }))} /></Field>
        <Field label="Icon">
          <Dropdown ariaLabel="Icon" searchable value={props.icon ?? ''} onChange={(v) => step(dbSetTableProps(type, code, t.id, { icon: v || undefined }))}
            options={[{ value: '', label: 'None' }, ...(props.icon && !ICON_NAMES.includes(props.icon) ? [{ value: props.icon, label: props.icon }] : []), ...ICON_NAMES.map((i) => ({ value: i, label: i, icon: i }))]} />
        </Field>
        <Field label="Colour">
          <Dropdown ariaLabel="Colour" value={props.color ?? ''} onChange={(v) => step(dbSetTableProps(type, code, t.id, { color: v || undefined }))}
            options={[{ value: '', label: 'Default' }, ...(props.color && !COLORS.includes(props.color) ? [{ value: props.color, label: props.color, swatch: color(props.color) }] : []), ...COLORS.map((c) => ({ value: c, label: cap(c), swatch: color(c) }))]} />
        </Field>
      </Section>

      <Section title={docs ? 'Fields' : 'Columns'} actions={<span className="muted small db-count">{t.columns.length}</span>}>
        {!!t.columns.length && <div className="db-cols-head" aria-hidden="true"><span>Key</span><span>Name</span><span>Type</span></div>}
        <div className="db-cols">
          {t.columns.map((c, i) => <ColumnRow key={c.path} t={t} c={c} i={i} count={t.columns.length} common={common} docs={docs} isTarget={isTarget} active={activeCol === c.path} open={openCol === c.path} onToggle={() => setOpenCol(openCol === c.path ? null : c.path)} onPick={(path) => onSelection({ diagramId, kind: 'node', id: t.id, col: path })} />)}
          {!t.columns.length && <p className="muted small">No {docs ? 'fields' : 'columns'} yet.</p>}
        </div>
        <QuickAdd t={t} common={common} docs={docs} />
        {docs && (
          <div className="prow">
            <button type="button" onClick={() => step(dbAddColumn(type, code, t.id, { name: 'object' }, undefined, 'object').code)}><Icon name="plus" size={12} /> Object</button>
            <button type="button" onClick={() => step(dbAddColumn(type, code, t.id, { name: 'list' }, undefined, 'list').code)}><Icon name="plus" size={12} /> List</button>
          </div>
        )}
        <p className="muted small db-tip">Double-click a name or type on the table to edit it there. Tab moves to the next field.</p>
      </Section>

      <Section title="Relationships" actions={<span className="muted small db-count">{related.length}</span>}>
        {related.map(({ r, i }) => {
          const other = r.from === t.id ? r.to : r.from;
          const k = relationKind(r.fromCard, r.toCard);
          return (
            <button key={i} type="button" className="db-rel" onClick={() => onSelection({ diagramId, kind: 'edge', id: String(i) })}>
              <b>{RELATION_BADGE[k]}</b><span className="truncate">{r.from === t.id ? '' : '← '}{other === t.id ? 'itself' : other}{r.label ? ` · ${r.label}` : ''}</span>
            </button>
          );
        })}
        <p className="db-sub">Connect a {docs ? 'field' : 'column'}</p>
        <Field label="This">
          <Dropdown ariaLabel="Column to connect" searchable value={linkFrom} onChange={setLinkFrom} placeholder="New"
            options={[{ value: '', label: docs ? 'A new reference field' : 'A new key column' }, ...t.columns.filter((c) => !c.container && c.depth === 0).map((c) => ({ value: c.path, label: `${c.name}${c.pk ? ' (key)' : ''}` }))]} />
        </Field>
        <Field label="To">
          <Dropdown ariaLabel="Column to connect to" searchable value={linkTo} placeholder="Choose a column…" onChange={setLinkTo}
            options={d.tables.flatMap((o) => o.columns.filter((c) => !c.container && c.depth === 0).map((c) => ({ value: `${o.id}.${c.path}`, label: `${o.id}.${c.name}${c.pk ? ' (key)' : ''}`, icon: o.props.icon })))} />
        </Field>
        <Field label="Type">
          <select aria-label="New relationship type" value={kind} onChange={(e) => setKind(e.target.value as RelationKind)}>{KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>
        </Field>
        <button type="button" disabled={!linkTo} onClick={() => {
          const [toTable, ...rest] = linkTo.split('.');
          const r = dbConnect(type, code, { from: t.id, fromCol: linkFrom || undefined, to: toTable, toCol: rest.join('.') || undefined, kind });
          if (r.index < 0) { toast(r.note, true); return; }
          step(r.code);
          toast(r.note);
          setLinkTo('');
          onSelection({ diagramId, kind: 'edge', id: String(r.index) });
        }}><Icon name="plus" size={12} /> Connect</button>
        <p className="muted small">Or choose the Connect tool and drag from one column to another. Dropping on a table's title uses its key.</p>
      </Section>

      <Section title="Copy as" defaultOpen={false}>
        <CopyAs d={d} type={type} tables={[t.id]} title={common.title} />
      </Section>

      <Section title="Actions" defaultOpen={false}>
        <button type="button" onClick={() => { const r = dbDuplicateTable(type, code, t.id); step(r.code); onSelection({ diagramId, kind: 'node', id: r.id }); }}><Icon name="copy" size={14} /> Duplicate {noun}</button>
        <button type="button" className="danger" onClick={() => { step(dbRemoveTable(type, code, t.id)); onSelection(null); }}><Icon name="trash" size={14} /> Delete {noun}</button>
      </Section>
    </div>
  );
}

// ---- a relationship ----

export function RelationForm({ common, index }: { common: Common; index: number }) {
  const { doc, type, code, d, edit, onSelection, diagramId } = common;
  const r: ErdRelation | undefined = d.relations[index];
  if (!r) return null;
  const docs = type === 'docdb';
  const kind = relationKind(r.fromCard, r.toCard);
  const apply = (res: { code: string; index: number }) => { undoStep(doc, () => edit(res.code)); if (res.index >= 0 && res.index !== index) onSelection({ diagramId, kind: 'edge', id: String(res.index) }); };
  const update = (patch: Parameters<typeof dbUpdateRelation>[3]) => apply(dbUpdateRelation(type, code, index, patch));
  const cols = (table: string) => [{ value: '', label: 'Primary key (automatic)' }, ...(d.tables.find((t) => t.id === table)?.columns.filter((c) => !c.container).map((c) => ({ value: c.path, label: c.path })) ?? [])];
  const fromLabel = `${r.from}${r.fromCol ? `.${r.fromCol}` : ''}`, toLabel = `${r.to}${r.toCol ? `.${r.toCol}` : ''}`;
  const cardSelect = (side: 'fromCard' | 'toCard', owner: string) => (
    <label className="db-card">Each {owner} has
      <select aria-label={`How many ${owner === r.from ? r.to : r.from} for each ${owner}`} value={r[side]} onChange={(e) => update({ [side]: e.target.value as Cardinality })}>
        {CARDINALITIES.map((c) => <option key={c} value={c}>{CARD_LABEL[c]} ({c})</option>)}
      </select>
    </label>
  );
  return (
    <div className="visual-form pform db-form" key={index}>
      <Section title="Relationship">
        {(!r.fromCol || !r.toCol) && (
          <div className="db-warn">
            <span>This joins whole {docs ? 'collections' : 'tables'}, not columns.</span>
            <button type="button" onClick={() => { const c = dbAttachColumns(type, code, index); undoStep(doc, () => edit(c.code)); if (c.note) toast(c.note); if (c.index >= 0) onSelection({ diagramId, kind: 'edge', id: String(c.index) }); }}>Connect columns</button>
          </div>
        )}
        <p className="edge-ends db-ends"><span className="truncate" title={fromLabel}>{fromLabel}</span> <Icon name="arrow-right" size={14} /> <span className="truncate" title={toLabel}>{toLabel}</span></p>
        <Field label="Type">
          <select aria-label="Relationship type" value={kind} onChange={(e) => apply(dbSetRelationKind(type, code, index, e.target.value as RelationKind))}>
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </Field>
        <Field label="Label"><input aria-label="Relationship label" value={r.label ?? ''} placeholder="e.g. belongs to" onChange={(e) => edit(dbUpdateRelation(type, code, index, { label: e.target.value || undefined }).code)} onBlur={() => undoStep(doc, () => undefined)} /></Field>
        <button type="button" onClick={() => apply(dbReverseRelation(type, code, index))}><Icon name="swap" size={14} /> Reverse direction</button>
      </Section>
      <Section title="Each side">
        {cardSelect('toCard', r.from)}
        {cardSelect('fromCard', r.to)}
        <p className="muted small">{isRequired(r.toCard) ? `A ${r.from} always has a ${r.to} side` : `A ${r.from} can exist without any ${r.to}`}; {isRequired(r.fromCard) ? `a ${r.to} always has a ${r.from} side.` : `a ${r.to} can exist without any ${r.from}.`}</p>
      </Section>
      <Section title="Columns" defaultOpen={false}>
        {r.implied && <p className="muted small">Drawn by a column's reference, so change the columns there.</p>}
        <Field label={r.from}><Dropdown ariaLabel={`Column in ${r.from}`} searchable value={r.fromCol ?? ''} onChange={(v) => !r.implied && update({ fromCol: v || undefined })} options={cols(r.from)} /></Field>
        <Field label={r.to}><Dropdown ariaLabel={`Column in ${r.to}`} searchable value={r.toCol ?? ''} onChange={(v) => !r.implied && update({ toCol: v || undefined })} options={cols(r.to)} /></Field>
      </Section>
      <Section title="Actions" defaultOpen={false}>
        {kind === 'many-to-many' && !docs && <button type="button" onClick={() => { undoStep(doc, () => edit(dbExpandManyToMany(type, code, index))); onSelection(null); }}>Expand to a join table</button>}
        <button type="button" className="danger" onClick={() => { undoStep(doc, () => edit(dbRemoveRelation(type, code, index))); onSelection(null); }}><Icon name="trash" size={14} /> Delete relationship</button>
      </Section>
    </div>
  );
}

// ---- the whole design ----

export function DbOverview({ common, hasOffsets, onArrange, onAddDiagram }: { common: Common; hasOffsets: boolean; onArrange: () => void; onAddDiagram: (type: DiagramType, code: string, title: string) => void }) {
  const { doc, type, code, d, edit, onSelection, diagramId } = common;
  const docs = type === 'docdb';
  const findings = useMemo(() => validateDb(d), [d]);
  const [sql, setSql] = useState('');
  const [suggestion, setSuggestion] = useState<ReturnType<typeof suggestDocuments> | null>(null);
  const [importing, setImporting] = useState(false);
  const dialect = d.directives.dialect ?? '';
  const badges = d.directives.badges !== 'off';

  const importSql = () => {
    const r = fromSql(sql);
    if (!r.tables) { toast(r.skipped.length ? 'No CREATE TABLE statements found in that SQL.' : 'Paste some CREATE TABLE statements first.', true); return; }
    const have = new Set(d.tables.filter((t) => t.columns.length).map((t) => t.id));
    const clash = parseDiagram('erd', r.code).tables.map((t) => t.id).filter((id) => have.has(id));
    const body = clash.length ? dropTables(r.code, clash) : r.code;
    undoStep(doc, () => edit(`${code.replace(/\s+$/, '')}${code.trim() ? '\n' : ''}${body}`));
    toast(`Added ${r.tables - clash.length} table${r.tables - clash.length === 1 ? '' : 's'}${clash.length ? `, skipped ${clash.length} that already exist` : ''}${r.skipped.length ? `, ${r.skipped.length} statement${r.skipped.length === 1 ? '' : 's'} not understood` : ''}.`);
    setSql('');
    setImporting(false);
  };

  return (
    <div className="visual-form pform db-form">
      <Section title="Design">
        {!docs && (
          <Field label="SQL dialect">
            <select aria-label="SQL dialect" value={dialect} onChange={(e) => undoStep(doc, () => edit(setDirective(code, 'dialect', e.target.value || undefined)))}>
              <option value="">Postgres (default)</option>
              {SQL_DIALECTS.map((x) => <option key={x} value={x}>{x === 'postgres' ? 'PostgreSQL' : x === 'mysql' ? 'MySQL' : 'SQLite'}</option>)}
            </select>
          </Field>
        )}
        <label className="chk"><input type="checkbox" checked={badges} onChange={(e) => undoStep(doc, () => edit(setDirective(code, 'badges', e.target.checked ? undefined : 'off')))} /> Show 1:1, 1:N and N:M on lines</label>
        <p className="muted small">Select a {docs ? 'collection' : 'table'} or relationship to edit it. Use the Connect tool (C) and drag from one column to another to relate them.</p>
        {hasOffsets && <button type="button" onClick={onArrange}><Icon name="fit" size={14} /> Arrange automatically</button>}
      </Section>

      <Section title="Checks" actions={<span className={`muted small db-count ${findings.some((f) => f.severity === 'warning') ? 'warn' : ''}`}>{findings.length || 'None'}</span>}>
        {!findings.length && <p className="muted small">No problems found.</p>}
        <ul className="db-findings">
          {findings.map((f, k) => (
            <li key={k} className={f.severity}>
              <button type="button" onClick={() => (f.relation !== undefined ? onSelection({ diagramId, kind: 'edge', id: String(f.relation) }) : f.table && onSelection({ diagramId, kind: 'node', id: f.table }))}>{f.message}</button>
              {f.fix === 'expand-many-to-many' && f.relation !== undefined && <button type="button" className="psec-action" onClick={() => { undoStep(doc, () => edit(dbExpandManyToMany(type, code, f.relation!))); }}>Expand</button>}
              {f.fix === 'connect-columns' && f.relation !== undefined && <button type="button" className="psec-action" onClick={() => { const r = dbAttachColumns(type, code, f.relation!); undoStep(doc, () => edit(r.code)); if (r.note) toast(r.note); if (r.index >= 0) onSelection({ diagramId, kind: 'edge', id: String(r.index) }); }}>Connect columns</button>}
              {f.fix === 'add-primary-key' && f.table && <button type="button" className="psec-action" onClick={() => undoStep(doc, () => edit(dbAddColumn(type, code, f.table!, { name: docs ? '_id' : 'id', type: docs ? 'objectId' : 'uuid', pk: true }).code))}>Add key</button>}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Copy design as" defaultOpen={false}>
        <CopyAs d={d} type={type} title={common.title} />
      </Section>

      {!docs && (
        <Section title="As documents" defaultOpen={false}>
          {!suggestion ? (
            <>
              <p className="muted small">Suggests a document design for these tables: what to embed, what to reference, and which join tables become lists.</p>
              <button type="button" disabled={!d.tables.length} onClick={() => setSuggestion(suggestDocuments(d))}>Suggest a document design</button>
            </>
          ) : (
            <>
              <ul className="db-notes">{suggestion.notes.map((n, k) => <li key={k}>{n}</li>)}</ul>
              <pre className="db-preview" tabIndex={0} aria-label="Suggested document design">{suggestion.code}</pre>
              <div className="prow">
                <button type="button" onClick={() => { onAddDiagram('docdb', suggestion.code, `${common.title ?? 'Database'} (documents)`); setSuggestion(null); }}>Add as new diagram</button>
                <button type="button" className="ghost" onClick={() => setSuggestion(null)}>Close</button>
              </div>
            </>
          )}
        </Section>
      )}

      {!docs && (
        <Section title="Import SQL" defaultOpen={false}>
          {!importing ? <button type="button" onClick={() => setImporting(true)}>Paste CREATE TABLE…</button> : (
            <>
              <textarea className="db-sql" rows={8} aria-label="SQL to import" placeholder={'CREATE TABLE users (\n  id uuid PRIMARY KEY,\n  email text NOT NULL UNIQUE\n);'} value={sql} onChange={(e) => setSql(e.target.value)} spellCheck={false} />
              <div className="prow"><button type="button" onClick={importSql} disabled={!sql.trim()}>Add to diagram</button><button type="button" className="ghost" onClick={() => { setImporting(false); setSql(''); }}>Cancel</button></div>
              <p className="muted small">Reads CREATE TABLE, ALTER TABLE … ADD CONSTRAINT and CREATE INDEX. Tables that already exist are left alone.</p>
            </>
          )}
        </Section>
      )}
    </div>
  );
}

// ---- helper for the import ----

/** Removes the named tables' blocks from freshly generated code. References to them stay, and point at the tables already in the diagram. */
function dropTables(code: string, ids: string[]) {
  let next = code;
  for (const id of ids) next = dbDropBlock('erd', next, id);
  return next;
}
