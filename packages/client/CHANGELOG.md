# @adonis-agora/filter-client

## 1.0.1

### Patch Changes

- [#228](https://github.com/DavideCarvalho/adonis-agora-filter/pull/228) [`6ef03c9`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/6ef03c915a28aa6afac036a78159ea1f46971ca3) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - chore(deps): refresh dependency versions within patch/minor ranges.

## 1.0.0

### Major Changes

- [#139](https://github.com/DavideCarvalho/adonis-agora-filter/pull/139) [`0cdff5b`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/0cdff5b7c587a729c9b64602ff20d19279673c28) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - First stable release.
  
  **Breaking (`@adonis-agora/filter-client`): pages are 1-based.** `.page(n)` now numbers pages from `1`, the same as the server and Lucid's `paginate`. Before, `.page()` took a 0-based index, so `.page(0)` and `.page(1)` both returned the first page and every later page was off by one.
  
  - Replace `.page(0, 25)` with `.page(1, 25)`, and `.page(i)` with `.page(i + 1)`.
  - `.page()` throws a `RangeError` when `page` or `size` is below 1 or not an integer.
  - `applyTanstackTableState` / `tanstackTableToFilterQuery` send TanStack's 0-based `pageIndex` as `pageIndex + 1`. If you added the `+ 1` yourself before calling them, remove it.
  - New `tanstackPaginationFromMeta(meta)` (from `@adonis-agora/filter-client/tanstack`) maps a paginated response's `meta` back to TanStack state (`pageIndex = currentPage - 1`, plus `pageCount` and `rowCount`).
  
  `@adonis-agora/filter` (the server) is unchanged: it was already 1-based.
  
  - Supported runtime: Node.js 24 and later (`engines.node: ">=24"`), the same requirement 0.x declared.
  - `node ace add @adonis-agora/filter` runs the configure hook from the package's main entry. The `@adonis-agora/filter/configure` subpath still works too.

### Minor Changes

- [#152](https://github.com/DavideCarvalho/adonis-agora-filter/pull/152) [`8b3a205`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/8b3a205ff43b36917032c65d06face9cfb7d874a) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Cursor pagination on the builder: `.after(cursor)`, `.before(cursor)`, `.first(n)`, `.last(n)` (plain and typed builders), serialized by `toQueryString()` and `build()`. Offset (`.page()`) and cursor paging are mutually exclusive: whichever was set last wins. New response types `OffsetPage<T>`, `OffsetPageMeta`, `CursorPageResponse<T>`, `CursorPageMeta`, plus `CursorPagination`.

## 1.0.0-rc.1

### Minor Changes

- [#152](https://github.com/DavideCarvalho/adonis-agora-filter/pull/152) [`8b3a205`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/8b3a205ff43b36917032c65d06face9cfb7d874a) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Cursor pagination on the builder: `.after(cursor)`, `.before(cursor)`, `.first(n)`, `.last(n)` (plain and typed builders), serialized by `toQueryString()` and `build()`. Offset (`.page()`) and cursor paging are mutually exclusive: whichever was set last wins. New response types `OffsetPage<T>`, `OffsetPageMeta`, `CursorPageResponse<T>`, `CursorPageMeta`, plus `CursorPagination`.

## 1.0.0-rc.0

### Major Changes

- [#139](https://github.com/DavideCarvalho/adonis-agora-filter/pull/139) [`0cdff5b`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/0cdff5b7c587a729c9b64602ff20d19279673c28) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - First stable release.
  
  **Breaking (`@adonis-agora/filter-client`): pages are 1-based.** `.page(n)` now numbers pages from `1`, the same as the server and Lucid's `paginate`. Before, `.page()` took a 0-based index, so `.page(0)` and `.page(1)` both returned the first page and every later page was off by one.
  
  - Replace `.page(0, 25)` with `.page(1, 25)`, and `.page(i)` with `.page(i + 1)`.
  - `.page()` throws a `RangeError` when `page` or `size` is below 1 or not an integer.
  - `applyTanstackTableState` / `tanstackTableToFilterQuery` send TanStack's 0-based `pageIndex` as `pageIndex + 1`. If you added the `+ 1` yourself before calling them, remove it.
  - New `tanstackPaginationFromMeta(meta)` (from `@adonis-agora/filter-client/tanstack`) maps a paginated response's `meta` back to TanStack state (`pageIndex = currentPage - 1`, plus `pageCount` and `rowCount`).
  
  `@adonis-agora/filter` (the server) is unchanged: it was already 1-based.
  
  - Supported runtime: Node.js 24 and later (`engines.node: ">=24"`), the same requirement 0.x declared.
  - `node ace add @adonis-agora/filter` runs the configure hook from the package's main entry. The `@adonis-agora/filter/configure` subpath still works too.

## 0.4.0

### Minor Changes

- [#105](https://github.com/DavideCarvalho/adonis-agora-filter/pull/105) [`72ff139`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/72ff139e16c9ac05f326d490a997579ac5fb3273) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Drop Node.js 20 and 22: `engines.node` is now `>=24`. Node 20 reached end-of-life on 2026-04-30, and AdonisJS 7, which these packages require as a peer, needs Node 24 or later (`@adonisjs/core` declares `engines.node >=24.0.0`). The supported lines are the ones Node still maintains that AdonisJS 7 accepts: 24 and 26, both tested in CI.

## 0.3.1

### Patch Changes

- [`a39ba3d`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/a39ba3d013d10ad972b1ec9da36be448207947ef) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Correct the `FieldTypeKind` docblock: it referenced an `EntityFieldInfo` type and a `FilterFieldTypeHint` hint on a `@FilterFor` decorator, none of which exist in this repo. The union in fact mirrors core's `FilterFieldKind` member-for-member.

## 0.3.0

### Minor Changes

- [#35](https://github.com/DavideCarvalho/adonis-agora-filter/pull/35) [`b6424ec`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/b6424ec696dbf8b50928e03a619d0227f5436345) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - `FilterQueryBuilder.groupByCount(field, { limit, offset, search })` — the pickers' query alongside the scope: emits the `groupByCount[field]` envelope (and `build()` carries it for POST bodies).

## 0.2.2

### Patch Changes

- [#26](https://github.com/DavideCarvalho/adonis-agora-filter/pull/26) [`9b07c15`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/9b07c159716c5032812bbf5c2360ff82df7be4c5) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Ship TanStack Intent AI-agent skills: five core skills under `packages/core/skills/` (filter-basics, filter-safety, filter-definitions, filter-querying, filter-codegen) and one under `packages/client/skills/` (filter-query-builder), plus repo-level `_artifacts/` (domain map, skill spec, skill tree) and a `check-skills` GitHub workflow validating them on PRs. Skills are included in each package's `files` so they land in `node_modules` on install.

## 0.2.1

### Patch Changes

- [#23](https://github.com/DavideCarvalho/adonis-agora-filter/pull/23) [`2bd4e7b`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/2bd4e7baa50d3d0b4a25c834fc9edf612f7d854a) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Refer to the package by its published name, `@adonis-agora/filter-client`.

  The package was renamed from `@agora/filter-client` to `@adonis-agora/filter-client`,
  but its own `description`, README and source comments still named the old scope —
  so the README's install line and first import example, the first thing a reader
  copies, could not resolve.

- [#23](https://github.com/DavideCarvalho/adonis-agora-filter/pull/23) [`2bd4e7b`](https://github.com/DavideCarvalho/adonis-agora-filter/commit/2bd4e7baa50d3d0b4a25c834fc9edf612f7d854a) Thanks [@DavideCarvalho](https://github.com/DavideCarvalho)! - Declare a supported Node range in `engines` again, instead of one exact version.

  Both packages shipped `"engines": { "node": "v26.7.0" }` — an exact version, and
  plainly the output of `node -v`, leading `v` and all. Every consumer on any other
  Node got an unsatisfied-engine warning on install, and anyone running with
  `engine-strict` (or a package manager that treats it as fatal) could not install
  at all. The pinned version was also higher than anything the project itself uses:
  CI runs Node 22 and `.nvmrc` names Node 20.

  `engines` states the floor the package actually supports, which is `>=20.6.0` —
  the same range it declared before, and the one the rest of the Agora packages
  use. Nothing about the code changed; this only stops a false incompatibility
  signal.

## 0.2.0

### Minor Changes

- Add `whereDynamic`/`sortDynamic` runtime escape hatches on the typed query builder for fields not known at codegen time.
