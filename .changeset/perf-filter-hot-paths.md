---
'@adonis-agora/filter': patch
---

Speed up hot paths: cache the internal spec config per spec, defer and cache the paginate count query/Lucid imports on short pages, compile lazy in-memory row readers and pre-normalize filter comparands and sort keys, and trim allocations in request parsing and the runner.
