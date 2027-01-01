package graph

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	stdlog "log"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-lambda-go/events"
	"github.com/bbernstein/flowebb/backend/internal/device"
	"github.com/bbernstein/flowebb/backend/internal/models"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The example shared with the firmware and the website.
const (
	exampleSecret = "AAECAwQFBgcICQoLDA0ODw"
	exampleKey    = "5d2611d5a4dd2b40b277dfdb5ecf5b49"
)

const (
	settingsFields = `{ version updatedAt station { id name state latitude longitude timeZoneOffset } screens intervalSeconds }`
	setQuery       = `mutation($secret: String!, $settings: DeviceSettingsInput!) { setDeviceSettings(secret: $secret, settings: $settings) ` + settingsFields + ` }`
	getQuery       = `query($key: String!) { deviceSettings(key: $key) ` + settingsFields + ` }`
)

type fakeDeviceStore struct {
	items          map[string]device.Settings
	getErr, putErr error
	putPanic       any
	gets, puts     int
}

func (f *fakeDeviceStore) Get(_ context.Context, key string) (*device.Settings, error) {
	f.gets++
	if f.getErr != nil {
		return nil, f.getErr
	}
	s, ok := f.items[key]
	if !ok {
		return nil, nil
	}
	return &s, nil
}

func (f *fakeDeviceStore) Put(_ context.Context, s device.Settings) error {
	f.puts++
	if f.putPanic != nil {
		panic(f.putPanic)
	}
	if f.putErr != nil {
		return f.putErr
	}
	if f.items == nil {
		f.items = map[string]device.Settings{}
	}
	f.items[s.DeviceKey] = s
	return nil
}

var (
	july    = time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
	january = time.Date(2027, 1, 15, 12, 0, 0, 0, time.UTC)
)

func boston() models.Station {
	state := "MA"
	return models.Station{
		ID:             "8443970",
		Name:           "Boston",
		State:          &state,
		Latitude:       42.3539,
		Longitude:      -71.0503,
		TimeZoneOffset: -5 * 3600,
	}
}

type deviceFixture struct {
	handler *Handler
	store   *fakeDeviceStore
	now     time.Time
}

func newDeviceFixture() *deviceFixture {
	f := &deviceFixture{store: &fakeDeviceStore{}, now: july}
	finder := &mockStationFinder{
		findStationFn: func(_ context.Context, id string) (*models.Station, error) {
			if id != boston().ID {
				return nil, models.ErrStationNotFound
			}
			s := boston()
			return &s, nil
		},
		findNearestStationsFn: func(context.Context, float64, float64, int) ([]models.Station, error) {
			return []models.Station{boston()}, nil
		},
	}
	now := func() time.Time { return f.now }
	f.handler = NewHandler(&Resolver{
		StationFinder: finder,
		Devices:       &device.Service{Store: f.store, Stations: finder, Now: now},
		Now:           now,
	}, nil)
	return f
}

type graphQLResponse struct {
	Data   map[string]json.RawMessage `json:"data"`
	Errors []struct {
		Message string `json:"message"`
	} `json:"errors"`
}

func send(t *testing.T, h *Handler, body string) events.APIGatewayProxyResponse {
	t.Helper()
	response, err := h.HandleRequest(context.Background(), events.APIGatewayProxyRequest{Body: body})
	require.NoError(t, err)
	return response
}

func requestBody(t *testing.T, query string, variables map[string]any) string {
	t.Helper()
	body, err := json.Marshal(map[string]any{"query": query, "variables": variables})
	require.NoError(t, err)
	return string(body)
}

func decode(t *testing.T, response events.APIGatewayProxyResponse) graphQLResponse {
	t.Helper()
	var out graphQLResponse
	require.NoError(t, json.Unmarshal([]byte(response.Body), &out), response.Body)
	return out
}

func setVariables() map[string]any {
	return map[string]any{
		"secret": exampleSecret,
		"settings": map[string]any{
			"stationId":       "8443970",
			"screens":         []string{"moon", "tide"},
			"intervalSeconds": 60,
		},
	}
}

// captureOutput collects everything logged, by any route, until the test ends.
func captureOutput(t *testing.T) func() string {
	t.Helper()
	file, err := os.CreateTemp(t.TempDir(), "log")
	require.NoError(t, err)

	oldStderr, oldStdout, oldLogger, oldStd := os.Stderr, os.Stdout, log.Logger, stdlog.Writer()
	os.Stderr, os.Stdout, log.Logger = file, file, zerolog.New(file)
	stdlog.SetOutput(file)
	t.Cleanup(func() {
		os.Stderr, os.Stdout, log.Logger = oldStderr, oldStdout, oldLogger
		stdlog.SetOutput(oldStd)
		assert.NoError(t, file.Close())
	})

	return func() string {
		_, err := file.Seek(0, io.SeekStart)
		require.NoError(t, err)
		out, err := io.ReadAll(file)
		require.NoError(t, err)
		return string(out)
	}
}

