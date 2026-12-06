# api-load-probe

I want a CLI that ramps concurrent load against an API I already described in OpenAPI 3, then reports p50, p95, p99, throughput, and error rate. If a threshold breaks, the process should exit non-zero so CI fails.

It loads the spec (JSON or YAML, file or URL, local $ref only) and fills path params, query params, and a JSON body from examples, then defaults, then the first enum value, then a plain type fallback. A worker pool on Playwright's API request context holds the concurrency, or paces a target rate, through each ramp stage. Each call keeps its operation, stage, start, duration, and status. From those I tally p50/p95/p99, max, requests per second, and error rate, overall and split by operation and stage. Thresholds such as `p95<300ms` or `getUser:p95<200ms` are checked at the end; a breach exits 2. `--only` and `--skip` narrow the operations before the run. The console shows a table of requests, rps, p50/p95/p99/max, and error rate for each stage and operation, then the ok/fail lines. `--json report.json` writes that record plus a per-second timeline. `--html report.html` writes one file with an inline svg of latency over time. `--dry-run` prints the plan and sends nothing.

```
api-load-probe openapi.yaml --base-url http://127.0.0.1:3000 --ramp 10:30s,50:60s
api-load-probe compare old.json new.json
```

`compare` checks p50/p95/p99 and error rate against the older record. Latency can grow 10%, and the error rate 0.5 percentage points, before I call it a regression. `--latency-tolerance` and `--error-tolerance` change that. A regression exits 2.

`--rate` or `--concurrency` with `--duration` is the flat form. `--header` repeats. `--op`, `--method`, `--path`, `--only`, and `--skip` narrow the list.

`npm test` runs the checks. `npm run build` writes `dist/`.
