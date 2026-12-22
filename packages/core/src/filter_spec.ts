import { discoverAggregateSources, type LucidModelLike } from './aggregate.js';
import type { FieldAliases } from './field_aliases.js';
import type { FilterFieldTypeInfo } from './generate_client.js';
import type { ColumnFilter } from './operators.js';
import type {
  AllowList,
  ComputedFields,
  FilterConfig,
  FilterFieldKind,
  FullTextSearchConfig,
  SortItem,
  VectorSimilarityConfig,
} from './types.js';
import { InvalidColumnFilterError } from './validate-column-filter.js';

/**
 * Thrown when a {@link defineFilter} declaration is itself invalid (a developer
 * error surfaced at wiring time, not a bad client request). Request-time
 * violations (a disallowed field under `throwOnInvalid`) still surface as
 * `InvalidColumnFilterError` from the runner — this is the one new typed error,
 * for the declaration boundary the NestJS `@Filterable` decorator guarded.
 */
export class FilterDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FilterDefinitionError';
  }
}

/** Column-level allow-list for a relation: `'*'` (any column) or a bare-name list. */
export type RelationColumns = string[] | '*';

/**
 * The colocated allow-list form: field name → its column kind, declaring both at once.
 *
 * The array form makes every non-string field appear twice (once in `filterable`, once in
 * `fieldTypes`); this states each field and its type in one place, and desugars to exactly that
 * pair. Fields whose kind carries no contract can still use `'string'` — it is the no-op kind.
 *
 * ```ts
 * defineFilter({ filterable: { advisorId: 'string', dayOfWeek: 'number', isRecurring: 'boolean' } })
 * ```
 */
export type FilterableMap = Record<string, FilterFieldKind>;

/** `filterable` as accepted on input: the classic list/`'*'`, or the colocated map. */
export type FilterableInput = RelationColumns | FilterableMap;

/** True for the colocated map form (a plain object, not an array and not `'*'`). */
function isFilterableMap(input: FilterableInput): input is FilterableMap {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}

/** Desugar `filterable` to the allow-list the rest of the lib consumes. */
function normalizeFilterable(input: FilterableInput): RelationColumns {
  return isFilterableMap(input) ? Object.keys(input) : input;
}

/** Extract the `fieldTypes` a colocated `filterable` map declares, or undefined for other forms. */
function fieldTypesFromFilterable(
  input: FilterableInput,
): Record<string, FilterFieldTypeInfo> | undefined {
  if (!isFilterableMap(input)) return undefined;
  const out: Record<string, FilterFieldTypeInfo> = {};
  for (const [field, kind] of Object.entries(input)) out[field] = { kind };
  return out;
}

/**
 * The filterable/sortable declaration for one whitelisted relation, keyed by the
 * relation name on the owning model. Column names are **bare** (unprefixed) — the
 * request field is the dotted path `relation.column`. Nesting `relations` again
 * whitelists deeper paths (`relation.child.column`), bounded by `maxDepth`.
 */
export interface RelationSpec {
  /**
   * Columns of the related model clients may filter on. Defaults to `[]` (none): a
   * relation's columns are deny-by-default, exactly like the base `filterable`, so
   * declaring a relation never exposes its secrets (`author.password`). List the
   * columns explicitly; `'*'` opts every column in (use with care).
   */
  filterable?: RelationColumns;
  /** Columns of the related model clients may sort on. Defaults to `filterable`. */
  sortable?: RelationColumns;
  /** Further whitelisted relations reachable from this one (one hop deeper). */
  relations?: Record<string, RelationSpec>;
  /**
   * Numeric child columns exposed to the to-many aggregate functions
   * (`$sum`/`$avg`/`$min`/`$max`) — e.g. `['views', 'total']` makes
   * `posts.$sum.views` and `posts.$max.total` filterable/sortable. `$count`
   * needs no column and is synthesised for every to-many relation regardless.
   *
   * Because Lucid does not reflect a column's SQL type, listing a column here is
   * how the developer asserts it is numeric (the aggregate allow-list). Only
   * meaningful when the owning {@link DefineFilterOptions.model} is set so the
   * relation's FK/pivot metadata can be discovered; ignored otherwise.
   */
  aggregates?: string[];
}