func assertNoSecrets(t *testing.T, text string) {
	t.Helper()
	assert.NotContains(t, text, exampleSecret)
	assert.NotContains(t, text, exampleKey)
}

func TestSetThenGetDeviceSettings(t *testing.T) {
	f := newDeviceFixture()

	saved := decode(t, send(t, f.handler, requestBody(t, setQuery, setVariables())))
	require.Empty(t, saved.Errors)

	var settings struct {
		Version         string
		UpdatedAt       string
		Station         map[string]any
		Screens         []string
		IntervalSeconds int
	}
	require.NoError(t, json.Unmarshal(saved.Data["setDeviceSettings"], &settings))
	assert.Regexp(t, `^[0-9a-f]{32}$`, settings.Version)
	assert.Equal(t, "2026-07-01T12:00:00Z", settings.UpdatedAt)
	assert.Equal(t, map[string]any{
		"id":             "8443970",
		"name":           "Boston",
		"state":          "MA",
		"latitude":       42.3539,
		"longitude":      -71.0503,
		"timeZoneOffset": float64(-14400),
	}, settings.Station)
	assert.Equal(t, []string{"moon", "tide"}, settings.Screens)
	assert.Equal(t, 60, settings.IntervalSeconds)

	read := decode(t, send(t, f.handler, requestBody(t, getQuery, map[string]any{"key": exampleKey})))
	require.Empty(t, read.Errors)
	assert.JSONEq(t, string(saved.Data["setDeviceSettings"]), string(read.Data["deviceSettings"]))

	// The offset is the one in effect when read, not when saved.
	f.now = january
	winter := decode(t, send(t, f.handler, requestBody(t, getQuery, map[string]any{"key": exampleKey})))
	require.Empty(t, winter.Errors)
	require.NoError(t, json.Unmarshal(winter.Data["deviceSettings"], &settings))
	assert.Equal(t, float64(-18000), settings.Station["timeZoneOffset"])
}

func TestDeviceSettingsNothingStored(t *testing.T) {
	f := newDeviceFixture()

	response := send(t, f.handler, requestBody(t, getQuery, map[string]any{"key": exampleKey}))

	assert.Equal(t, http.StatusOK, response.StatusCode)
	assert.JSONEq(t, `{"data":{"deviceSettings":null}}`, response.Body)
}

func TestDeviceSettingsStorageFailure(t *testing.T) {
	// A read is only given the key, so its error can't repeat the secret.
	for name, tt := range map[string]struct{ body, cause string }{
		"read":  {requestBody(t, getQuery, map[string]any{"key": exampleKey}), exampleKey},
		"write": {requestBody(t, setQuery, setVariables()), exampleKey + " " + exampleSecret},
	} {
		t.Run(name, func(t *testing.T) {
			output := captureOutput(t)
			f := newDeviceFixture()
			cause := errors.New("ProvisionedThroughputExceededException: " + tt.cause)
			f.store.getErr, f.store.putErr = cause, cause

			response := send(t, f.handler, tt.body)

			got := decode(t, response)
			require.Len(t, got.Errors, 1)
			assert.Equal(t, "device settings are unavailable", got.Errors[0].Message)
			assertNoSecrets(t, response.Body)
			assert.NotContains(t, response.Body, "ProvisionedThroughput")
			assert.Contains(t, output(), "ProvisionedThroughput")
			assertNoSecrets(t, output())
		})
	}
}

func TestDeviceSettingsNotConfigured(t *testing.T) {
	f := newDeviceFixture()
	f.handler = NewHandler(&Resolver{StationFinder: &mockStationFinder{}}, nil)

	for _, body := range []string{
		requestBody(t, getQuery, map[string]any{"key": exampleKey}),
		requestBody(t, setQuery, setVariables()),
	} {
		response := send(t, f.handler, body)
		got := decode(t, response)
		require.Len(t, got.Errors, 1)
		assert.Equal(t, "device settings are unavailable", got.Errors[0].Message)
		assertNoSecrets(t, response.Body)
	}

	stations := decode(t, send(t, f.handler, `{"query":"{ stations(lat: 1, lon: 2) { id } }"}`))
	assert.Empty(t, stations.Errors)
}

