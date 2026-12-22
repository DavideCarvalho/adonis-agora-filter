# Filter benchmark — 1.x (before / after)

## Setup

- Node v24.22.2, Linux x86_64 (shared 8-core host, high background load).
- Baseline: `origin/master` (`b861a40`) built in a detached worktree at `/tmp/opencode/perf-baseline-adonis-filter`.
- Branch: `perf/1x-2026-12` built in this worktree.
- Workload: `bench/bench-filter.mjs` runs the real hot paths against each built `dist`: request parsing, `specToFilterConfig`, `applyFilterFromRequest` + in-memory pagination (200 / 10k rows), in-memory filter/sort/search (10k rows), runner `applyFilter`, `paginate` over a recording Lucid-like query, and (when `FILTER_TEST_PG_PORT` points at a throwaway Postgres) real Lucid query + paginate partial/full pages.
- Measurement: each scenario runs after a 20% warmup; `--compare` spawns baseline and branch child processes in alternating order for 5 rounds. Tables report the median of the 5 rounds with `[min–max]`.
- `process.cpuUsage()` is recorded alongside wall clock because the host is shared and heavily preempted (visible in the wide `[min–max]` ranges). CPU ns/op is the stable signal; wall-clock ops/s is kept as required.
- Deterministic counts: `paginate` partial page clones its query **0 times** (was 1; count query is no longer built on a short page), full page still clones once; SQL statements are unchanged (`["page"]` partial, `["page","count"]` full, same against Postgres).

## Reproduce

```sh
# throwaway Postgres for the optional Lucid integration scenarios
docker run --rm -d --name perf-filter-pg -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=filterbench -p 127.0.0.1:32937:5432 postgres:17-alpine

# baseline worktree (from the main checkout)
git worktree add --detach /tmp/opencode/perf-baseline-adonis-filter origin/master
(cd /tmp/opencode/perf-baseline-adonis-filter && pnpm install --frozen-lockfile && pnpm build)

# interleaved 5-round comparison (pin a core and take the shared benchmark lock)
flock /tmp/perfaudit-bench.lock -c 'taskset -c 2 env FILTER_TEST_PG_PORT=32937 \
  node --expose-gc bench/bench-filter.mjs \
  --compare /tmp/opencode/perf-baseline-adonis-filter "$PWD" --rounds 5'
```

## Results (5 interleaved rounds, median [min–max])

| Scenario | Baseline ops/s | Branch ops/s | Wall delta | Baseline ns/op | Branch ns/op | Baseline cpu-ns/op | Branch cpu-ns/op | CPU delta |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| parse.request | 817,804 [345,813–1,678,758] | 927,150 [622,053–1,960,613] | +13.4% | 1222.8 [595.7–2891.7] | 1078.6 [510.0–1607.6] | 645.2 [559.2–678.9] | 532.2 [457.3–562.2] | -17.5% |
| specToFilterConfig | 6,912,529 [1,095,313–9,183,869] | 6,765,348 [3,294,589–7,495,554] | -2.1% | 144.7 [108.9–913.0] | 147.8 [133.4–303.5] | 115.1 [106.9–145.6] | 116.5 [109.6–127.4] | +1.1% |
| applyFromRequest(200 rows) | 13,220 [2,448–20,207] | 24,654 [2,746–29,916] | +86.5% | 75642.3 [49487.4–408542.6] | 40561.7 [33427.1–364197.8] | 52542.6 [46168.4–58503.6] | 37191.0 [32469.4–43442.6] | -29.2% |
| applyFromRequest(10k rows) | 396 [101–596] | 809 [84–984] | +104.4% | 2525397.8 [1677681.7–9886284.3] | 1235591.7 [1015765.4–11877987.9] | 1811666.7 [1633433.3–2146850.0] | 1025100.0 [968433.3–1343200.0] | -43.4% |
| in_memory.filter(10k) | 503 [105–621] | 746 [102–868] | +48.4% | 1988552.5 [1611458.4–9529224.4] | 1339664.3 [1152664.8–9770892.7] | 1702575.0 [1563187.5–2406850.0] | 1134325.0 [1001762.5–1238812.5] | -33.4% |
| in_memory.sortPage(10k) | 128 [45–278] | 242 [126–283] | +89.6% | 7828978.8 [3592986.1–22168001.0] | 4129074.1 [3537468.5–7964675.1] | 3964800.0 [3480412.5–4601112.5] | 3106650.0 [2989537.5–3435775.0] | -21.6% |
| in_memory.search(10k) | 961 [412–1,035] | 1,028 [63–1,174] | +7.0% | 1040823.6 [966350.7–2426025.9] | 972448.9 [851445.7–15793869.9] | 954933.3 [882583.3–1167366.7] | 757750.0 [726600.0–840466.7] | -20.6% |
| runner.applyFilter(200 rows) | 133,494 [95,612–170,375] | 139,128 [56,330–147,373] | +4.2% | 7491.0 [5869.4–10458.9] | 7187.6 [6785.5–17752.5] | 7191.1 [5296.8–9236.8] | 5968.9 [5947.9–7220.2] | -17.0% |
| paginate.partialPage | 46,394 [19,762–79,217] | 251,157 [210,885–377,286] | +441.4% | 21554.3 [12623.5–50601.2] | 3981.6 [2650.5–4741.9] | 13579.6 [12010.6–15400.4] | 2962.7 [2418.6–3031.2] | -78.2% |
| paginate.fullPage | 71,604 [54,549–99,049] | 168,268 [28,800–194,410] | +135.0% | 13965.8 [10096.1–18332.3] | 5942.9 [5143.8–34722.5] | 10371.6 [9415.3–11013.5] | 4947.3 [4492.9–5882.8] | -52.3% |
| pg.query+paginate(partial) | 332 [204–676] | 612 [61–737] | +84.2% | 3009476.6 [1478340.4–4890764.0] | 1633836.4 [1356833.1–16434788.5] | 1126320.0 [907310.0–1414330.0] | 901590.0 [755470.0–1428380.0] | -20.0% |
| pg.query+paginate(full) | 351 [286–520] | 402 [111–442] | +14.6% | 2848974.4 [1921914.1–3495789.8] | 2485401.0 [2262134.0–8970780.8] | 1269090.0 [1143590.0–1354970.0] | 1158880.0 [1131400.0–1559260.0] | -8.7% |