/**
 * Reads the current tenant id from the request context (the AdonisJS
 * `HttpContext`, or any object the caller passes). A `null`/`undefined` result
 * means "no tenant in context" — tenant scoping is then skipped (opt-in, exactly
 * like the NestJS `@TenantScoped` no-op when no tenant resolves).
 */
export type TenantResolver = (ctx: unknown) => string | number | null | undefined;

/** Tenant auto-scope: constrain `column` to the tenant id resolved from ctx. */
export interface TenantScopeSpec {
  /** The model column constrained to the current tenant id (e.g. `'tenantId'`). */
  column: string;
  /** Resolves the tenant id from the request ctx. Nullish → scope is skipped. */
  resolve: TenantResolver;
}

/**
 * The declarative filter definition — the idiomatic AdonisJS reimplementation of
 * everything the NestJS `@Filterable`/`@Relations`/`@TenantScoped` decorators
 * encoded, as a plain options object (no decorators, no metadata reflection).
 */
export interface DefineFilterOptions {
  /**
   * Columns clients may filter on. Three forms:
   * - `['a', 'b']` — a bare allow-list.
   * - `'*'` — any base column (use with care).
   * - `{ a: 'string', b: 'number' }` — the colocated form: allow-list AND {@link
   *   DefineFilterOptions.fieldTypes} in one place, so a non-string field is not written twice.
   */
  filterable: FilterableInput;
  /** Columns clients may sort on. Defaults to {@link DefineFilterOptions.filterable}. */
  sortable?: RelationColumns;
  /**
   * Columns the free-text `search` term scans with a portable ILIKE — the
   * default search path when {@link DefineFilterOptions.fullText} is not set.
   */
  searchable?: string[];
  /**
   * Per-field column value types. Declaring a field here does two things at once:
   *
   * 1. **Server-side validation.** A query-string filter value is always a string, and Postgres
   *    silently casts the benign cases (`day_of_week = '3'` works) — so the gap stays invisible
   *    until a client sends something uncastable (`is_recurring = 'xyz'`), which raises
   *    `invalid input syntax for type boolean` at the database and surfaces as a **500 driven by
   *    user input**. With a declared kind the value is coerced up front, and one that can't be
   *    coerced is treated exactly like a disallowed field: dropped, or a loud
   *    `InvalidColumnFilterError` (→ 400) under {@link DefineFilterOptions.throwOnInvalid}.
   * 2. **Type-aware client codegen.** `make:filter-client` reads the same declaration, so the
   *    emitted client narrows operators per field instead of being operator-permissive.
   *
   * One declaration, both ends. Undeclared fields keep the previous behaviour (no coercion), so
   * adding this to an existing spec is opt-in and backwards compatible.
   */
  fieldTypes?: Record<string, FilterFieldTypeInfo>;
  /**
   * Opt-in Postgres tsvector full-text search. When set, the request `search`
   * string routes through `websearch_to_tsquery`/`@@` (and optional `ts_rank`)
   * instead of the ILIKE `searchable` scan. Column(s) + language + rank.
   */
  fullText?: FullTextSearchConfig;
  /** Whitelisted relations and their nested filterable/sortable columns. */
  relations?: Record<string, RelationSpec>;
  /**
   * The owning Lucid model — enables to-many aggregate fields
   * (`$count`/`$sum`/`$avg`/`$min`/`$max`). Its relation metadata (hasMany /
   * manyToMany FK + pivot columns) is introspected at build time to synthesise
   * aggregate computed sources for the whitelisted {@link relations}. Optional;
   * without it, aggregate fields are simply not available (the feature degrades
   * gracefully) — every other feature works with or without it. Also supplies
   * the default {@link table} (the model's table name) used as the correlated
   * subquery's outer alias.
   */
  model?: LucidModelLike;
  /**
   * Maximum relation-path depth (number of relation hops; a base column is
   * depth 0, `posts.title` is depth 1, `posts.comments.body` is depth 2).
   * Defaults to the deepest declared relation nesting. An explicit smaller value
   * caps paths even when a deeper relation is declared.
   */
  maxDepth?: number;
  /** Client-alias → resolved-target field remapping (see {@link resolveFieldAlias}). */
  aliases?: FieldAliases;
  /**
   * Opt-in pgvector embedding-similarity ordering (distinct from text `search`):
   * declares the vector column (and metric / threshold / top-K) rows are ranked
   * by when a request carries a query embedding. Additive — a spec without this
   * is unchanged.
   */
  vectorSimilarity?: VectorSimilarityConfig;
  /**
   * Virtual/computed fields — alias → dev-declared SQL expression
   * ({@link ComputedFields}). Two source forms: a verbatim string
   * (`{ fullName: "first || ' ' || last" }`) or a function
   * (`{ postCount: ({ alias }) => \`(SELECT COUNT(*) FROM posts WHERE posts.author_id = ${alias}.id)\` }`)
   * for correlated subqueries. A declared alias becomes filterable and sortable
   * as if it were a real column; the client value stays parameterized and only
   * the dev expression is inlined. Function-form sources need {@link table}.
   */
  computed?: ComputedFields;
  /**
   * The root model's table name, surfaced to computed-field functions as the
   * outer alias (Lucid gives the main table no generated alias, so the table
   * name IS the alias). Required for function-form computed fields and to-many
   * aggregate fields whose correlated subqueries reference the outer row.
   */
  table?: string;
  /** Opt-in tenant auto-scope read from ctx. */
  tenant?: TenantScopeSpec;
  /**
   * Server-declared filters always applied (in real column terms, AND-combined
   * with the request filters). Not subject to the allow-list — they are trusted
   * server policy, never client input.
   */
  defaultFilters?: ColumnFilter[];
  /** Sort applied when the request supplies none (stable default ordering). */
  defaultSort?: SortItem[];
  /** Default page size when the request gives none. Default 25 (in the runner). */
  defaultSize?: number;
  /** Hard cap on page size. Default 100 (in the runner). */
  maxSize?: number;
  /** Throw `InvalidColumnFilterError` on a disallowed field instead of dropping it. */
  throwOnInvalid?: boolean;
}

