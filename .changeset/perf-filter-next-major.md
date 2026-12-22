---
'@adonis-agora/filter': major
---

BREAKING perf: memoize and freeze `specToFilterConfig` per spec (returns the same frozen `Readonly<FilterConfig>`; spread it to customize) and make in-memory sorting read/normalize every sort field for every row up front instead of lazily on ties (virtual sort getters now run for all rows). Also compile the in-memory clause matcher into AND-of-OR segments.
