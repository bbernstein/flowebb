package graph

import (
	"context"

	"github.com/99designs/gqlgen/graphql"
)

// oneDeviceSettingsField refuses a request that asks for device settings more
// than once. Aliases would otherwise let one request, which the API's rate
// limit counts once, read or write many items.
func oneDeviceSettingsField(ctx context.Context, next graphql.OperationHandler) graphql.ResponseHandler {
	operation := graphql.GetOperationContext(ctx)

	// CollectFields is what execution uses, so it sees through fragments.
	count := 0
	for _, field := range graphql.CollectFields(operation, operation.Operation.SelectionSet, nil) {
		if field.Name == "deviceSettings" || field.Name == "setDeviceSettings" {
			count++
		}
	}
	if count > 1 {
		return graphql.OneShot(graphql.ErrorResponse(ctx, "only one device settings field per request"))
	}

	return next(ctx)
}