/**
 * A resolved, reusable, frozen filter definition produced by {@link defineFilter}.
 * Build it once (module scope) and hand it to {@link applyFilterFromRequest} on
 * every request. The `isFilterable`/`isSortable` predicates are the allow-list
 * boundary — relation-path and depth aware — that the runner enforces.
 */
export interface FilterSpec {
  readonly filterable: RelationColumns;
  readonly sortable: RelationColumns;
  readonly searchable: readonly string[];
  /** Declared column value kinds — drives value coercion AND client codegen. */
  readonly fieldTypes: Readonly<Record<string, FilterFieldTypeInfo>> | undefined;
  readonly fullText: FullTextSearchConfig | undefined;
  readonly relations: Readonly<Record<string, RelationSpec>>;
  readonly maxDepth: number;
  readonly aliases: FieldAliases | undefined;
  readonly vectorSimilarity: VectorSimilarityConfig | undefined;
  /** Declared computed/virtual fields (alias → SQL source). */
  readonly computed: ComputedFields | undefined;
  /** Root table name surfaced to computed-field functions as the outer alias. */
  readonly table: string | undefined;
  readonly tenant: TenantScopeSpec | undefined;
  readonly defaultFilters: readonly ColumnFilter[];
  readonly defaultSort: readonly SortItem[];
  readonly defaultSize: number | undefined;
  readonly maxSize: number | undefined;
  readonly throwOnInvalid: boolean;
  /** Is this (possibly relation-dotted, alias-resolved) field filterable? */
  isFilterable(field: string): boolean;
  /** Is this (possibly relation-dotted, alias-resolved) field sortable? */
  isSortable(field: string): boolean;
}

