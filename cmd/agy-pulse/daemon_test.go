package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestNormalizeDashboardURL(t *testing.T) {
	cases := map[string]string{
		"":              "http://127.0.0.1:4318",
		"127.0.0.1:4318": "http://127.0.0.1:4318",
		":4318":         "http://127.0.0.1:4318",
		"0.0.0.0:4318":  "http://127.0.0.1:4318",
		"[::]:4318":     "http://127.0.0.1:4318",
		"localhost:5000": "http://localhost:5000",
	}
	for in, want := range cases {
		if got := normalizeDashboardURL(in); got != want {
			t.Errorf("normalizeDashboardURL(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestPIDFileLifecycleAndMatchGuard(t *testing.T) {
	dir := t.TempDir()
	pidPath := filepath.Join(dir, "agy-pulse.pid")

	want := pidMetadata{
		PID:       4242,
		Addr:      "127.0.0.1:4318",
		URL:       "http://127.0.0.1:4318",
		Source:    "all",
		StartedAt: "2026-12-01T10:00:00Z",
	}
	if err := writePIDFile(pidPath, want); err != nil {
		t.Fatalf("writePIDFile failed: %v", err)
	}

	got, err := readPIDFile(pidPath)
	if err != nil {
		t.Fatalf("readPIDFile failed: %v", err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("readPIDFile = %+v, want %+v", got, want)
	}

	// Non-matching PID must not delete another process's PID file.
	removePIDFileIfMatches(pidPath, 9999)
	if _, err := os.Stat(pidPath); err != nil {
		t.Fatalf("expected pidfile to remain when PID does not match: %v", err)
	}

	// Matching PID removes the PID file cleanly.
	removePIDFileIfMatches(pidPath, 4242)
	if _, err := os.Stat(pidPath); !os.IsNotExist(err) {
		t.Fatalf("expected pidfile to be deleted when PID matches, err=%v", err)
	}
}

func TestTailFileLines(t *testing.T) {
	dir := t.TempDir()

	emptyPath := filepath.Join(dir, "empty.log")
	if err := os.WriteFile(emptyPath, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if lines, err := tailFileLines(emptyPath, 10); err != nil || len(lines) != 0 {
		t.Fatalf("expected 0 lines for empty log, got %v (err=%v)", lines, err)
	}

	multiPath := filepath.Join(dir, "multi.log")
	if err := os.WriteFile(multiPath, []byte("l1\nl2\nl3\nl4\nl5\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	lines, err := tailFileLines(multiPath, 2)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(lines, []string{"l4", "l5"}) {
		t.Fatalf("tailFileLines(2) = %v, want [l4 l5]", lines)
	}
	all, err := tailFileLines(multiPath, 20)
	if err != nil || len(all) != 5 {
		t.Fatalf("expected all 5 lines, got %v (err=%v)", all, err)
	}
}

func TestWaitForHealth(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/health" {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	if err := waitForHealth(srv.URL, os.Getpid(), time.Second); err != nil {
		t.Fatalf("waitForHealth returned error: %v", err)
	}
}
