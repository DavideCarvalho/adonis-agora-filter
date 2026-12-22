# Filter benchmark — 2.x (1.x → next major)

## Setup

- Node v24.22.2, Linux x86_64 (shared 8-core host, high background load).
- Baseline: `perf/1x-2026-12` (`6a3ce68`) built in `/home/dudousxd/personal/oss/adonis/adonis-filter-worktrees/perf-1x-2026-12`.
- Branch: `perf/next-major` built in this worktree (branched from `perf/1x-2026-12`).
- Workload: same `bench/bench-filter.mjs` as 1.x (request parsing, `specToFilterConfig`, `applyFilterFromRequest` + in-memory pagination 200/10k rows, in-memory filter/sort/search 10k rows, runner `applyFilter`, `paginate`, optional real Postgres query + paginate).
- Measurement: `--compare` alternates baseline/branch child processes for 5 rounds; median with `[min–max]`. Shared host, so CPU ns/op is the stable signal; wall clock kept as required.
- Deterministic counts are unchanged between 1.x and 2.x (paginate partial clones 0, full clones 1; SQL statements identical).

## Reproduce

```sh
# same throwaway Postgres as 1.x
docker run --rm -d --name perf-filter-pg -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=filterbench -p 127.0.0.1:32937:5432 postgres:17-alpine

flock /tmp/perfaudit-bench.lock -c 'taskset -c 2 env FILTER_TEST_PG_PORT=32937 \
  node --expose-gc bench/bench-filter.mjs \
  --compare /home/dudousxd/personal/oss/adonis/adonis-filter-worktrees/perf-1x-2026-12 "$PWD" --rounds 5'
```

## Results (5 interleaved rounds, median [min–max])

# filter benchmark — interleaved 5 rounds, median [min–max]
| Scenario | Baseline ops/s | Branch ops/s | Wall delta | Baseline ns/op | Branch ns/op | Baseline cpu-ns/op | Branch cpu-ns/op | CPU delta |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| parse.request | 1,846,659 [1,207,506–2,057,411] | 1,896,213 [1,856,544–1,977,864] | +2.7% | 541.5 [486.0–828.2] | 527.4 [505.6–538.6] | 486.2 [448.6–490.5] | 482.6 [480.0–521.6] | -0.7% |
| specToFilterConfig | 8,050,725 [5,914,917–9,263,712] | 53,127,426 [44,493,922–57,670,936] | +559.9% | 124.2 [107.9–169.1] | 18.8 [17.3–22.5] | 114.6 [105.9–124.5] | 18.0 [16.9–22.6] | -84.3% |
| applyFromRequest(200 rows) | 26,498 [19,497–27,374] | 26,955 [23,902–32,620] | +1.7% | 37738.5 [36530.8–51289.4] | 37098.2 [30655.9–41837.9] | 34997.8 [34451.6–49080.0] | 34209.6 [30209.8–37037.6] | -2.3% |
| applyFromRequest(10k rows) | 897 [545–940] | 1,025 [483–1,135] | +14.2% | 1114292.3 [1063981.1–1836302.5] | 975398.0 [881023.1–2072439.4] | 1084066.7 [1012033.3–1329216.7] | 965350.0 [858566.7–1048300.0] | -11.0% |
| in_memory.filter(10k) | 841 [467–963] | 965 [831–1,075] | +14.7% | 1188800.1 [1038139.0–2139711.0] | 1036362.1 [930618.6–1203869.5] | 1101712.5 [1039350.0–1137650.0] | 1012937.5 [889875.0–1190125.0] | -8.1% |
| in_memory.sortPage(10k) | 290 [221–294] | 320 [269–405] | +10.2% | 3444857.0 [3396235.1–4523723.0] | 3126363.9 [2468396.3–3718404.7] | 3254075.0 [2973487.5–3523387.5] | 2469875.0 [2301362.5–2732112.5] | -24.1% |
| in_memory.search(10k) | 1,205 [982–1,371] | 1,363 [1,149–1,449] | +13.1% | 829705.1 [729359.7–1018394.1] | 733814.9 [690066.0–869977.8] | 766883.3 [666733.3–798233.3] | 710333.3 [689416.7–765066.7] | -7.4% |
| runner.applyFilter(200 rows) | 138,147 [115,811–155,787] | 126,455 [95,589–146,247] | -8.5% | 7238.7 [6419.0–8634.8] | 7908.0 [6837.7–10461.4] | 6752.5 [5856.5–7669.7] | 7588.1 [6668.3–8548.8] | +12.4% |
| paginate.partialPage | 341,536 [322,375–353,221] | 319,453 [293,169–343,585] | -6.5% | 2927.9 [2831.1–3102.0] | 3130.3 [2910.5–3411.0] | 2824.3 [2774.2–2987.1] | 2821.7 [2736.2–3324.1] | -0.1% |
| paginate.fullPage | 198,420 [183,340–221,631] | 201,320 [191,500–212,739] | +1.5% | 5039.8 [4512.0–5454.3] | 4967.2 [4700.6–5221.9] | 4824.8 [4442.1–5091.9] | 4580.3 [4430.1–4883.9] | -5.1% |
| pg.query+paginate(partial) | 499 [453–635] | 663 [555–794] | +32.7% | 2002166.7 [1574909.4–2206982.3] | 1509287.5 [1259338.9–1801014.3] | 856300.0 [853950.0–1049970.0] | 877710.0 [764810.0–926820.0] | +2.5% |
| pg.query+paginate(full) | 405 [336–521] | 444 [272–602] | +9.8% | 2469534.2 [1921120.2–2980022.6] | 2249963.5 [1661925.4–3671422.9] | 1231630.0 [1186060.0–1544590.0] | 1233730.0 [946880.0–1539800.0] | +0.2% |

Deterministic counts (baseline → branch):
```json
baseline: {"paginatePartial":{"statements":["page"],"clones":0},"paginateFull":{"statements":["page","count"],"clones":1},"pgPartialPageStatements":1,"pgFullPageStatements":2}
branch:   {"paginatePartial":{"statements":["page"],"clones":0},"paginateFull":{"statements":["page","count"],"clones":1},"pgPartialPageStatements":1,"pgFullPageStatements":2}
```

## Breaking changes (major)

- **`specToFilterConfig` is memoized and frozen per spec (-84% CPU ns/op):** repeated calls for the same frozen `FilterSpec` return the same frozen `FilterConfig` (including a frozen `searchable` array) instead of a fresh mutable object. Callers that mutated the returned config or relied on fresh allow-list closures must spread it into a new object (`{ ...specToFilterConfig(spec) }`). The return type is now `Readonly<FilterConfig>`. Internal request helpers use the same memoized config.
- **In-memory sorting reads sort fields eagerly (-24% CPU ns/op on sortPage, -11% on applyFromRequest(10k)):** every row's every sort field is read and normalized up front once, rather than lazily reading a later sort field only when earlier keys tie. Virtual-field getters on sort fields are now invoked for all rows on all sort keys (and an invalid relation sort path throws before comparisons rather than on the first comparison). Values and ordering are unchanged.
- **Internal (non-breaking):** `matches` compiles its clauses into an AND-of-OR-segments matcher (invalidated on `add`), improving filter/search loops (-8% filter, -7% search CPU ns/op); parse/paginate/runner paths unchanged from 1.x and within noise.
