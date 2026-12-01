# 0041: The GraphQL server uses gqlgen's built-in parsed-query LRU, not a custom cache

**Status:** Accepted

**Date:** 2026-11-30

## Context

Issue #16. `backend/internal/cache/graphql_cache.go` defined `GraphQLCache`,
configured by `CACHE_GRAPHQL_LRU_SIZE` and `CACHE_GRAPHQL_LRU_TTL_MINUTES`, which
Terraform set on the Lambda. Only its own tests called it. `graph/handler.go`
built the server with `handler.New(schema)`, which in gqlgen v0.17.64 uses
`graphql.NoCache` for parsed queries and adds no automatic persisted queries
(APQ). Both variables did nothing in production.

The cache could not be wired in as written. gqlgen's cache interface is generic:
`graphql.Cache[*ast.QueryDocument]` for parsed queries, `graphql.Cache[string]`
for APQ. `GraphQLCache` used `interface{}`, and its `Add` dropped any value that
was not a string. It never cached responses either, so it would not have
reduced NOAA or DynamoDB traffic. Tide data is cached as described in
[0009](0009-prediction-cache-per-station-day.md).

## Decision

- Delete `GraphQLCache`, its config fields, the two env vars, and the Terraform
  variables `cache_graphql_lru_size` and `cache_graphql_lru_ttl_minutes`.
- `NewHandler` calls `srv.SetQueryCache(lru.New[*ast.QueryDocument](100))`
  using gqlgen's own `graphql/handler/lru`, the same `lru`
  type `handler.NewDefaultServer` uses (it uses size 1000 and also adds APQ). A
  warm Lambda skips parsing and validating a query it has already seen. The size is a constant because clients send
  only a handful of distinct queries. No TTL is needed, since a parsed query
  only changes when the schema changes, and that needs a new deploy.
- `HandleRequest` rejects any request body over 16 KiB (`maxRequestBodyBytes`)
  with HTTP 413 and a GraphQL-style JSON error, before anything is parsed. The
  cache keeps every validated parsed query, and a valid 1 MiB query leaves
  about 12 MiB of AST, so 100 of them could exhaust a 256 MB Lambda. The cap
  bounds the cache at roughly 100 x ~200 KB. Real queries are under 2 KiB and
  full introspection is about 3 KiB.

## Alternatives rejected

- Rewrite `GraphQLCache` to the generic interface and keep the env vars: more
  code and config for the same effect as the built-in LRU.
- Add APQ (`extension.AutomaticPersistedQuery`): no client sends persisted-query
  hashes, and the firmware would have to change to benefit.
- Delete without adding a query cache: the built-in cache is a single line with
  no configuration.
- gqlgen's `SetParserTokenLimit`: v0.17.64 ignores the limit error and runs the
  truncated query.

## Consequences

- The per-request saving is small (parse and validate of short queries). This
  is a tidy-up, not a performance fix.
- `infra-plan` shows the Lambda environment dropping the two variables. The
  backend no longer reads them, so infra and backend can deploy in either order.
- Requests with a body over 16 KiB get 413. Real clients send well under that.

## Platforms

backend, infra
