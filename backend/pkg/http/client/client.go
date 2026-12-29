package client

import (
	"context"
	"io"
	"net/http"
	"strings"
	"time"
)

const (
	defaultTimeout    = 30 * time.Second
	defaultMaxRetries = 3
	defaultRetryDelay = 200 * time.Millisecond
)

type Response struct {
	StatusCode int
	Body       []byte
}

type Interface interface {
	Get(ctx context.Context, path string) (*Response, error)
}

type Client struct {
	baseURL      string
	httpClient   *http.Client
	maxRetries   int
	totalTimeout time.Duration
	retryDelay   time.Duration // before the first retry; doubles each time
	GetFunc      func(ctx context.Context, path string) (*Response, error)
}

type Options struct {
	BaseURL string
	// Timeout limits each try. Zero means 30 seconds.
	Timeout time.Duration
	// TotalTimeout limits a Get with all its tries and the waits between
	// them. Zero means no limit beyond the caller's context.
	TotalTimeout time.Duration
	// MaxRetries is the number of tries after the first. Zero means 3, and a
	// negative value means none.
	MaxRetries int
}

func New(opts Options) *Client {
	if opts.Timeout == 0 {
		opts.Timeout = defaultTimeout
	}

	if opts.MaxRetries == 0 {
		opts.MaxRetries = defaultMaxRetries
	}

	return &Client{
		baseURL: opts.BaseURL,
		httpClient: &http.Client{
			Timeout: opts.Timeout,
		},
		maxRetries:   opts.MaxRetries,
		totalTimeout: opts.TotalTimeout,
		retryDelay:   defaultRetryDelay,
	}
}

// Get requests path, and tries again after a network error, a 5xx status or an
// HTML answer (NOAA's gateway error pages). When no try succeeds, it returns
// the result of the last one, so callers must still check StatusCode.
func (c *Client) Get(ctx context.Context, path string) (*Response, error) {
	if c.GetFunc != nil {
		return c.GetFunc(ctx, path)
	}

	var fullURL string
	if c.baseURL == "" {
		fullURL = path // If no base URL, treat path as full URL
	} else {
		fullURL = c.baseURL + path // Otherwise combine them
	}

	if c.totalTimeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, c.totalTimeout)
		defer cancel()
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fullURL, nil)
	if err != nil {
		return nil, err
	}

	delay := c.retryDelay
	for retry := 0; ; retry++ {
		resp, retryable, err := c.try(req)
		if !retryable || retry >= c.maxRetries || !wait(ctx, delay) {
			return resp, err
		}
		delay *= 2
	}
}

// try makes one request, and reports whether its outcome is worth a retry.
func (c *Client) try(req *http.Request) (*Response, bool, error) {
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, true, err
	}
	defer func() { _ = resp.Body.Close() }()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, true, err
	}

	retryable := resp.StatusCode >= http.StatusInternalServerError ||
		strings.HasPrefix(resp.Header.Get("Content-Type"), "text/html")
	return &Response{StatusCode: resp.StatusCode, Body: body}, retryable, nil
}

// wait sleeps for d. It returns false, without sleeping it out, when ctx ends
// first.
func wait(ctx context.Context, d time.Duration) bool {
	if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) <= d {
		return false
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}
