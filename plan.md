# Database designer: plan

Status: **implemented** (phases 1 to 5 and most of phase 6). The sections below are the original plan. What differs from it:

- **Open questions were not answered, so defaults were used:** one generic `docdb` model; Prisma, Drizzle, TypeORM, Mongoose, TypeScript and JSON Schema exports; Postgres, MySQL and SQLite plus a portable SQL flavour.
- **Copy a table as code was added** (not in the written plan): select a table > **Copy as** SQL, PostgreSQL or JavaScript, plus MySQL, SQLite, TypeScript, Prisma, Drizzle, TypeORM, Mongoose and JSON Schema. **Include tables it depends on** adds parents and many-to-many partners so the paste runs on an empty database. For a document collection, JavaScript is a Mongoose schema; for a table it is a plain object (columns, keys, references, relations). The whole design copies from **Copy design as** with nothing selected.
- **Migration diff was dropped,** as requested.
- **Not built:** sample data generator, data dictionary export, relational-to-document suggestions.
- **Added beyond the plan:** `check_schema` and `import_sql` MCP tools, `dialect` and `badges` settings, join-table expansion for many-to-many, table duplication, and SQL import that keeps references to tables already in the diagram.
- **Behaviour change:** a column named `title` used to be read as the diagram title; it is now a column.
- **Still to do:** redeploy the MCP function (`npm run mcp:bundle`, then `supabase functions deploy mcp --no-verify-jwt`), and try the editor with a real Google sign-in. It was checked in a browser through a temporary harness that skips sign-in.

User-facing docs are in the README ("Database designer") and `docs/mcp.md`.

## Goal

Let a developer design a database in DevArt, relational (tables) or non-relational (documents), draw connections between the tables or documents, and label each connection one-to-one, one-to-many or many-to-many etc. Add the tools that make the result useful: SQL and schema import and export, validation, and docs.

## What exists today

DevArt already has a code-first `erd` diagram type, and the plan builds on it instead of starting over.

| Piece               | Where                                                       | State                                                                                                                                           |
| ------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Parser (`erd` mode) | `src/core/dsl.ts` (~L193)                                   | Tables with `name type attrs` columns. Relations `>` many-to-one, `<` one-to-many, `-` one-to-one, `<>` many-to-many, between `table.col` pairs |
| Renderer            | `src/core/render.ts` `renderErd` (~L540)                    | Table cards, crow's-foot ends, anchors on the column row, labels                                                                                |
| Mermaid in and out  | `src/core/mermaid.ts`, `src/core/fromMermaid.ts`            | Both directions for `erDiagram`                                                                                                                 |
| Template            | `src/core/templates.ts` `blog-erd`                          | One example                                                                                                                                     |
| Visual editing      | `VISUAL_TYPES` / `DRAGGABLE_TYPES` in `src/core/dslEdit.ts` | **ERD is code-only.** Architecture, flowchart and BPMN can be edited and dragged on the canvas, ERD cannot                                      |
| Storage and MCP     | `files.canvas` jsonb, `supabase/functions/mcp`              | A diagram is `{type:'diagram', diagramType, code}`, so a new feature that stays in `code` needs no migration                                    |

The gaps this plan fills:

1. You can't draw a relation or add a column on the canvas, only in code.
2. Relations can't say optional versus required (zero-or-one versus exactly-one), and the type is only visible as line-end marks, with no legend or label.
3. There is no document (NoSQL) model.
4. There is nothing that turns a design into something a developer ships (SQL, ORM schema, JSON Schema) or reads an existing schema in.

## Design decisions

- **Keep diagrams as code.** Everything stays in the `code` string, so saving, undo, Mermaid export, the MCP server and the templates keep working with no database migration.
- **Extend `erd`, add one new type `docdb`.** Relational stays `erd`. Documents get their own type because the shapes differ: nested fields, arrays, embed versus reference.
- **Backward compatible.** Existing `erd` code must parse and render exactly as before. New syntax is additive and the old `> < - <>` operators keep working.
- **Pure logic in `src/core/`, UI in `src/components/`.** New converters are pure functions with `node --test` tests in `tests/`, like the existing ones. The MCP function imports `src/core`, so it gets the new types for free once re-bundled.

## 1. Relationship types (core of the request)

### Syntax

Keep the existing operators and add explicit cardinality with optionality:

```
users.id - profiles.user_id            // one-to-one (existing)
posts.author_id > users.id             // many-to-one (existing)
users.id < posts.author_id             // one-to-many (existing)
posts.id <> tags.id                    // many-to-many (existing)

// new: explicit cardinality, "min..max" on each side
users.id 1..1 -- 0..1 profiles.user_id
users.id 1..1 -- 0..* posts.author_id
```

