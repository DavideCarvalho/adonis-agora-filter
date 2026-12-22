// Reproducible benchmark for @adonis-agora/filter hot paths.
//
// Usage:
//   node bench/bench-filter.mjs [--root <repo-root>] [--json]
//   node bench/bench-filter.mjs --compare <baseline-root> <branch-root> [--rounds 5]
//
// Runs against the built dist of <repo-root> (defaults to this repo). With
// --compare it alternates baseline/branch child processes for N rounds and
// reports median [min-max] ops/sec, ns/op and CPU ns/op. Wrap wall-clock runs
// in `flock /tmp/perfaudit-bench.lock -c '...'` on a shared machine.
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');
const args = process.argv.slice(2);

function argValue(flag, fallback) {
  const i = args.indexOf(flag);
  return i === -1 ? fallback : args[i + 1];
}

const compareAt = args.indexOf('--compare');
if (compareAt !== -1) {
  const baseline = resolve(args[compareAt + 1]);
  const branch = resolve(args[compareAt + 2]);
  const rounds = Number(argValue('--rounds', '5'));
  const results = { baseline: [], branch: [] };
  for (let r = 0; r < rounds; r++) {
    const order =
      r % 2 === 0
        ? [
            ['baseline', baseline],
            ['branch', branch],
          ]
        : [
            ['branch', branch],
            ['baseline', baseline],
          ];
    for (const [label, root] of order) {
      const out = execFileSync(
        process.execPath,
        ['--expose-gc', fileURLToPath(import.meta.url), '--root', root, '--json'],
        { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
      );
      results[label].push(JSON.parse(out.trim().split('\n').at(-1)));
    }
  }
  printCompare(results, rounds);
  process.exit(0);
}

const root = resolve(argValue('--root', repoRoot));
const dist = (p) => pathToFileURL(join(root, 'packages/core/dist', p)).href;

const { defineFilter, specToFilterConfig } = await import(dist('src/filter_spec.js'));
const { applyFilterFromRequest } = await import(dist('src/apply_from_request.js'));
const { parseFilterRequest } = await import(dist('src/parse_request.js'));
const { applyFilter } = await import(dist('src/runner.js'));
const { defineCollection, filterInMemory } = await import(dist('src/in_memory.js'));
const { paginate } = await import(dist('src/paginate.js'));

const gc = globalThis.gc ?? (() => {});

function measureSync(fn, iterations) {
  const warmup = Math.max(1, Math.floor(iterations / 5));
  for (let i = 0; i < warmup; i++) fn(i);
  gc();
  const cpuBefore = process.cpuUsage();
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) fn(i);
  const elapsedNs = Number(process.hrtime.bigint() - t0);
  const cpu = process.cpuUsage(cpuBefore);
  return {
    iterations,
    nsPerOp: elapsedNs / iterations,
    opsPerSec: (iterations / elapsedNs) * 1e9,
    cpuNsPerOp: ((cpu.user + cpu.system) * 1000) / iterations,
  };
}

async function measureAsync(fn, iterations) {
  const warmup = Math.max(1, Math.floor(iterations / 5));
  for (let i = 0; i < warmup; i++) await fn(i);
  gc();
  const cpuBefore = process.cpuUsage();
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) await fn(i);
  const elapsedNs = Number(process.hrtime.bigint() - t0);
  const cpu = process.cpuUsage(cpuBefore);
  return {
    iterations,
    nsPerOp: elapsedNs / iterations,
    opsPerSec: (iterations / elapsedNs) * 1e9,
    cpuNsPerOp: ((cpu.user + cpu.system) * 1000) / iterations,
  };
}

const scenarios = [];
const counts = {};
function scenario(name, fn, iterations) {
  scenarios.push({ name, result: measureSync(fn, iterations) });
}
async function scenarioAsync(name, fn, iterations) {
  scenarios.push({ name, result: await measureAsync(fn, iterations) });
}

// ---- Request parsing -------------------------------------------------------
const qs = {
  filter: { age: { gte: '30' }, active: 'true', id: '1,2,3' },
  sort: '-createdAt,name',
  search: 'alice',
  page: '2',
  size: '20',
};
scenario('parse.request', () => parseFilterRequest(qs), 300_000);

