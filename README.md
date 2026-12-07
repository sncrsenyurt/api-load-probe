# api-load-probe

I want a small CLI that takes an OpenAPI 3 spec, ramps load against it, and fails the process when latency or error rate is too high.

It reads JSON or YAML, from a file or a URL, and follows local `$ref`s. Path params, query params, and a JSON body come from examples, then defaults, then the first enum value, then a plain type fallback. A worker pool on Playwright's API request context holds the concurrency, or paces a target rate, through each ramp stage. Each call keeps its operation, stage, start, duration, and status. From those I tally p50/p95/p99, max, requests per second, and error rate, overall and per stage and per operation.

```
api-load-probe openapi.yaml --base-url http://127.0.0.1:3000 --ramp 10:30s,50:60s --threshold "p95<300ms,errors<1%"
api-load-probe openapi.yaml --concurrency 20 --duration 30s --header "Accept: application/json" --json run.json --html run.html
api-load-probe compare old.json new.json --latency-tolerance 10% --error-tolerance 0.5
```

`--rate` or `--concurrency` with `--duration` is a flat run. `--ramp 10:30s,50:60s` is concurrency stages. `--threshold` repeats; `getUser:p95<200ms` checks one operation. `--only` and `--skip` take an operation id or `METHOD /path`. `--op`, `--method`, and `--path` narrow the list too. `--dry-run` prints the plan and sends nothing.

Exit 0 when the thresholds hold. Exit 2 when one breaks. Exit 1 for a bad invocation, a spec I can't read, or a base url that never answers. `compare` uses the same 0/2/1 split: no regression, a regression, or a bad file. Latency may grow 10%, and the error rate 0.5 percentage points, before I call it a regression.

## Demo

`demo/` is a tiny shop API. `/health` is fast. `/search` gets slower as more requests are in flight. `/checkout` returns 503 once that count passes 3. `demo/plan.json` ramps to 8 in flight and expects `errors<5%` and `search:p95<40ms`, which this server misses.

```
npm run demo
npm run demo:probe -- --json demo-run.json --html demo-run.html
```

A local run against it:

```
name      requests     rps  p50    p95    p99    max  errors
all            707  216.08  1ms  281ms  281ms  282ms   8.77%
stage 0        507  506.49  1ms   41ms   42ms   42ms      0%
stage 1        200   88.07  1ms  281ms  282ms  282ms     31%
checkout       235   78.83  1ms    2ms    3ms    5ms  26.38%
health         236    78.9  1ms    2ms    5ms    9ms      0%
search         236   72.15  3ms  281ms  282ms  282ms      0%
fail  errors < 5%  (8.769%)
fail  search p95 < 40ms  (281ms)
```

That process exited 2. The HTML report from the same run:

![demo report](docs/report.png)

`npm test` runs the checks. `npm run build` writes `dist/`.
