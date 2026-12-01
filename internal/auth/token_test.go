package auth

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGenerateAndConstantTimeMatch(t *testing.T) {
	tok, err := GenerateToken()
	if err != nil {
		t.Fatalf("GenerateToken error: %v", err)
	}
	if !strings.HasPrefix(tok, "ap_") || len(tok) != 51 {
		t.Fatalf("unexpected token format %q (len=%d)", tok, len(tok))
	}
	if !ConstantTimeMatch(tok, tok) {
		t.Fatalf("expected identical tokens to match")
	}
	if ConstantTimeMatch(tok+"x", tok) || ConstantTimeMatch("wrong", tok) || ConstantTimeMatch("", "") {
		t.Fatalf("unexpected positive match on mismatched/empty tokens")
	}
}

func TestLoadOrCreateAndRotatePrecedence(t *testing.T) {
	dir := t.TempDir()
	tokenFile := filepath.Join(dir, "state", "auth.token")

	t.Setenv("AGY_PULSE_TOKEN", "")

	// 1. Auto-creates and persists when missing.
	created, err := LoadOrCreateToken("", tokenFile)
	if err != nil {
		t.Fatalf("LoadOrCreateToken create: %v", err)
	}
	if !strings.HasPrefix(created, "ap_") {
		t.Fatalf("expected ap_ prefix, got %q", created)
	}

	info, err := os.Stat(tokenFile)
	if err != nil {
		t.Fatalf("stat token file: %v", err)
	}
	if mode := info.Mode().Perm(); mode != 0o600 {
		t.Fatalf("expected 0600 perms, got %o", mode)
	}

	// 2. Subsequent load reuses persisted token.
	reloaded, err := LoadOrCreateToken("", tokenFile)
	if err != nil || reloaded != created {
		t.Fatalf("expected reloaded=%q, got %q (err=%v)", created, reloaded, err)
	}

	// 3. Env overrides persisted file.
	t.Setenv("AGY_PULSE_TOKEN", "ap_env_override")
	if got := ReadStoredToken("", tokenFile); got != "ap_env_override" {
		t.Fatalf("expected env override, got %q", got)
	}
	// 4. Explicit overrides env & file.
	if got := ReadStoredToken("ap_explicit", tokenFile); got != "ap_explicit" {
		t.Fatalf("expected explicit override, got %q", got)
	}

	// 5. Rotate replaces file content with a distinct token.
	rotated, err := RotateToken(tokenFile)
	if err != nil {
		t.Fatalf("RotateToken: %v", err)
	}
	if rotated == created || !strings.HasPrefix(rotated, "ap_") {
		t.Fatalf("expected fresh rotated token, got %q", rotated)
	}
	t.Setenv("AGY_PULSE_TOKEN", "")
	if got := ReadStoredToken("", tokenFile); got != rotated {
		t.Fatalf("expected ReadStoredToken=%q after rotate, got %q", rotated, got)
	}
}

func TestReadStoredTokenAbsentReturnsEmpty(t *testing.T) {
	t.Setenv("AGY_PULSE_TOKEN", "")
	missing := filepath.Join(t.TempDir(), "missing.token")
	if got := ReadStoredToken("", missing); got != "" {
		t.Fatalf("expected empty string when missing, got %q", got)
	}
}