// ---- Spec → config + runner + in-memory adapter ---------------------------
const spec = defineFilter({
  filterable: {
    id: 'number',
    name: 'string',
    age: 'number',
    active: 'boolean',
    createdAt: 'date',
    category: 'string',
    tenantId: 'string',
  },
  sortable: ['id', 'name', 'age', 'createdAt'],
  searchable: ['name'],
  defaultSort: [{ field: 'id', direction: 'asc' }],
  defaultSize: 20,
  maxSize: 100,
});
scenario('specToFilterConfig', () => specToFilterConfig(spec), 300_000);

const collection = defineCollection({
  name: 'users',
  primaryKey: 'id',
  fields: {
    id: 'number',
    name: 'string',
    age: 'number',
    active: 'boolean',
    createdAt: 'date',
    category: 'string',
    tenantId: 'string',
  },
});
const categories = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
function makeRows(n) {
  const base = Date.UTC(2025, 0, 1);
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push({
      id: i + 1,
      name: `User ${i}`,
      age: 18 + (i % 50),
      active: i % 3 !== 0,
      createdAt: new Date(base + Math.floor(i / 4) * 1000),
      category: categories[i % categories.length],
      tenantId: `t-${i % 10}`,
    });
  }
  return rows;
}
const smallRows = makeRows(200);
const bigRows = makeRows(10_000);
const requestCtx = { request: { qs: () => qs } };
const requestInput = parseFilterRequest(qs);
const baseConfig = {
  allowed: ['id', 'name', 'age', 'active', 'createdAt', 'category', 'tenantId'],
  sortable: ['id', 'name', 'age', 'createdAt'],
  searchable: ['name'],
  fieldTypes: collection.fieldTypes,
  defaultSize: 20,
  maxSize: 100,
};

function applyFromRequest(rows) {
  const qb = collection.query(rows);
  const { page, size } = applyFilterFromRequest(qb, spec, requestCtx);
  return qb.paginate(page, size);
}
scenario('applyFromRequest(200 rows)', () => applyFromRequest(smallRows), 5_000);
scenario('applyFromRequest(10k rows)', () => applyFromRequest(bigRows), 60);

function filterOnlyBig() {
  return filterInMemory(collection, bigRows, requestInput, baseConfig);
}
scenario('in_memory.filter(10k)', filterOnlyBig, 80);

function sortPageBig() {
  const qb = collection.query(bigRows);
  const { page, size } = applyFilter(
    qb,
    {
      sort: [
        { field: 'createdAt', direction: 'desc' },
        { field: 'name', direction: 'asc' },
      ],
    },
    baseConfig,
  );
  return qb.paginate(page, size);
}
scenario('in_memory.sortPage(10k)', sortPageBig, 80);

function searchBig() {
  return filterInMemory(collection, bigRows, { search: 'user 123' }, baseConfig);
}
scenario('in_memory.search(10k)', searchBig, 60);

scenario(
  'runner.applyFilter(200 rows)',
  () => {
    const qb = collection.query(smallRows);
    return applyFilter(qb, requestInput, baseConfig);
  },
  20_000,
);

// ---- paginate over a recording Lucid-like query ---------------------------
class FakeModelQuery {
  constructor(total, stats) {
    this.total = total;
    this.stats = stats;
    this.statements = stats.statements;
    this.hasGroupBy = false;
    this.wrapResultsToModelInstances = true;
    this.knexQuery = { _method: 'select', _statements: [{ grouping: 'columns', value: ['*'] }] };
    this.model = {
      namingStrategy: {},
      $hooks: {
        has: () => false,
        runner: () => ({ run: async () => {} }),
      },
    };
    this.window = [1, 20];
  }
  paginate(page, perPage) {
    this.statements.push('lucid');
    return { page, perPage };
  }
  clone() {
    this.stats.clones++;
    const count = new FakeModelQuery(this.total, this.stats);
    count.exec = async () => {
      this.statements.push('count');
      return [{ total: String(this.total) }];
    };
    return count;
  }
  clearOrder() {
    return this;
  }
  clearLimit() {
    return this;
  }
  clearOffset() {
    return this;
  }
  clearSelect() {
    return this;
  }
  count() {
    return this;
  }
  pojo() {
    return this;
  }
  forPage(page, perPage) {
    this.window = [page, perPage];
    return this;
  }
  async exec() {
    throw new Error('not a count query');
  }
  async execQuery() {
    this.statements.push('page');
    const [page, perPage] = this.window;
    const from = (page - 1) * perPage;
    const n = Math.max(0, Math.min(perPage, this.total - from));
    return Array.from({ length: n }, (_, i) => ({ id: from + i + 1 }));
  }
}

