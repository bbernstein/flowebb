#!/bin/bash
set -e

# Keep in step with .github/workflows/verify.yml (backend jobs).
export COVERAGE_THRESHOLD=80
export PAGER=""

ROOT_DIR=$(dirname "$0")/..
cd $ROOT_DIR

# Backend Go checks
go tool gqlgen generate
go mod tidy
# Same pinned version as CI. golangci-lint must be built with a Go at least as
# new as go.mod's; `go run pkg@version` ignores go.mod's toolchain, so pass the
# Go version this module selects.
GOTOOLCHAIN="$(go env GOVERSION)" go run github.com/golangci/golangci-lint/cmd/golangci-lint@v1.64.8 run --timeout=5m
go test -race ./...


mkdir -p test-results
# Run tests with coverage and enforce the minimum threshold (as CI does)
ENV=development
go test -covermode=atomic -coverpkg="$(go list ./... | grep -v graph/generated | grep -v graph/model | tr '\n' ',')" ./... -coverprofile=test-results/coverage.out
# Check if coverage meets threshold
COVERAGE=$(go tool cover -func=test-results/coverage.out | grep total | awk '{print $3}' | sed 's/%//')
echo "Code coverage: $COVERAGE%"
THRESHOLD=$COVERAGE_THRESHOLD
if (( $(echo "$COVERAGE < $THRESHOLD" | bc -l) )); then
  echo "Code coverage $COVERAGE% is below threshold of $THRESHOLD%"
  exit 1
fi
