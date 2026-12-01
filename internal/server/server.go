package server

import (
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"strings"
	"time"

	"github.com/zhouyg1992/agy-pulse/internal/auth"
	"github.com/zhouyg1992/agy-pulse/internal/model"
)

const authCookieName = "agy_pulse_token"

// NewHandler builds an unauthenticated HTTP router for AGY Pulse API, SSE stream, and embedded web UI.
func NewHandler(hub *Hub, staticFS fs.FS) http.Handler {
	return NewHandlerWithToken(hub, staticFS, "")
}

// NewHandlerWithToken builds the HTTP router enforcing authToken when non-empty.
func NewHandlerWithToken(hub *Hub, staticFS fs.FS, authToken string) http.Handler {
	mux := http.NewServeMux()
	expectedToken := strings.TrimSpace(authToken)

	requireAuth := func(next http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if !isAuthorized(r, expectedToken) {
				w.Header().Set("Cache-Control", "no-store")
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
				return
			}
			next(w, r)
		}
	}

	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("GET /api/auth/status", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, map[string]any{
			"authRequired":  expectedToken != "",
			"authenticated": isAuthorized(r, expectedToken),
		})
	})

	mux.HandleFunc("POST /api/auth", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if expectedToken == "" {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		var req struct {
			Token string `json:"token"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
			return
		}
		if !auth.ConstantTimeMatch(strings.TrimSpace(req.Token), expectedToken) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid token"})
			return
		}
		setAuthCookie(w, r, expectedToken)
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	mux.HandleFunc("POST /api/auth/logout", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		clearAuthCookie(w, r)
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	mux.HandleFunc("GET /api/sessions", requireAuth(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"sessions": hub.ListSessions(),
		})
	}))

	mux.HandleFunc("GET /api/sessions/{id}", requireAuth(func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		detail, ok := hub.GetSession(id)
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "session not found"})
			return
		}
		writeJSON(w, http.StatusOK, detail)
	}))

	mux.HandleFunc("POST /api/hook", requireAuth(func(w http.ResponseWriter, r *http.Request) {
		var ev model.HookEvent
		if err := json.NewDecoder(io.LimitReader(r.Body, 512*1024)).Decode(&ev); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
			return
		}
		hub.IngestHook(ev)
		writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
	}))

	mux.HandleFunc("POST /api/telemetry", requireAuth(func(w http.ResponseWriter, r *http.Request) {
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
	}))

	mux.HandleFunc("GET /api/events", requireAuth(func(w http.ResponseWriter, r *http.Request) {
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
	}))

	if staticFS != nil {
		fileServer := http.FileServerFS(staticFS)
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if expectedToken != "" && r.Method == http.MethodGet && r.URL.Path == "/" {
				if qTok := strings.TrimSpace(r.URL.Query().Get("token")); qTok != "" && auth.ConstantTimeMatch(qTok, expectedToken) {
					setAuthCookie(w, r, expectedToken)
					http.Redirect(w, r, "/", http.StatusSeeOther)
					return
				}
			}
			fileServer.ServeHTTP(w, r)
		})
	}

	return mux
}

func extractRequestToken(r *http.Request) string {
	if hdr := strings.TrimSpace(r.Header.Get("Authorization")); len(hdr) > 7 && strings.EqualFold(hdr[:7], "Bearer ") {
		if tok := strings.TrimSpace(hdr[7:]); tok != "" {
			return tok
		}
	}
	if tok := strings.TrimSpace(r.Header.Get("X-AGY-Pulse-Token")); tok != "" {
		return tok
	}
	if c, err := r.Cookie(authCookieName); err == nil {
		if tok := strings.TrimSpace(c.Value); tok != "" {
			return tok
		}
	}
	if tok := strings.TrimSpace(r.URL.Query().Get("token")); tok != "" {
		return tok
	}
	return ""
}

func isAuthorized(r *http.Request, expected string) bool {
	if expected == "" {
		return true
	}
	return auth.ConstantTimeMatch(extractRequestToken(r), expected)
}

func setAuthCookie(w http.ResponseWriter, r *http.Request, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     authCookieName,
		Value:    token,
		Path:     "/",
		MaxAge:   30 * 24 * 3600,
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   r.TLS != nil,
	})
}

func clearAuthCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     authCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   r.TLS != nil,
	})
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