/** Blocked path segments that could otherwise index inherited prototype members. */
const BLOCKED_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf']);

/** Deepest relation nesting declared under `relations` (0 when none). */
function declaredDepth(relations: Record<string, RelationSpec> | undefined): number {
  if (!relations) return 0;
  let max = 0;
  for (const rel of Object.values(relations)) {
    max = Math.max(max, 1 + declaredDepth(rel.relations));
  }
  return max;
}

/**
 * Does an allow-list admit a bare column name? `undefined` → nothing (deny by
 * default); only an explicit `'*'` admits every column.
 */
function columnAllowed(list: RelationColumns | undefined, column: string): boolean {
  if (list === undefined) return false;
  if (list === '*') return true;
  return list.includes(column);
}

/** The effective column list of one relation for `kind` (`sortable` falls back to `filterable`). */
function relationColumns(
  rel: RelationSpec,
  kind: 'filterable' | 'sortable',
): RelationColumns | undefined {
  return kind === 'filterable' ? rel.filterable : (rel.sortable ?? rel.filterable);
}

/** Emit a dev-time warning (never in production). Uses `process.emitWarning` so it is filterable. */
function devWarn(message: string, code = 'AGORA_FILTER_RELATION_COLUMNS'): void {
  const proc = (globalThis as { process?: NodeJS.Process }).process;
  if (!proc || proc.env?.NODE_ENV === 'production') return;
  proc.emitWarning(message, { code });
}

/** Spec → the `kind:path`s already warned about as going through an undeclared relation. */
const warnedUndeclared = new WeakMap<FilterSpec, Set<string>>();
let requestWarningsMuted = 0;

/**
 * Run `fn` without the per-request dev warnings — for dry runs (`filter:query:explain`, the dev
 * tools) that report the same thing in their own output.
 */
export function withoutRequestWarnings<T>(fn: () => T): T {
  requestWarningsMuted++;
  try {
    return fn();
  } finally {
    requestWarningsMuted--;
  }
}

/** Once per spec and path: a request filtered or sorted through a relation the spec never declared. */
function warnUndeclaredRelation(spec: FilterSpec, field: string, kind: 'filter' | 'sort'): void {
  if (requestWarningsMuted > 0) return;
  const reason = undeclaredRelationReason(spec, field);
  if (!reason) return;
  let seen = warnedUndeclared.get(spec);
  if (!seen) {
    seen = new Set();
    warnedUndeclared.set(spec, seen);
  }
  const key = `${kind}:${field}`;
  if (seen.has(key) || seen.size >= 200) return;
  seen.add(key);
  devWarn(
    `[@adonis-agora/filter] ${kind} on "${field}" was dropped: ${reason}.`,
    'AGORA_FILTER_UNDECLARED_RELATION',
  );
}

/** A place in the app where a spec declared relations with no `filterable` (see `agora:doctor`). */
export interface OpenRelationsEntry {
  /** Where the spec was defined: `file:line` of the `defineFilter` call, or the filter class. */
  origin: string;
  /** Dotted paths of the relations declared without `filterable`/`sortable`/`aggregates`. */
  relations: string[];
}

/**
 * Every `defineFilter` call in this process that declared a relation with no columns, keyed by
 * where it was called (so a spec built per request cannot grow it), plus how many specs were
 * defined at all. Read by the `filter.relations` doctor check; nothing else depends on it.
 */
