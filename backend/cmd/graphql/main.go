package main

import (
	"context"
	"fmt"
	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/bbernstein/flowebb/backend/graph"
	"github.com/bbernstein/flowebb/backend/internal/cache"
	"github.com/bbernstein/flowebb/backend/internal/device"
	"github.com/bbernstein/flowebb/backend/internal/models"
	"github.com/bbernstein/flowebb/backend/internal/station"
	"github.com/bbernstein/flowebb/backend/internal/tide"
	"github.com/bbernstein/flowebb/backend/internal/timezone"
	"github.com/bbernstein/flowebb/backend/pkg/http/client"
	"github.com/rs/zerolog/log"
	"net/http"
	"os"
	"sync"
	"time"
)

var (
	handler         *graph.Handler
	setupOnce       sync.Once
	tideFactory     tide.ServiceFactory   = &tide.DefaultServiceFactory{}
	finderFactory   station.FinderFactory = &station.DefaultFinderFactory{}
	initHandler                           = defaultInitHandler
	newDynamoClient                       = cache.NewDynamoClient
)

// Limits for one NOAA request (decision 0051). A tide query makes two in a row,
// and the Lambda is stopped after 30 seconds.
const (
	noaaTryTimeout   = 8 * time.Second
	noaaTotalTimeout = 12 * time.Second
	noaaMaxRetries   = 2
)

func defaultInitHandler(ctx context.Context) (*graph.Handler, error) {
	httpClient := client.New(client.Options{
		BaseURL:      "https://api.tidesandcurrents.noaa.gov",
		Timeout:      noaaTryTimeout,
		TotalTimeout: noaaTotalTimeout,
		MaxRetries:   noaaMaxRetries,
	})

	stationFinder, err := finderFactory.NewFinder(httpClient, nil)
	if err != nil {
		return nil, fmt.Errorf("initializing station finder: %w", err)
	}

	tideService, err := tideFactory.NewService(ctx, httpClient, stationFinder)
	if err != nil {
		return nil, fmt.Errorf("initializing tide service: %w", err)
	}

	resolver := &graph.Resolver{
		TideService:   tideService,
		StationFinder: stationFinder,
		Devices:       newDeviceService(ctx, stationFinder),
	}

	return graph.NewHandler(resolver, nil), nil
}

// newDeviceService returns nil if tide gauge settings can't be stored. Only the
// device settings fields need it, so the rest of the API starts regardless.
func newDeviceService(ctx context.Context, stations models.StationFinder) *device.Service {
	table := os.Getenv("DEVICE_SETTINGS_TABLE")
	if table == "" {
		log.Warn().Msg("DEVICE_SETTINGS_TABLE is not set; device settings are unavailable")
		return nil
	}

	dynamoClient, err := newDynamoClient(ctx)
	if err != nil {
		log.Warn().Err(err).Msg("No DynamoDB client; device settings are unavailable")
		return nil
	}

	return &device.Service{
		Store:    device.NewDynamoStore(dynamoClient, table),
		Stations: stations,
		Now:      time.Now,
	}
}

func handleRequest(ctx context.Context, event events.APIGatewayProxyRequest) (events.APIGatewayProxyResponse, error) {
	if handler == nil {
		return events.APIGatewayProxyResponse{
			StatusCode: http.StatusInternalServerError,
			Body:       `{"errors": ["Handler not initialized"]}`,
		}, fmt.Errorf("handler not initialized")
	}
	return handler.HandleRequest(ctx, event)
}

func InitializeService() error { // Return error instead of fatal
	var initError error
	setupOnce.Do(func() {
		if tideFactory == nil {
			tideFactory = &tide.DefaultServiceFactory{}
		}
		if finderFactory == nil {
			finderFactory = &station.DefaultFinderFactory{}
		}
		ctx := context.Background()
		log.Debug().Msg("Initializing GraphQL service...")
		var err error
		handler, err = initHandler(ctx)
		if err != nil {
			initError = fmt.Errorf("failed to initialize handler: %v", err)
			log.Error().Err(err).Msg("Failed to initialize handler")
			return
		}
		log.Debug().Msg("GraphQL service initialized successfully")
	})
	return initError
}

func init() {
	// Build the timezone finder (~1s) during Lambda init, not on the first request.
	timezone.Warm()
	if err := InitializeService(); err != nil {
		log.Fatal().Err(err).Msg("Failed to initialize service")
	}
}

func main() {
	lambda.Start(handleRequest)
}
