// Package device stores the settings the website sends to a tide gauge.
//
// A gauge makes a random secret. The website saves settings with the secret,
// they are stored under a hash of it (the key), and the gauge reads them by key.
// Neither value may be logged.
package device

import (
	"crypto/sha256"
	"encoding/hex"
	"regexp"
)

var (
	// 16 random bytes as unpadded base64url. The last character holds only two
	// bits of them, so it is one of four.
	secretPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{21}[AQgw]$`)
	keyPattern    = regexp.MustCompile(`^[0-9a-f]{32}$`)
)

// ValidSecret reports whether s has the form of a gauge's secret.
func ValidSecret(s string) bool {
	return secretPattern.MatchString(s)
}

// ValidKey reports whether k has the form of a gauge's key.
func ValidKey(k string) bool {
	return keyPattern.MatchString(k)
}

// KeyFor returns the key for a secret: the first half of the SHA-256 of its
// characters, in hex. The firmware and the website compute it the same way.
func KeyFor(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:16])
}
