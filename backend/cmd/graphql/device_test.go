package main

import (
	"context"
	"errors"
	"testing"

	"github.com/aws/aws-lambda-go/events"
	"github.com/bbernstein/flowebb/backend/internal/cache"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const deviceQuery = `{"query":"{ deviceSettings(key: \"not a key\") { version } }"}`

// deviceAnswer starts a handler and asks it for device settings. The key is
// malformed, so a configured service refuses it before calling DynamoDB.
func deviceAnswer(t *testing.T) string {
	t.Helper()
	h, err := defaultInitHandler(context.Background())
	require.NoError(t, err)
	require.NotNil(t, h)

	response, err := h.HandleRequest(context.Background(), events.APIGatewayProxyRequest{Body: deviceQuery})
	require.NoError(t, err)
	return response.Body
}

func TestInitHandlerWithoutDeviceTable(t *testing.T) {
	t.Setenv("DEVICE_SETTINGS_TABLE", "")

	assert.Contains(t, deviceAnswer(t), "device settings are unavailable")
}

func TestInitHandlerWithDeviceTable(t *testing.T) {
	t.Setenv("DEVICE_SETTINGS_TABLE", "device-settings")

	assert.Contains(t, deviceAnswer(t), "invalid device key")
}

func TestInitHandlerWithoutDynamoClient(t *testing.T) {
	t.Setenv("DEVICE_SETTINGS_TABLE", "device-settings")
	original := newDynamoClient
	defer func() { newDynamoClient = original }()
	newDynamoClient = func(context.Context) (cache.DynamoDBClient, error) {
		return nil, errors.New("no AWS configuration")
	}

	assert.Contains(t, deviceAnswer(t), "device settings are unavailable")
}
