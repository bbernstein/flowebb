#!/bin/bash

export PAGER=""

ENDPOINT="http://localhost:8000"

table_exists() {
    aws dynamodb describe-table --table-name "$1" --endpoint-url "$ENDPOINT" > /dev/null 2>&1
}

enable_ttl() {
    aws dynamodb update-time-to-live \
        --table-name "$1" \
        --time-to-live-specification "Enabled=true, AttributeName=ttl" \
        --endpoint-url "$ENDPOINT"
}

if table_exists tide-predictions-cache; then
    echo "Table tide-predictions-cache already exists. Skipping table creation."
else
    # Tide predictions cache table with composite key
    aws dynamodb create-table \
        --table-name tide-predictions-cache \
        --attribute-definitions \
            AttributeName=stationId,AttributeType=S \
            AttributeName=date,AttributeType=S \
        --key-schema \
            AttributeName=stationId,KeyType=HASH \
            AttributeName=date,KeyType=RANGE \
        --provisioned-throughput \
            ReadCapacityUnits=5,WriteCapacityUnits=5 \
        --endpoint-url "$ENDPOINT"
    enable_ttl tide-predictions-cache
fi

if table_exists device-settings; then
    echo "Table device-settings already exists. Skipping table creation."
else
    # Tide gauge settings sent from the website
    aws dynamodb create-table \
        --table-name device-settings \
        --attribute-definitions \
            AttributeName=deviceKey,AttributeType=S \
        --key-schema \
            AttributeName=deviceKey,KeyType=HASH \
        --provisioned-throughput \
            ReadCapacityUnits=5,WriteCapacityUnits=5 \
        --endpoint-url "$ENDPOINT"
    enable_ttl device-settings
fi

# Optional: List tables to verify creation
aws dynamodb list-tables --endpoint-url "$ENDPOINT"
