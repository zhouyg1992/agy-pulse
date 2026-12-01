package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// StateDir returns the persistent per-user state directory for agy-pulse.
func StateDir() string {
	if xdg := strings.TrimSpace(os.Getenv("XDG_STATE_HOME")); xdg != "" {
		return filepath.Join(xdg, "agy-pulse")
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return filepath.Join(os.TempDir(), "agy-pulse")
	}
	return filepath.Join(home, ".local", "state", "agy-pulse")
}

// DefaultTokenFilePath returns ~/.local/state/agy-pulse/auth.token (respecting XDG_STATE_HOME).
func DefaultTokenFilePath() string {
	return filepath.Join(StateDir(), "auth.token")
}

// GenerateToken produces a random 51-character token prefixed with "ap_".
func GenerateToken() (string, error) {
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("read crypto/rand: %w", err)
	}
	return "ap_" + hex.EncodeToString(buf), nil
}

// SaveToken atomically persists token to path with 0700 parent dir and 0600 file permissions.
func SaveToken(path, token string) error {
	trimmed := strings.TrimSpace(token)
	if trimmed == "" {
		return errors.New("token cannot be empty")
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create state dir: %w", err)
	}
	_ = os.Chmod(dir, 0o700)

	tmp, err := os.CreateTemp(dir, ".auth.token.tmp-*")
	if err != nil {
		return fmt.Errorf("create temp token file: %w", err)
	}
	tmpPath := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
	}

	if err := tmp.Chmod(0o600); err != nil {
		cleanup()
		return fmt.Errorf("chmod temp token file: %w", err)
	}
	if _, err := tmp.WriteString(trimmed + "\n"); err != nil {
		cleanup()
		return fmt.Errorf("write temp token file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("close temp token file: %w", err)
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("rename token file: %w", err)
	}
	_ = os.Chmod(path, 0o600)
	return nil
}

// LoadOrCreateToken resolves a token in priority order:
// explicit arg -> AGY_PULSE_TOKEN env -> existing tokenFile -> newly generated & persisted token.
func LoadOrCreateToken(explicit, tokenFile string) (string, error) {
	if tok := strings.TrimSpace(explicit); tok != "" {
		return tok, nil
	}
	if tok := strings.TrimSpace(os.Getenv("AGY_PULSE_TOKEN")); tok != "" {
		return tok, nil
	}
	if tokenFile == "" {
		tokenFile = DefaultTokenFilePath()
	}
	if raw, err := os.ReadFile(tokenFile); err == nil {
		if tok := strings.TrimSpace(string(raw)); tok != "" {
			return tok, nil
		}
	}
	tok, err := GenerateToken()
	if err != nil {
		return "", err
	}
	if err := SaveToken(tokenFile, tok); err != nil {
		return "", err
	}
	return tok, nil
}

// ReadStoredToken reads a configured token without creating one if absent.
func ReadStoredToken(explicit, tokenFile string) string {
	if tok := strings.TrimSpace(explicit); tok != "" {
		return tok
	}
	if tok := strings.TrimSpace(os.Getenv("AGY_PULSE_TOKEN")); tok != "" {
		return tok
	}
	if tokenFile == "" {
		tokenFile = DefaultTokenFilePath()
	}
	if raw, err := os.ReadFile(tokenFile); err == nil {
		return strings.TrimSpace(string(raw))
	}
	return ""
}

// RotateToken generates a brand-new token and persists it to tokenFile.
func RotateToken(tokenFile string) (string, error) {
	if tokenFile == "" {
		tokenFile = DefaultTokenFilePath()
	}
	tok, err := GenerateToken()
	if err != nil {
		return "", err
	}
	if err := SaveToken(tokenFile, tok); err != nil {
		return "", err
	}
	return tok, nil
}

// ConstantTimeMatch compares provided against expected in constant time.
func ConstantTimeMatch(provided, expected string) bool {
	if expected == "" || len(provided) != len(expected) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) == 1
}
