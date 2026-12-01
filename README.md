# api-load-probe

I want a CLI that ramps concurrent load against an API I already described in OpenAPI 3, then reports p50, p95, p99, throughput, and error rate. If a threshold breaks, the process should exit non-zero so CI fails.

Right now it only plans the run. It checks the flags, loads the spec (JSON or YAML, from a file or a URL, local $ref only), and prints the operations plus the load plan. No requests yet. The runner will use Playwright's API request context.

```
api-load-probe openapi.yaml --ramp 10:30s,50:60s --threshold "p95<300ms,errors<1%"
```

`--rate` or `--concurrency` with `--duration` is the flat form. `--header` repeats. `--op`, `--method`, and `--path` narrow the list. `--out` is remembered for the report later.

`npm test` runs the checks. `npm run build` writes `dist/`.