const OPEN_RELATIONS = new Map<string, OpenRelationsEntry>();
const OPEN_RELATIONS_CAP = 500;
let specsDefined = 0;
let pendingOrigin: string | undefined;

/** Snapshot of the relations-without-columns registry fed by {@link defineFilter}. */
export function openRelationsRegistry(): { specs: number; entries: OpenRelationsEntry[] } {
  return { specs: specsDefined, entries: [...OPEN_RELATIONS.values()] };
}

/** Run `fn` with `origin` as the label of any spec it defines (filter classes name themselves). */
export function withSpecOrigin<T>(origin: string, fn: () => T): T {
  const previous = pendingOrigin;
  pendingOrigin = origin;
  try {
    return fn();
  } finally {
    pendingOrigin = previous;
  }
}

/** This module's directory, as a path: stack frames under it are the lib, not the app. */
const LIB_DIR = (() => {
  try {
    return decodeURIComponent(new URL('.', import.meta.url).pathname);
  } catch {
    return undefined;
  }
})();

/** `file:line` of the first stack frame outside this lib (the app's `defineFilter` call). */
function callerOrigin(): string {
  for (const line of (new Error().stack ?? '').split('\n').slice(1)) {
    const match = /((?:file:\/\/)?(?:\/[A-Za-z]:|[A-Za-z]:)?[/\\][^():\s]+):(\d+):\d+\)?\s*$/.exec(
      line,
    );
    if (!match) continue;
    const file = match[1]!.startsWith('file://')
      ? decodeURIComponent(match[1]!.slice('file://'.length))
      : match[1]!;
    if (LIB_DIR && file.startsWith(LIB_DIR)) continue;
    return `${file}:${match[2]}`;
  }
  return 'unknown location';
}

function registerOpenRelations(relations: string[]): void {
  const origin = pendingOrigin ?? callerOrigin();
  const existing = OPEN_RELATIONS.get(origin);
  if (existing) {
    existing.relations = [...new Set([...existing.relations, ...relations])];
  } else if (OPEN_RELATIONS.size < OPEN_RELATIONS_CAP) {
    OPEN_RELATIONS.set(origin, { origin, relations });
  }
}

/**
 * Resolve the relation whitelist with its defaults made explicit: `filterable`
 * defaults to `[]` (deny), `sortable` to `filterable`. A relation declared with
 * neither (and no `aggregates`) used to expose every related column — it now
 * exposes none, so warn the developer at wiring time (and record it for
 * `agora:doctor`) instead of letting the change surface only as request-time 400s.
 */
function resolveRelations(
  relations: Record<string, RelationSpec>,
  prefix: string[] = [],
  open: string[] = [],
): Record<string, RelationSpec> {
  const out: Record<string, RelationSpec> = {};
  for (const [name, rel] of Object.entries(relations)) {
    const path = [...prefix, name];
    if (rel.filterable === undefined && rel.sortable === undefined && !rel.aggregates) {
      open.push(path.join('.'));
      devWarn(
        `defineFilter: relation "${path.join('.')}" declares no \`filterable\` columns, so none of ` +
          'its columns can be filtered or sorted (relation columns are deny-by-default). List the ' +
          `ones clients may use, e.g. \`${optionPath(path, 'filterable')}: ['name']\`, or set ` +
          '`filterable: []` to keep it closed and silence this warning.',
      );
    }
    const filterable = rel.filterable ?? [];
    out[name] = Object.freeze({
      ...rel,
      filterable,
      sortable: rel.sortable ?? filterable,
      ...(rel.relations && { relations: resolveRelations(rel.relations, path, open) }),
    });
  }
  return Object.freeze(out);
}

/** `['posts', 'comments']` → `relations.posts.relations.comments.filterable`. */
function optionPath(relationPath: string[], kind: 'filterable' | 'sortable'): string {
  return `${relationPath.map((r) => `relations.${r}`).join('.')}.${kind}`;
}

