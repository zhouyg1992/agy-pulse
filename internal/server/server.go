package server

import (
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"strings"
	"time"

	"github.com/zhouyg1992/agy-pulse/internal/model"
)

// NewHandler builds the HTTP router for AGY Pulse API, SSE stream, and embedded web UI.
func NewHandler(hub *Hub, staticFS fs.FS) http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("GET /api/sessions", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"sessions": hub.ListSessions(),
		})
	})

	mux.HandleFunc("GET /api/sessions/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		detail, ok := hub.GetSession(id)
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "session not found"})
			return
		}
		writeJSON(w, http.StatusOK, detail)
	})

	mux.HandleFunc("POST /api/hook", func(w http.ResponseWriter, r *http.Request) {
		var ev model.HookEvent
		if err := json.NewDecoder(io.LimitReader(r.Body, 512*1024)).Decode(&ev); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
			return
		}
		hub.IngestHook(ev)
		writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
	})

	mux.HandleFunc("POST /api/telemetry", func(w http.ResponseWriter, r *http.Request) {
		raw, err := io.ReadAll(io.LimitReader(r.Body, 2*1024*1024))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "read failed"})
			return
		}
		if err := hub.IngestTelemetry(raw); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid telemetry json"})
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
	})

	mux.HandleFunc("GET /api/events", func(w http.ResponseWriter, r *http.Request) {
		flusher, ok := w.(http.Flusher)
		if !ok {
			http.Error(w, "streaming unsupported", http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Connection", "keep-alive")
		w.Header().Set("X-Accel-Buffering", "no")

		sessionID := strings.TrimSpace(r.URL.Query().Get("session"))
		snap, ch, unsub := hub.Subscribe(sessionID)
		defer unsub()

		if err := writeSSE(w, model.SSEEnvelope{
			Type:      "snapshot",
			Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
			Data:      snap,
		}); err != nil {
			return
		}
		flusher.Flush()

		for {
			select {
			case <-r.Context().Done():
				return
			case env, open := <-ch:
				if !open {
					return
				}
				if err := writeSSE(w, env); err != nil {
					return
				}
				flusher.Flush()
			}
		}
	})

	if staticFS != nil {
		fileServer := http.FileServerFS(staticFS)
		mux.Handle("/", fileServer)
	}

	return mux
}

func writeSSE(w io.Writer, env model.SSEEnvelope) error {
	payload, err := json.Marshal(env)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", env.Type, payload)
	return err
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