Cardinality tokens are `1`, `0..1`, `1..*`, `0..*` (aliases `one`, `many`). The old operators map to defaults (`>` is `0..* -- 1..1`), so nothing already drawn changes.

### Rendering

- Draw the proper crow's-foot set: bar (one), bar-bar (exactly one), circle-bar (zero or one), foot (many), circle-foot (zero or many). Today only bar and foot exist.
- Show a small type badge on the line (`1:1`, `1:N`, `N:M`), toggle in the panel.
- Dashed line for non-identifying relationships (FK is not part of the child's PK).
- Self-references (e.g. `employees.manager_id > employees.id`) draw as a loop. Check the current layout handles it.

### Many-to-many

Many-to-many is a conceptual relation. In a relational model it needs a junction table. Add an action **Expand to join table** that replaces `A <> B` with a generated `a_b` table and two many-to-one relations. SQL export does this automatically.

## 2. Relational model (`erd`)

- **Column attributes**: `pk`, `fk`, `unique`, `not null`, `default <expr>`, `index`, `check`, and `ref` shorthand (`author_id uuid fk -> users.id`) that also creates the relation, so the column and the line can't disagree.
- **Composite keys and indexes**: table-level `index (a, b)` and `pk (a, b)`.
- **Types**: a known-type list per dialect (Postgres, MySQL, SQLite) with a generic fallback. Unknown types become a warning, not an error.
- **Table notes**: `description` prop shown on hover and in the docs export.

## 3. Document model (`docdb`)

New diagram type for MongoDB, Firestore, DynamoDB and similar.

```
// Document database
users [color: blue] {
  _id objectId pk
  email string unique
  address {              // embedded object
    street string
    city string
  }
  roles string[]         // array of scalars
  orders ref(orders)[]   // array of references
}
orders {
  _id objectId pk
  user_id ref(users)
  items {                // embedded array of objects
    sku string
    qty int
  }[]
}
users.orders < orders._id: references
```

- **Collections** render as cards, like tables. **Embedded** objects and arrays render nested and indented inside the card, collapsible.
- **Connections**: `ref(...)` fields draw a line to the target collection. Embedding is shown by nesting, with an optional `embeds` line for a collection that is embedded elsewhere.
- **Relationship types** reuse section 1: a single `ref` is many-to-one, `ref[]` is one-to-many, and a pair of `ref[]` is many-to-many.
- **Field attributes**: `required`, `unique`, `index`, `ttl`, `default`.
- Parsed into the same `ParsedDiagram` shape (a `collections` list) so the layout and export code is shared.

## 4. Visual editing (draw on the canvas)

Today ERD can only be edited in code. Add it to `VISUAL_TYPES` and `DRAGGABLE_TYPES` and extend `dslEdit.ts`:

- Add a table or collection from the left panel, rename it, drag it. Positions persist in the element's existing `nodeOffsets`.
- Add, rename, retype, reorder and delete columns in the right panel, with attribute toggles.
- **Draw a relation by dragging from a column to a column** (reuses the existing "drag the dot to connect" gesture in `Canvas.tsx`). A small picker then asks for the relationship type: one-to-one, one-to-many, many-to-many, with optional/required toggles.
- Click a relation to change its type, swap direction, edit the label, or delete it.
- Every visual edit rewrites the code through `dslEdit.ts`, as the other diagram types do, so code and canvas stay in step.

## 5. Developer features

Ordered by value to a developer. Each is a pure function over `ParsedDiagram` plus a small UI entry in the Export menu or panel.

| #   | Feature                                      | Notes                                                                                                                                                                                 |
| --- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **SQL DDL export** (Postgres, MySQL, SQLite) | `CREATE TABLE`, PKs, FKs, unique, indexes, join tables for many-to-many, correct `ON DELETE` option per relation                                                                      |
| 2   | **SQL import**                               | Paste `CREATE TABLE` statements, get a diagram. Handles the common 90%: columns, PK, FK, unique, inline and table-level constraints                                                   |
| 3   | **Validation panel**                         | Table without a primary key, FK pointing at a missing table or column, FK/PK type mismatch, many-to-many without a junction, duplicate names, reserved words, naming-convention check |
| 4   | **ORM and schema export**                    | Prisma schema, Drizzle (TypeScript), TypeORM entities, Mongoose schemas and MongoDB JSON Schema for `docdb`, TypeScript interfaces                                                    |
| 5   | **Sample data generator**                    | Generate `INSERT` rows or a JSON seed that respects FK order                                                                                                                          |
| 6   | **Data dictionary export**                   | Markdown doc of tables, columns, types, keys, relations and notes                                                                                                                     |
| 7   | **Relational to document suggestion**        | Suggest embed versus reference from the relationship types (1:1 and small 1:N embed, N:M reference)                                                                                   |
| 8   | **Dialect switch**                           | One design, choose Postgres / MySQL / SQLite, and the type picker and export follow                                                                                                   |
| 9   | **Templates**                                | E-commerce, SaaS multi-tenant, blog (exists), chat, plus a MongoDB e-commerce and a Firestore chat                                                                                    |

MVP is 1 through 4. Items 5 through 9 are a second pass.

## 6. MCP and docs

- Add `docdb` to `DIAGRAM_TYPES`, so the MCP `create_diagram`, `update_diagram` and `render_diagram` tools accept it.
- Add new MCP tools `export_sql` and `import_sql`, so Claude can design a schema from a description and hand back DDL.
- Update `SYNTAX_REFERENCE` in `dsl.ts` (the MCP syntax guide serves this), `README.md` and `docs/mcp.md`.
- Re-run `npm run mcp:bundle` and redeploy the Edge Function.

## File-level changes

| File                                    | Change                                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `src/core/types.ts`                     | Add `'docdb'` to `DiagramType`, `Cardinality` and relation types                                       |
| `src/core/dsl.ts`                       | Cardinality tokens, `ref ->` shorthand, table-level `index`/`pk`, `docdb` parse mode, syntax reference |
| `src/core/render.ts`                    | Full crow's-foot markers, badges, dashed non-identifying lines, self-loop, nested `docdb` cards        |
| `src/core/dslEdit.ts`                   | Column and relation edit operations for `erd` and `docdb`                                              |
| `src/core/sql.ts` (new)                 | `toSql(parsed, dialect)` and `fromSql(text)`                                                           |
| `src/core/orm.ts` (new)                 | Prisma, Drizzle, TypeORM, Mongoose, TypeScript and JSON Schema generators                              |
| `src/core/validate.ts` (new)            | Schema lint rules returning `DiagramIssue[]`                                                           |
| `src/core/mermaid.ts`, `fromMermaid.ts` | Carry the new cardinality both ways                                                                    |
| `src/core/templates.ts`                 | New ERD and docdb templates                                                                            |
| `src/components/DiagramPanel.tsx`       | Column editor, relation editor, validation list                                                        |
| `src/components/Canvas.tsx`             | Column-to-column connect gesture, relation picker                                                      |
| `src/components/ExportMenu.tsx`         | SQL, ORM and docs export, SQL import entry                                                             |
| `src/components/TemplatePicker.tsx`     | Label for the new type                                                                                 |
| `supabase/functions/mcp/index.ts`       | New type and tools                                                                                     |
| `tests/`                                | `erd.test.ts`, `docdb.test.ts`, `sql.test.ts`, `orm.test.ts`, `validate.test.ts`, `dslEdit` additions  |

No Supabase schema migration is needed.

## Delivery phases

Each phase ends with `npm run typecheck`, `npm test`, and a manual check in the running editor.

1. **Relationship model.** Cardinality syntax, full crow's-foot rendering, badges, Mermaid round trip, tests. _Delivers the headline request for relational diagrams._
2. **Visual ERD editing.** Add tables, edit columns, drag column-to-column to connect, relation type picker.
3. **Document model.** `docdb` parser, nested rendering, refs and relation types, templates.
4. **Developer exports.** SQL export and import, validation panel, ORM and JSON Schema export.
5. **MCP and docs.** New type, SQL tools, README and syntax reference, re-bundle and deploy.
6. **Second pass.** Sample data, data dictionary, relational-to-document suggestions, dialect switch.

## Risks

- **Layout quality.** ERDs with many tables and self-references can tangle. The existing `layoutGraph` is a dagre layout. If it isn't good enough for tall tables, tune ranks and spacing before adding features.
- **Canvas.tsx is 1,100+ lines.** The column-to-column gesture must reuse the existing connect logic, not fork it.
- **SQL import scope.** A real SQL parser is large. Limit it to `CREATE TABLE` / `ALTER TABLE ... ADD CONSTRAINT` and report anything else as skipped, rather than guessing.
- **Syntax growth.** The line-based DSL gets harder to read with more attributes. Keep one concept per token and add every form to `SYNTAX_REFERENCE`.

## Open questions

1. **Scope of the first release.** Phases 1 to 4, or ship phase 1 and 2 first and review before the rest?
2. **Document databases.** Is one generic `docdb` model enough, or do you want MongoDB-specific and Firestore/DynamoDB-specific exports from the start?
3. **Which ORM exports matter most?** Prisma and Drizzle are listed first. Say which to drop or add.
4. **SQL dialects.** Postgres, MySQL and SQLite, or Postgres only for the first cut?
