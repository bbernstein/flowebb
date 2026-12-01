# Issue #16: remove the unused GraphQLCache, use gqlgen's built-in query cache

Status: Done on branch `backend/16-remove-graphql-cache`, PR pending.

## Decision (owner, 2026-11-30)

Delete `GraphQLCache` and everything that configures it. Add gqlgen's own
parsed-query LRU to the server in one line.

Why:
- `NewGraphQLCache` is only called from its own tests. `graph/handler.go`
  uses `handler.New(schema)`, which in gqlgen v0.17.64 sets
  `graphql.NoCache` for parsed queries and adds no APQ.
- It cannot be wired in as written. gqlgen needs a typed
  `graphql.Cache[*ast.QueryDocument]` (query cache) or `graphql.Cache[string]` (APQ).
  `GraphQLCache` uses `interface{}`, and its `Add` drops anything that isn't a string.
- It never cached responses. It would not reduce NOAA or DynamoDB traffic.
- gqlgen ships `graphql/handler/lru`, the same cache `handler.NewDefaultServer` uses.
  A parsed-query cache saves parse and validate work on warm Lambdas, which is
  small but costs nothing.
- APQ is skipped because no client sends persisted-query hashes, and the firmware
  can't easily.

## Tasks

### Task 1: backend/

- Delete `internal/cache/graphql_cache.go` and `graphql_cache_test.go`.
- Remove `GraphQLLRUSize`, `GraphQLLRUTTLMinutes`, `GetGraphQLLRUTTL`, their
  defaults, env reads, and log fields from `internal/config/cache.go`,
  and update `cache_test.go`.
- In `graph/handler.go`, add `srv.SetQueryCache(lru.New[*ast.QueryDocument](queryCacheSize))`
  with `queryCacheSize = 100` (a constant, not an env var). Add a test showing
  that a served query lands in the cache.
- In `HandleRequest`, reject bodies over `maxRequestBodyBytes` (16 KiB) with 413
  and a JSON error before parsing, so the shared query cache cannot retain
  unbounded AST memory. Owner chose the body cap on 2026-11-30 (gqlgen v0.17.64
  ignores `SetParserTokenLimit` errors). Test the 413, the exact-limit case, and
  that introspection fits.
- Lint, `go test -race ./...`, coverage ≥80%.

### Task 2: infra/

- Remove the `CACHE_GRAPHQL_LRU_SIZE` and `CACHE_GRAPHQL_LRU_TTL_MINUTES` Lambda env vars
  and the `cache_graphql_lru_size` / `cache_graphql_lru_ttl_minutes` variables.
- `terraform fmt`, `tflint`, `terraform plan`. The plan shows a Lambda env change,
  so `infra-plan` fails by design and the owner merges with admin bypass.

### Task 3: docs/

- Fix ADR 0009, which wrongly says "GraphQL response LRU".
- Add a note to ADR 0018.
- Add ADR 0041 recording this decision.

Deploy order: infra, then backend. Either order is safe, because the
backend no longer reads the variables and Terraform no longer sets them.
