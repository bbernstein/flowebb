package graph

import (
	"bytes"
	"context"
	"fmt"
	"github.com/99designs/gqlgen/graphql"
	"github.com/99designs/gqlgen/graphql/handler"
	"github.com/99designs/gqlgen/graphql/handler/extension"
	"github.com/99designs/gqlgen/graphql/handler/lru"
	"github.com/99designs/gqlgen/graphql/handler/transport"
	"github.com/aws/aws-lambda-go/events"
	"github.com/bbernstein/flowebb/backend/graph/generated"
	"github.com/rs/zerolog/log"
	"github.com/vektah/gqlparser/v2/ast"
	"github.com/vektah/gqlparser/v2/gqlerror"
	"net/http"
	"runtime"
	"runtime/debug"
	"strings"
)

// queryCacheSize is the number of parsed GraphQL queries kept in memory.
const queryCacheSize = 100

// maxRequestBodyBytes caps the request body before any parsing. The shared
// query cache keeps every validated parsed query, and a valid 1 MiB query
// leaves about 12 MiB of AST in memory. Capping the body bounds the cache at
// roughly 100 x ~200 KB, which a 256 MB Lambda can hold. Real queries are under
// 2 KiB and full introspection is about 3 KiB.
const maxRequestBodyBytes = 16 * 1024

type RequestCreator func(ctx context.Context, method, url string, body *bytes.Buffer) (*http.Request, error)

type Handler struct {
	srv            *handler.Server
	requestCreator RequestCreator
	// queryCache is kept so tests can inspect the cache.
	queryCache graphql.Cache[*ast.QueryDocument]
}

func defaultRequestCreator(ctx context.Context, method, url string, body *bytes.Buffer) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	return req, nil
}

func NewHandler(resolver *Resolver, requestCreator RequestCreator) *Handler {
	if requestCreator == nil {
		requestCreator = defaultRequestCreator
	}

	config := generated.Config{Resolvers: resolver}
	schema := generated.NewExecutableSchema(config)

	// Create a new server with explicit configuration
	srv := handler.New(schema)

	// Cache parsed queries so repeated queries skip parsing and validation.
	queryCache := lru.New[*ast.QueryDocument](queryCacheSize)
	srv.SetQueryCache(queryCache)

	// Configure the server with HTTP-only settings
	srv.AddTransport(transport.Options{})
	srv.AddTransport(transport.GET{})
	srv.AddTransport(transport.POST{})
	srv.AddTransport(transport.MultipartForm{})

	// Add standard middleware
	srv.Use(extension.Introspection{})
	srv.SetErrorPresenter(presentError)
	srv.SetRecoverFunc(recoverPanic)
	srv.AroundOperations(oneDeviceSettingsField)

	return &Handler{
		srv:            srv,
		requestCreator: requestCreator,
		queryCache:     queryCache,
	}
}

func (h *Handler) HandleRequest(ctx context.Context, event events.APIGatewayProxyRequest) (events.APIGatewayProxyResponse, error) {
	if event.HTTPMethod == "" {
		event.HTTPMethod = "POST"
	}
	if event.HTTPMethod != "POST" {
		return events.APIGatewayProxyResponse{
			StatusCode: http.StatusMethodNotAllowed,
			Body:       "Only POST method is allowed",
		}, nil
	}

	if len(event.Body) > maxRequestBodyBytes {
		return events.APIGatewayProxyResponse{
			StatusCode: http.StatusRequestEntityTooLarge,
			Headers:    map[string]string{"Content-Type": "application/json"},
			Body:       fmt.Sprintf(`{"errors":[{"message":"request body too large (max %d bytes)"}]}`, maxRequestBodyBytes),
		}, nil
	}

	// Create a new request with the proper URL
	req, err := http.NewRequestWithContext(ctx, event.HTTPMethod, "http://localhost/graphql", bytes.NewBufferString(event.Body))
	if err != nil {
		log.Error().Err(err).Msg("Failed to create request")
		return events.APIGatewayProxyResponse{
			StatusCode: http.StatusInternalServerError,
			Body:       `{"errors": ["Failed to create request"]}`,
		}, err
	}

	// Set required headers
	req.Header.Set("Content-Type", "application/json")

	// Add any headers from the event
	for key, value := range event.Headers {
		req.Header.Set(key, value)
	}

	// Create response writer to capture output
	w := &responseWriter{
		headers: make(http.Header),
		body:    &bytes.Buffer{},
		code:    http.StatusOK,
	}

	// Handle the request
	h.srv.ServeHTTP(w, req)

	return events.APIGatewayProxyResponse{
		StatusCode: w.code,
		Headers: map[string]string{
			"Content-Type": "application/json",
		},
		Body: w.body.String(),
	}, nil
}

// undecodableBody starts gqlgen's message for a body that is not the JSON it
// expects. The message goes on to quote the body, which may hold a secret.
const undecodableBody = "json request body could not be decoded"

func presentError(ctx context.Context, err error) *gqlerror.Error {
	presented := graphql.DefaultErrorPresenter(ctx, err)
	if strings.HasPrefix(presented.Message, undecodableBody) {
		presented.Message = undecodableBody
	}
	return presented
}

// recoverPanic logs a panic without its value, which may hold a secret or a
// device key. A runtime error's message holds neither, so it is kept.
func recoverPanic(_ context.Context, value any) error {
	text := fmt.Sprintf("%T", value)
	if err, ok := value.(runtime.Error); ok {
		text = err.Error()
	}
	log.Error().Str("panic", text).Bytes("stack", debug.Stack()).Msg("Recovered from a panic")
	return gqlerror.Errorf("internal system error")
}

// responseWriter implements http.ResponseWriter
type responseWriter struct {
	headers http.Header
	body    *bytes.Buffer
	code    int
}

func (w *responseWriter) Header() http.Header {
	return w.headers
}

func (w *responseWriter) Write(b []byte) (int, error) {
	return w.body.Write(b)
}

func (w *responseWriter) WriteHeader(statusCode int) {
	w.code = statusCode
}