Deterministic counts (baseline → branch):

```json
baseline: {"paginatePartial":{"statements":["page"],"clones":1},"paginateFull":{"statements":["page","count"],"clones":1},"pgPartialPageStatements":1,"pgFullPageStatements":2}
branch:   {"paginatePartial":{"statements":["page"],"clones":0},"paginateFull":{"statements":["page","count"],"clones":1},"pgPartialPageStatements":1,"pgFullPageStatements":2}
```

## What changed

- **High — `paginate.partialPage` (-78% CPU ns/op):** build the count query only in the `else` branch where a short page actually needs a total; cache the two lazy Lucid dynamic-import promises (cleared on rejection so retry semantics are unchanged). Full-page calls also avoid the dynamic-import resolution cost (-52% CPU ns/op).
- **High — `applyFromRequest` / in-memory 10k rows (-29% to -43% CPU ns/op):** compile lazy row readers once per path (no per-row unqualify/`indexOf`/field lookup), pre-normalize filter comparands once per leaf, replace `matches`/array-element `filter`+`map`+`some`/`every` allocations with plain loops, and pre-normalize sort keys once per row/field while preserving lazy reads and the null-last vs uncastable-equal sort contract.
- **High — `in_memory.filter` / `in_memory.sortPage` (-33% / -22% CPU ns/op):** same compiled readers/pre-normalized comparands + flat-loop `evaluate`; sort uses pre-normalized values and sentinels (`NIL_SORT`, `UNCASTABLE`) with the exact previous comparator semantics.
- **Medium — `in_memory.search` (-21% CPU ns/op):** compiled reader + loop-based `matches`; LIKE test avoids `stringify` for string values.
- **Medium — `runner.applyFilter` (-17% CPU ns/op):** skip the computed-field split when no `computed` config exists, prune/collect in loops, and drop redundant `String(operator)` conversions.
- **Medium — `parse.request` (-18% CPU ns/op):** skip parsing absent optional params and avoid intermediate arrays in sort/distinct/filter parsing.
- **Low — internal spec config cache:** request helpers reuse a WeakMap-cached config per frozen `FilterSpec` instead of rebuilding allow-list closures/Sets per request; public `specToFilterConfig` still returns a fresh config per call. `pathAllowed` takes a no-dot fast path; field-name regex hoisted in validation.
- **Low / unchanged:** `specToFilterConfig` stays within noise (+1%) by design since it remains a fresh build. Lucid SQL generation, cursor/list API, client package and in-memory group-by aggregation were not materially hot in this workload and are unchanged.

## Safety

No public export, signature, config shape, default, wire format, ordering or error message changed. The internal `cachedFilterConfig` is not exported from the package barrel; `specToFilterConfig` keeps returning fresh objects/closures. `paginate` keeps identical SQL statements, paginator class/meta and hook behavior. In-memory evaluation preserves NULL/unknown three-valued logic, uncastable sort equality, lazy sort reads (each row's sort value read at most once and only for tied earlier keys), error timing for undeclared relation paths, and own-property-only reads for undeclared fields.
