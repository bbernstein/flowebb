package device

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

// The example shared with the firmware and the website.
const (
	exampleSecret = "AAECAwQFBgcICQoLDA0ODw"
	exampleKey    = "5d2611d5a4dd2b40b277dfdb5ecf5b49"
)

func TestKeyFor(t *testing.T) {
	assert.Equal(t, exampleKey, KeyFor(exampleSecret))
}

func TestValidSecret(t *testing.T) {
	assert.True(t, ValidSecret(exampleSecret))
	for _, last := range []string{"A", "Q", "g", "w"} {
		assert.True(t, ValidSecret(exampleSecret[:21]+last), last)
	}

	tests := map[string]string{
		"empty":                "",
		"21 characters":        exampleSecret[:21],
		"23 characters":        exampleSecret + "A",
		"a plus":               "+" + exampleSecret[1:],
		"a slash":              "/" + exampleSecret[1:],
		"last character B":     exampleSecret[:21] + "B",
		"a trailing newline":   exampleSecret + "\n",
		"padded base64":        exampleSecret + "==",
		"a space in the front": " " + exampleSecret[1:],
	}
	for name, secret := range tests {
		t.Run(name, func(t *testing.T) {
			assert.False(t, ValidSecret(secret))
		})
	}
}

func TestValidKey(t *testing.T) {
	assert.True(t, ValidKey(exampleKey))

	tests := map[string]string{
		"empty":              "",
		"31 characters":      exampleKey[:31],
		"33 characters":      exampleKey + "0",
		"upper case":         strings.ToUpper(exampleKey),
		"not hex":            "g" + exampleKey[1:],
		"a trailing newline": exampleKey + "\n",
		"a secret":           exampleSecret,
	}
	for name, key := range tests {
		t.Run(name, func(t *testing.T) {
			assert.False(t, ValidKey(key))
		})
	}
}