func TestOneDeviceSettingsFieldPerRequest(t *testing.T) {
	const set = `setDeviceSettings(secret: $secret, settings: $settings) { version }`
	const get = `deviceSettings(key: $key) { version }`
	const setVars = `($secret: String!, $settings: DeviceSettingsInput!)`
	getVars := map[string]any{"key": exampleKey}

	refused := map[string]struct {
		query     string
		variables map[string]any
	}{
		"two aliased reads":  {`query($key: String!) { a: ` + get + ` b: ` + get + ` }`, getVars},
		"two aliased writes": {`mutation` + setVars + ` { a: ` + set + ` b: ` + set + ` }`, setVariables()},
		"reads in fragments": {
			`query($key: String!) { ...A ...B } fragment A on Query { a: ` + get + ` } fragment B on Query { b: ` + get + ` }`,
			getVars,
		},
		"writes in a fragment": {
			`mutation` + setVars + ` { ...A } fragment A on Mutation { a: ` + set + ` b: ` + set + ` }`,
			setVariables(),
		},
		"writes in an inline fragment": {
			`mutation` + setVars + ` { a: ` + set + ` ... on Mutation { b: ` + set + ` } }`,
			setVariables(),
		},
	}
	for name, tt := range refused {
		t.Run(name, func(t *testing.T) {
			f := newDeviceFixture()

			got := decode(t, send(t, f.handler, requestBody(t, tt.query, tt.variables)))

			require.Len(t, got.Errors, 1)
			assert.Equal(t, "only one device settings field per request", got.Errors[0].Message)
			assert.Zero(t, f.store.gets)
			assert.Zero(t, f.store.puts)
		})
	}

	t.Run("one read beside other fields", func(t *testing.T) {
		f := newDeviceFixture()
		query := `query($key: String!) { ` + get + ` a: stations(lat: 1, lon: 2) { id } b: stations(lat: 1, lon: 2) { id } }`

		got := decode(t, send(t, f.handler, requestBody(t, query, getVars)))

		assert.Empty(t, got.Errors)
		assert.Len(t, got.Data, 3)
		assert.Equal(t, 1, f.store.gets)
	})
}

func TestDeviceSettingsLogsNoSecretOrKey(t *testing.T) {
	with := func(change func(v map[string]any)) string {
		v := setVariables()
		change(v)
		return requestBody(t, setQuery, v)
	}
	settings := func(v map[string]any) map[string]any {
		s, ok := v["settings"].(map[string]any)
		require.True(t, ok)
		return s
	}
	quoted, err := json.Marshal(setVariables())
	require.NoError(t, err)
	variablesAsString, err := json.Marshal(map[string]any{"query": setQuery, "variables": string(quoted)})
	require.NoError(t, err)

	tests := map[string]string{
		"a successful save":      requestBody(t, setQuery, setVariables()),
		"a successful read":      requestBody(t, getQuery, map[string]any{"key": exampleKey}),
		"a refused save":         with(func(v map[string]any) { settings(v)["stationId"] = "0000000" }),
		"a secret as the key":    requestBody(t, getQuery, map[string]any{"key": exampleSecret}),
		"interval not a number":  with(func(v map[string]any) { settings(v)["intervalSeconds"] = "soon" }),
		"secret not a string":    with(func(v map[string]any) { v["secret"] = map[string]any{"is": exampleSecret} }),
		"settings not an object": with(func(v map[string]any) { v["settings"] = exampleSecret }),
		"an unknown setting":     with(func(v map[string]any) { settings(v)["secret"] = exampleSecret }),
		"a number for a screen":  with(func(v map[string]any) { settings(v)["screens"] = []any{1} }),
		"no settings":            with(func(v map[string]any) { delete(v, "settings") }),
		"variables as a string":  string(variablesAsString),
		"a truncated body":       strings.TrimSuffix(requestBody(t, setQuery, setVariables()), "}"),
	}
	for name, body := range tests {
		t.Run(name, func(t *testing.T) {
			output := captureOutput(t)
			f := newDeviceFixture()

			response := send(t, f.handler, body)

			assertNoSecrets(t, response.Body)
			assertNoSecrets(t, output())
		})
	}
}

func TestUndecodableBodyIsNotEchoed(t *testing.T) {
	f := newDeviceFixture()

	response := send(t, f.handler, `{"variables":"`+exampleSecret+`"}`)

	assert.Equal(t, http.StatusBadRequest, response.StatusCode)
	got := decode(t, response)
	require.Len(t, got.Errors, 1)
	assert.Equal(t, "json request body could not be decoded", got.Errors[0].Message)
}

func TestPanicValueIsNotLogged(t *testing.T) {
	t.Run("a value that may hold anything", func(t *testing.T) {
		output := captureOutput(t)
		f := newDeviceFixture()
		f.store.putPanic = fmt.Sprintf("bad item %s from %s", exampleKey, exampleSecret)

		response := send(t, f.handler, requestBody(t, setQuery, setVariables()))

		got := decode(t, response)
		require.Len(t, got.Errors, 1)
		assert.Equal(t, "internal system error", got.Errors[0].Message)
		assertNoSecrets(t, response.Body)
		assert.Contains(t, output(), "Recovered from a panic")
		assert.Contains(t, output(), "fakeDeviceStore")
		assertNoSecrets(t, output())
	})

	t.Run("a runtime error keeps its message", func(t *testing.T) {
		output := captureOutput(t)
		f := newDeviceFixture()
		f.store.items = map[string]device.Settings{}
		f.handler = NewHandler(&Resolver{StationFinder: &mockStationFinder{
			findNearestStationsFn: func(context.Context, float64, float64, int) ([]models.Station, error) {
				var none []models.Station
				return none[:1], nil
			},
		}}, nil)

		send(t, f.handler, `{"query":"{ stations(lat: 1, lon: 2) { id } }"}`)

		assert.Contains(t, output(), "slice bounds out of range")
	})
}