/**
 * When `field` is a column on a **declared** relation that the relation's
 * allow-list does not admit, return an actionable message naming the exact spec
 * option to change; otherwise `undefined` (allowed, or not a relation-column
 * miss — an undeclared relation or a path past `maxDepth` keeps the ordinary
 * drop/`throwOnInvalid` behaviour).
 *
 * Relation columns were allowed by default before 1.0; failing loudly here keeps
 * that change from silently turning a working filter into an ignored one.
 */
export function relationColumnDenial(
  spec: Pick<FilterSpec, 'relations' | 'maxDepth'>,
  field: string,
  kind: 'filterable' | 'sortable',
): string | undefined {
  const segments = field.split('.');
  if (segments.length < 2 || segments.length - 1 > spec.maxDepth) return undefined;
  const leaf = segments[segments.length - 1]!;
  if (leaf.length === 0 || BLOCKED_SEGMENTS.has(leaf)) return undefined;

  let node: Readonly<Record<string, RelationSpec>> | undefined = spec.relations;
  let rel: RelationSpec | undefined;
  for (const seg of segments.slice(0, -1)) {
    if (seg.length === 0 || BLOCKED_SEGMENTS.has(seg)) return undefined;
    if (!node || !Object.hasOwn(node, seg)) return undefined;
    rel = node[seg]!;
    node = rel.relations;
  }
  if (!rel || columnAllowed(relationColumns(rel, kind), leaf)) return undefined;

  const relationPath = segments.slice(0, -1);
  return (
    `Field "${field}" is not ${kind}: "${leaf}" is not in the allow-list of relation ` +
    `"${relationPath.join('.')}". To allow it, add '${leaf}' to \`${optionPath(relationPath, kind)}\` ` +
    'in the filter spec.'
  );
}

/**
 * Why a dotted `field` is dropped when it goes through a relation the spec does not declare
 * (`medication.nome` on a spec without `relations.medication`), naming the option to add; otherwise
 * `undefined` (a root column, or a path whose relations are all declared).
 */
export function undeclaredRelationReason(
  spec: Pick<FilterSpec, 'relations' | 'maxDepth'>,
  field: string,
): string | undefined {
  const segments = field.split('.');
  // No `maxDepth` guard: a spec with no relations has `maxDepth` 0, and that is precisely the spec
  // where `medication.nome` most needs explaining. A fully declared path past `maxDepth` stays silent.
  if (segments.length < 2) return undefined;
  let node: Readonly<Record<string, RelationSpec>> | undefined = spec.relations;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    if (seg.length === 0 || BLOCKED_SEGMENTS.has(seg)) return undefined;
    if (!node || !Object.hasOwn(node, seg)) {
      const path = segments.slice(0, i + 1);
      const leaf = segments.slice(i + 1).join('.');
      return (
        `relation \`${path.join('.')}\` is not declared in this spec. To allow it, declare ` +
        `\`${path.map((r) => `relations.${r}`).join('.')}\` with \`filterable: ['${leaf}']\``
      );
    }
    node = node[seg]!.relations;
  }
  return undefined;
}

/**
 * Resolve a (possibly dotted) field path against the base allow-lists and the
 * relation whitelist, enforcing `maxDepth`. Pure — the client-supplied `field`
 * is only ever read, and each segment is guarded against prototype-pollution
 * lookups before it indexes the relations map.
 */
