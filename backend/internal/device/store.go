package device

import (
	"context"
	"fmt"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/bbernstein/flowebb/backend/internal/cache"
)

// Settings is what a gauge has been told to show. It is also the DynamoDB item.
// The station's details are copied in, so reading needs no station list.
type Settings struct {
	DeviceKey       string   `dynamodbav:"deviceKey"`
	Version         string   `dynamodbav:"version"`
	UpdatedAt       string   `dynamodbav:"updatedAt"`
	StationID       string   `dynamodbav:"stationId"`
	StationName     string   `dynamodbav:"stationName"`
	StationState    string   `dynamodbav:"stationState"`
	Latitude        float64  `dynamodbav:"latitude"`
	Longitude       float64  `dynamodbav:"longitude"`
	StandardOffset  int      `dynamodbav:"standardOffset"` // NOAA's, a fallback for the current one
	Screens         []string `dynamodbav:"screens"`
	IntervalSeconds int      `dynamodbav:"intervalSeconds"`
	TTL             int64    `dynamodbav:"ttl"` // Unix seconds
}

// Store keeps one Settings per device key.
type Store interface {
	Get(ctx context.Context, key string) (*Settings, error) // nil, nil if none
	Put(ctx context.Context, s Settings) error
}

// DynamoStore is a Store on a DynamoDB table with the hash key deviceKey.
type DynamoStore struct {
	client cache.DynamoDBClient
	table  string
}

var _ Store = (*DynamoStore)(nil)

// NewDynamoStore returns a store that uses the named table.
func NewDynamoStore(client cache.DynamoDBClient, table string) *DynamoStore {
	return &DynamoStore{client: client, table: table}
}

// Get returns the item stored under key, or nil if there is none. The read is
// strongly consistent, so the website sees what it has just sent.
func (d *DynamoStore) Get(ctx context.Context, key string) (*Settings, error) {
	result, err := d.client.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(d.table),
		Key: map[string]types.AttributeValue{
			"deviceKey": &types.AttributeValueMemberS{Value: key},
		},
		ConsistentRead: aws.Bool(true),
	})
	if err != nil {
		return nil, fmt.Errorf("getting device settings from DynamoDB: %w", err)
	}
	if result.Item == nil {
		return nil, nil
	}

	var s Settings
	if err := attributevalue.UnmarshalMap(result.Item, &s); err != nil {
		return nil, fmt.Errorf("unmarshaling device settings: %w", err)
	}
	return &s, nil
}

// Put replaces whatever is stored under s.DeviceKey.
func (d *DynamoStore) Put(ctx context.Context, s Settings) error {
	item, err := attributevalue.MarshalMap(s)
	if err != nil {
		return fmt.Errorf("marshaling device settings: %w", err)
	}

	if _, err := d.client.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(d.table),
		Item:      item,
	}); err != nil {
		return fmt.Errorf("putting device settings in DynamoDB: %w", err)
	}
	return nil
}