const partialStats = { statements: [], clones: 0 };
const partialQuery = new FakeModelQuery(23, partialStats);
await paginate(partialQuery, 3, 10);
counts.paginatePartial = { statements: [...partialStats.statements], clones: partialStats.clones };
const fullStats = { statements: [], clones: 0 };
const fullQuery = new FakeModelQuery(23, fullStats);
await paginate(fullQuery, 2, 10);
counts.paginateFull = { statements: [...fullStats.statements], clones: fullStats.clones };

await scenarioAsync(
  'paginate.partialPage',
  async () => {
    const stats = { statements: [], clones: 0 };
    const query = new FakeModelQuery(23, stats);
    return paginate(query, 3, 10);
  },
  20_000,
);
await scenarioAsync(
  'paginate.fullPage',
  async () => {
    const stats = { statements: [], clones: 0 };
    const query = new FakeModelQuery(23, stats);
    return paginate(query, 2, 10);
  },
  20_000,
);

// ---- Optional real Postgres query + paginate path -------------------------
const envValue = (name, fallback) => process.env[name] ?? fallback;
const pgPort = Number(envValue('FILTER_TEST_PG_PORT', 0));
let pgHarness;
if (pgPort > 0) {
  try {
    const { Emitter } = await import('@adonisjs/core/events');
    const { AppFactory } = await import('@adonisjs/core/factories/app');
    const { Logger } = await import('@adonisjs/core/logger');
    const { Database } = await import('@adonisjs/lucid/database');
    const { BaseModel, column } = await import('@adonisjs/lucid/orm');
    const app = new AppFactory().create(new URL('file:///tmp/filter-bench/'), () => {});
    const db = new Database(
      {
        connection: 'pg',
        connections: {
          pg: {
            client: 'pg',
            connection: {
              host: envValue('FILTER_TEST_PG_HOST', '127.0.0.1'),
              port: pgPort,
              user: envValue('FILTER_TEST_PG_USER', 'postgres'),
              password: envValue('FILTER_TEST_PG_PASSWORD', 'postgres'),
              database: envValue('FILTER_TEST_PG_DATABASE', 'filterbench'),
            },
            pool: { min: 0, max: 2 },
          },
        },
      },
      new Logger({ enabled: false }),
      new Emitter(app),
    );
    BaseModel.useAdapter(db.modelAdapter());
    const conn = db.connection('pg');
    await conn.rawQuery('drop table if exists bench_filter_users');
    await conn.rawQuery(
      'create table bench_filter_users (id int primary key, name text, age int, active boolean, category text, created_at timestamptz, tenant_id text)',
    );
    await conn.rawQuery(
      `insert into bench_filter_users
       select i, 'User ' || i, 18 + (i % 50), (i % 3) <> 0, 'c' || (i % 8),
              timestamptz '2025-01-01' + ((i / 4) || ' seconds')::interval, 't-' || (i % 10)
       from generate_series(1, 2000) as s(i)`,
    );
    class BenchUser extends BaseModel {
      static table = 'bench_filter_users';
    }
    column({ isPrimary: true })(BenchUser.prototype, 'id');
    column()(BenchUser.prototype, 'name');
    column()(BenchUser.prototype, 'age');
    column()(BenchUser.prototype, 'active');
    column()(BenchUser.prototype, 'category');
    column()(BenchUser.prototype, 'createdAt');
    column()(BenchUser.prototype, 'tenantId');

    let statements = 0;
    conn.getWriteClient().on('query', () => {
      statements++;
    });
    const pgSpec = defineFilter({
      filterable: {
        id: 'number',
        name: 'string',
        age: 'number',
        active: 'boolean',
        createdAt: 'date',
        category: 'string',
        tenantId: 'string',
      },
      sortable: ['id', 'name', 'age', 'createdAt'],
      searchable: ['name'],
      defaultSize: 20,
      maxSize: 100,
    });
    const pgCtx = {
      request: {
        qs: () => ({
          filter: { age: { gte: '30' }, active: 'true' },
          sort: '-createdAt,name',
          page: '51',
          size: '20',
        }),
      },
    };
    async function pgRun() {
      const query = BenchUser.query();
      const { page, size } = applyFilterFromRequest(query, pgSpec, pgCtx);
      return paginate(query, page, size);
    }
    statements = 0;
    await pgRun();
    counts.pgPartialPageStatements = statements;
    const pgFullCtx = {
      request: {
        qs: () => ({
          filter: { age: { gte: '30' }, active: 'true' },
          sort: '-createdAt,name',
          page: '1',
          size: '20',
        }),
      },
    };
    statements = 0;
    {
      const query = BenchUser.query();
      const { page, size } = applyFilterFromRequest(query, pgSpec, pgFullCtx);
      await paginate(query, page, size);
    }
    counts.pgFullPageStatements = statements;
    await scenarioAsync('pg.query+paginate(partial)', pgRun, 100);
    await scenarioAsync(
      'pg.query+paginate(full)',
      async () => {
        const query = BenchUser.query();
        const { page, size } = applyFilterFromRequest(query, pgSpec, pgFullCtx);
        return paginate(query, page, size);
      },
      100,
    );
    pgHarness = {
      close: async () => {
        await conn.rawQuery('drop table if exists bench_filter_users').catch(() => {});
        await db.manager.closeAll();
      },
    };
  } catch (error) {
    counts.pgSkipped = String(error?.message ?? error);
    if (pgHarness) await pgHarness.close();
    pgHarness = undefined;
  }
}