function pathAllowed(
  field: string,
  kind: 'filterable' | 'sortable',
  baseFilterable: RelationColumns,
  baseSortable: RelationColumns,
  relations: Record<string, RelationSpec>,
  maxDepth: number,
): boolean {
  // Fast path for a base column (no relation hop): avoid `split('.')` on the
  // common case where the field has no dot.
  if (field.indexOf('.') === -1) {
    if (field.length === 0 || BLOCKED_SEGMENTS.has(field)) return false;
    return columnAllowed(kind === 'filterable' ? baseFilterable : baseSortable, field);
  }
  const segments = field.split('.');

  // Base column (no relation hop).
  if (segments.length === 1) {
    const seg = segments[0]!;
    if (seg.length === 0 || BLOCKED_SEGMENTS.has(seg)) return false;
    return columnAllowed(kind === 'filterable' ? baseFilterable : baseSortable, seg);
  }

  // Relation path — bounded by maxDepth (hops = segments - 1).
  if (segments.length - 1 > maxDepth) return false;

  let node: Record<string, RelationSpec> | undefined = relations;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    if (seg.length === 0 || BLOCKED_SEGMENTS.has(seg)) return false;
    if (!node || !Object.hasOwn(node, seg)) return false;
    const rel: RelationSpec = node[seg]!;

    // Last hop: the final segment is the leaf column on this relation.
    if (i === segments.length - 2) {
      const leaf = segments[segments.length - 1]!;
      if (leaf.length === 0 || BLOCKED_SEGMENTS.has(leaf)) return false;
      return columnAllowed(relationColumns(rel, kind), leaf);
    }
    node = rel.relations;
  }
  return false;
}

/**
 * Build a reusable {@link FilterSpec} from a declarative {@link DefineFilterOptions}.
 *
 * This is the AdonisJS-idiomatic replacement for the NestJS decorator stack:
 * instead of `@Filterable`/`@Relations`/`@TenantScoped` metadata read by an
 * interceptor, the definition is an explicit, framework-free config object built
 * once and passed explicitly to {@link applyFilterFromRequest}. It captures the
 * same feature set the decorators encoded — filterable/sortable allow-listing,
 * a relation whitelist with a depth cap, field aliases, tenant scoping, and
 * default filters/sort.
 */
export function defineFilter(options: DefineFilterOptions): FilterSpec {
  if (!options || options.filterable === undefined) {
    throw new FilterDefinitionError('defineFilter requires a `filterable` allow-list.');
  }
  if (
    options.maxDepth !== undefined &&
    (!Number.isInteger(options.maxDepth) || options.maxDepth < 0)
  ) {
    throw new FilterDefinitionError('`maxDepth` must be a non-negative integer.');
  }

  const openRelations: string[] = [];
  const relations = resolveRelations(options.relations ?? {}, [], openRelations);
  specsDefined++;
  if (openRelations.length > 0) registerOpenRelations(openRelations);
  // The colocated map form desugars here, at the boundary: the keys become the allow-list and the
  // values become `fieldTypes`. Everything downstream (the predicates, the runner, the codegen)
  // keeps seeing the array form it always saw, so this is purely an authoring convenience.
  const filterable = normalizeFilterable(options.filterable);
  const sortable = options.sortable ?? filterable;
  const declaredTypes = fieldTypesFromFilterable(options.filterable);
  // An explicit `fieldTypes` entry wins per field: the map form can only express a bare kind, so
  // this is how a caller adds codegen-only richness (enumValues/typeRef) on top of it.
  const fieldTypes =
    declaredTypes || options.fieldTypes ? { ...declaredTypes, ...options.fieldTypes } : undefined;
  const maxDepth = options.maxDepth ?? declaredDepth(relations);

  // Root table (the correlated-subquery outer alias): explicit `table` wins,
  // else the model's own table name.
  const table = options.table ?? options.model?.table;

  // Discover to-many aggregate computed sources from the model's relation
  // metadata, then let dev-declared `computed` win on any key collision. The
  // discovery is capability-gated (no model → empty map) and per-relation
  // fault-tolerant, so this never throws at wiring time.
  const aggregateSources = discoverAggregateSources(options.model, relations);
  const computed =
    Object.keys(aggregateSources).length > 0 || options.computed
      ? { ...aggregateSources, ...options.computed }
      : undefined;

  const spec: FilterSpec = {
    filterable,
    sortable,
    searchable: options.searchable ?? [],
    fieldTypes,
    fullText: options.fullText,
    relations,
    maxDepth,
    aliases: options.aliases,
    vectorSimilarity: options.vectorSimilarity,
    computed,
    table,
    tenant: options.tenant,
    defaultFilters: options.defaultFilters ?? [],
    defaultSort: options.defaultSort ?? [],
    defaultSize: options.defaultSize,
    maxSize: options.maxSize,
    throwOnInvalid: options.throwOnInvalid ?? false,
    isFilterable(field: string): boolean {
      return pathAllowed(field, 'filterable', filterable, sortable, relations, maxDepth);
    },
    isSortable(field: string): boolean {
      return pathAllowed(field, 'sortable', filterable, sortable, relations, maxDepth);
    },
  };

  return Object.freeze(spec);
}

