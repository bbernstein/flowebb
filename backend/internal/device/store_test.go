package device

import (
	"context"
	"errors"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/bbernstein/flowebb/backend/internal/cache"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeDynamo keeps one item in memory. The embedded interface is nil, so an
// operation the store should not use panics.
type fakeDynamo struct {
	cache.DynamoDBClient
	item      map[string]types.AttributeValue
	err       error
	getInputs []*dynamodb.GetItemInput
	putInputs []*dynamodb.PutItemInput
}

func (f *fakeDynamo) GetItem(_ context.Context, in *dynamodb.GetItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error) {
	f.getInputs = append(f.getInputs, in)
	if f.err != nil {
		return nil, f.err
	}
	return &dynamodb.GetItemOutput{Item: f.item}, nil
}

func (f *fakeDynamo) PutItem(_ context.Context, in *dynamodb.PutItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.PutItemOutput, error) {
	f.putInputs = append(f.putInputs, in)
	if f.err != nil {
		return nil, f.err
	}
	f.item = in.Item
	return &dynamodb.PutItemOutput{}, nil
}

func exampleSettings() Settings {
	return Settings{
		DeviceKey:       exampleKey,
		Version:         "0123456789abcdef0123456789abcdef",
		UpdatedAt:       "2026-12-31T12:00:00Z",
		StationID:       "9447130",
		StationName:     "Seattle",
		StationState:    "WA",
		Latitude:        47.6026,
		Longitude:       -122.3393,
		StandardOffset:  -8 * 3600,
		Screens:         []string{"tide", "moon"},
		IntervalSeconds: 60,
		TTL:             1830254400,
	}
}

func TestDynamoStoreRoundTrip(t *testing.T) {
	client := &fakeDynamo{}
	store := NewDynamoStore(client, "device-settings-test")
	want := exampleSettings()

	require.NoError(t, store.Put(context.Background(), want))
	got, err := store.Get(context.Background(), want.DeviceKey)

	require.NoError(t, err)
	require.NotNil(t, got)
	assert.Equal(t, want, *got)

	require.Len(t, client.putInputs, 1)
	require.Len(t, client.getInputs, 1)
	assert.Equal(t, "device-settings-test", *client.putInputs[0].TableName)
	assert.Equal(t, "device-settings-test", *client.getInputs[0].TableName)
	require.NotNil(t, client.getInputs[0].ConsistentRead)
	assert.True(t, *client.getInputs[0].ConsistentRead)
	assert.Equal(t, map[string]types.AttributeValue{
		"deviceKey": &types.AttributeValueMemberS{Value: exampleKey},
	}, client.getInputs[0].Key)
}

func TestDynamoStoreAttributeNames(t *testing.T) {
	client := &fakeDynamo{}

	require.NoError(t, NewDynamoStore(client, "t").Put(context.Background(), exampleSettings()))

	names := make([]string, 0, len(client.item))
	for name := range client.item {
		names = append(names, name)
	}
	assert.ElementsMatch(t, []string{
		"deviceKey", "version", "updatedAt", "stationId", "stationName", "stationState",
		"latitude", "longitude", "standardOffset", "screens", "intervalSeconds", "ttl",
	}, names)
	assert.Equal(t, &types.AttributeValueMemberN{Value: "1830254400"}, client.item["ttl"])
}

func TestDynamoStoreGetNothing(t *testing.T) {
	got, err := NewDynamoStore(&fakeDynamo{}, "t").Get(context.Background(), exampleKey)

	require.NoError(t, err)
	assert.Nil(t, got)
}

func TestDynamoStoreErrors(t *testing.T) {
	boom := errors.New("boom")
	store := NewDynamoStore(&fakeDynamo{err: boom}, "t")

	got, err := store.Get(context.Background(), exampleKey)
	assert.ErrorIs(t, err, boom)
	assert.Nil(t, got)

	assert.ErrorIs(t, store.Put(context.Background(), exampleSettings()), boom)
}

func TestDynamoStoreBadItem(t *testing.T) {
	client := &fakeDynamo{item: map[string]types.AttributeValue{
		"ttl": &types.AttributeValueMemberS{Value: "soon"},
	}}

	got, err := NewDynamoStore(client, "t").Get(context.Background(), exampleKey)

	assert.Error(t, err)
	assert.Nil(t, got)
}