if (pgHarness) await pgHarness.close();

if (args.includes('--json')) {
  console.log(JSON.stringify({ root, scenarios, counts }));
} else {
  console.log(`# filter benchmark — ${root}`);
  for (const { name, result } of scenarios) {
    console.log(
      `${name.padEnd(38)} ${Math.round(result.opsPerSec).toLocaleString('en-US').padStart(12)} ops/s  ` +
        `${result.nsPerOp.toFixed(1).padStart(9)} ns/op  ${result.cpuNsPerOp.toFixed(1).padStart(8)} cpu-ns/op`,
    );
  }
  console.log('deterministic counts:', JSON.stringify(counts));
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}
function stats(values) {
  return { median: median(values), min: Math.min(...values), max: Math.max(...values) };
}
function printCompare(results, rounds) {
  const names = results.baseline[0].scenarios.map((s) => s.name);
  console.log(`# filter benchmark — interleaved ${rounds} rounds, median [min–max]`);
  console.log(
    '| Scenario | Baseline ops/s | Branch ops/s | Wall delta | Baseline ns/op | Branch ns/op | Baseline cpu-ns/op | Branch cpu-ns/op | CPU delta |',
  );
  console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const name of names) {
    const pick = (side, field) =>
      stats(results[side].map((r) => r.scenarios.find((s) => s.name === name).result[field]));
    const b = pick('baseline', 'opsPerSec');
    const c = pick('branch', 'opsPerSec');
    const bns = pick('baseline', 'nsPerOp');
    const cns = pick('branch', 'nsPerOp');
    const bcpu = pick('baseline', 'cpuNsPerOp');
    const ccpu = pick('branch', 'cpuNsPerOp');
    const delta = ((c.median - b.median) / b.median) * 100;
    const cpuDelta = ((ccpu.median - bcpu.median) / bcpu.median) * 100;
    const fmtOps = (s) =>
      `${Math.round(s.median).toLocaleString('en-US')} [${Math.round(s.min).toLocaleString('en-US')}–${Math.round(s.max).toLocaleString('en-US')}]`;
    const fmtNs = (s) => `${s.median.toFixed(1)} [${s.min.toFixed(1)}–${s.max.toFixed(1)}]`;
    console.log(
      `| ${name} | ${fmtOps(b)} | ${fmtOps(c)} | ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}% | ${fmtNs(bns)} | ${fmtNs(cns)} | ${fmtNs(bcpu)} | ${fmtNs(ccpu)} | ${cpuDelta >= 0 ? '+' : ''}${cpuDelta.toFixed(1)}% |`,
    );
  }
  const bCounts = results.baseline[0].counts;
  const cCounts = results.branch[0].counts;
  console.log('\nDeterministic counts (baseline → branch):');
  console.log('```json');
  console.log('baseline:', JSON.stringify(bCounts));
  console.log('branch:  ', JSON.stringify(cCounts));
  console.log('```');
}