/**
 * Project a {@link FilterSpec} onto the per-call {@link FilterConfig} the runner's
 * {@link applyFilter}/{@link applyCursor} consume. The allow-lists become
 * predicates (so relation-path + depth rules survive), and `defaultSort` fields
 * are unioned into the sortable predicate so a server-declared default ordering
 * is never dropped by the client-facing sort allow-list.
 */
export function specToFilterConfig(spec: FilterSpec): FilterConfig {
  const defaultSortFields = new Set(spec.defaultSort.map((s) => s.field));
  // A column on a declared relation that its allow-list does not admit is always a
  // loud `InvalidColumnFilterError` (→ 400) naming the spec option to change — even
  // without `throwOnInvalid` — so the deny-by-default relation columns never turn a
  // working filter into a silently ignored one.
  // A path through a relation the spec never declared keeps the ordinary behaviour (dropped like
  // an unknown root column, or refused under `throwOnInvalid`), plus a one-time dev warning saying
  // which relation to declare.
  const allowed: AllowList = (field) => {
    if (spec.isFilterable(field)) return true;
    const denial = relationColumnDenial(spec, field, 'filterable');
    if (denial) throw new InvalidColumnFilterError(denial);
    warnUndeclaredRelation(spec, field, 'filter');
    return false;
  };
  const sortable: AllowList = (field) => {
    if (spec.isSortable(field) || defaultSortFields.has(field)) return true;
    const denial = relationColumnDenial(spec, field, 'sortable');
    if (denial) throw new InvalidColumnFilterError(denial);
    warnUndeclaredRelation(spec, field, 'sort');
    return false;
  };

  return {
    allowed,
    sortable,
    ...(spec.searchable.length > 0 && { searchable: [...spec.searchable] }),
    ...(spec.fieldTypes && { fieldTypes: spec.fieldTypes }),
    ...(spec.fullText && { fullText: spec.fullText }),
    ...(spec.aliases && { aliases: spec.aliases }),
    ...(spec.vectorSimilarity && { vectorSimilarity: spec.vectorSimilarity }),
    ...(spec.computed && { computed: spec.computed }),
    ...(spec.table !== undefined && { table: spec.table }),
    ...(spec.defaultSize !== undefined && { defaultSize: spec.defaultSize }),
    ...(spec.maxSize !== undefined && { maxSize: spec.maxSize }),
    throwOnInvalid: spec.throwOnInvalid,
  };
}

/**
 * Internal per-spec cache of {@link specToFilterConfig}: a {@link FilterSpec} is
 * frozen at definition time and the runner never mutates its config, so the
 * derived allow-list closures/Set can be reused across requests. The public
 * `specToFilterConfig` stays fresh per call for callers that want their own
 * copy; internal request helpers use this cache.
 */
const configCache = new WeakMap<FilterSpec, FilterConfig>();

export function cachedFilterConfig(spec: FilterSpec): FilterConfig {
  let cached = configCache.get(spec);
  if (cached === undefined) {
    cached = specToFilterConfig(spec);
    configCache.set(spec, cached);
  }
  return cached;
}
