package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"os"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/NuvioMedia/nuvio-usenet-engine/internal/engine"
)

// The /nzb routes of the Samsung and LG media service, answered by Nuvio Usenet
// Engine. The page uses the same client on every TV (js/core/usenet).

// A session left unused gives its memory back; a paused player opens it again.
const idleSession = 5 * time.Minute

type usenetOptions struct {
	CABundle  string `json:"caBundle"`
	CacheDir  string `json:"cacheDir"`
	MemoryMiB int64  `json:"memoryMiB"`
}

type createRequest struct {
	NZBURL          string            `json:"nzbUrl"`
	Servers         []string          `json:"servers"`
	Headers         map[string]string `json:"headers"`
	Season          int               `json:"season"`
	Episode         int               `json:"episode"`
	FileIdx         *int              `json:"fileIdx"`
	FileMustInclude string            `json:"fileMustInclude"`
	Config          *engine.Config    `json:"config"`
}

type providerCounts struct {
	Server   int     `json:"server"`
	Articles int64   `json:"articles"`
	Bytes    int64   `json:"bytes"`
	Missing  int64   `json:"missing"`
	Errors   int64   `json:"errors"`
	TTFBMs   float64 `json:"ttfbMs"`
}

type providerTotals struct {
	Server   string  `json:"server"`
	Articles int64   `json:"articles"`
	Bytes    int64   `json:"bytes"`
	Missing  int64   `json:"missing"`
	Errors   int64   `json:"errors"`
	TTFBMs   float64 `json:"ttfbMs"`
}

type playback struct {
	key     string
	request createRequest
	opening sync.Mutex

	// Guarded by usenetService.mu.
	id       string
	path     string
	used     time.Time
	readers  int
	reported map[int]providerCounts // Already handed to the page for this session.
	closed   map[int]providerCounts // Totals of this playback's earlier sessions.
}

type usenetService struct {
	base   string
	token  string // Path prefix of every route.
	secret string // Bearer token of the engine's own control API.
	engine *engine.Server
	roots  *x509.CertPool
	tuner  *tuner
	cancel context.CancelFunc

	mu        sync.Mutex
	playbacks map[string]*playback
	latest    *playback
	pending   []providerTotals
	stopOpen  context.CancelFunc
	openTurn  sync.Mutex
}

var (
	usenetMu sync.Mutex
	usenet   *usenetService
)

// startUsenet returns the base URL of the running service. A device waking from
// sleep can lose the listening socket: a service that stopped answering is replaced.
func startUsenet(options usenetOptions) (string, error) {
	usenetMu.Lock()
	defer usenetMu.Unlock()
	if usenet != nil {
		if usenet.answers() {
			return usenet.base, nil
		}
		usenet.cancel()
		usenet = nil
	}
	service, err := newUsenetService(options)
	if err != nil {
		return "", err
	}
	usenet = service
	return service.base, nil
}

func newUsenetService(options usenetOptions) (*usenetService, error) {
	roots, _ := x509.SystemCertPool()
	if roots == nil {
		roots = x509.NewCertPool()
	}
	if options.CABundle != "" {
		bundle, err := os.ReadFile(options.CABundle)
		if err != nil {
			return nil, err
		}
		roots.AppendCertsFromPEM(bundle)
	}
	debug.SetMemoryLimit(min(512, max(64, options.MemoryMiB)) << 20)
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	client := &http.Client{Timeout: 2 * time.Minute, Transport: &http.Transport{
		TLSClientConfig:       &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12},
		ResponseHeaderTimeout: 30 * time.Second, IdleConnTimeout: 60 * time.Second}}
	s := &usenetService{token: engine.RandomToken(), secret: engine.RandomToken(), roots: roots, cancel: cancel,
		tuner: newTuner(roots, client), playbacks: map[string]*playback{}}
	s.base = "http://" + listener.Addr().String() + "/" + s.token
	s.engine = engine.NewServer(ctx, s.secret, roots, client)
	s.engine.SetNZBCacheDir(options.CacheDir)
	server := &http.Server{Handler: s, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 60 * time.Second,
		MaxHeaderBytes: 32 << 10, BaseContext: func(net.Listener) context.Context { return ctx }}
	go func() {
		<-ctx.Done()
		server.Close()
		s.tuner.stop()
		s.engine.Close()
	}()
	go server.Serve(listener)
	go s.closeIdle(ctx)
	return s, nil
}

func (s *usenetService) answers() bool {
	client := http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	response, err := client.Get(s.base + "/health")
	if err != nil {
		return false
	}
	response.Body.Close()
	return response.StatusCode == http.StatusOK
}

func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(value)
}

func (s *usenetService) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// The page has no origin of its own; the unguessable prefix is what admits it.
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Headers", "*")
	w.Header().Set("Access-Control-Expose-Headers", "*")
	w.Header().Set("Cache-Control", "no-store")
	route, ok := strings.CutPrefix(r.URL.Path, "/"+s.token)
	if !ok {
		http.NotFound(w, r)
		return
	}
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	switch route {
	case "/health":
		writeJSON(w, map[string]bool{"ready": true})
	case "/nzb/create":
		s.create(w, r)
	case "/nzb/stream":
		s.stream(w, r)
	case "/nzb/provider-stats":
		writeJSON(w, map[string]any{"sessions": s.drainStats()})
	case "/nzb/provider-live":
		writeJSON(w, map[string]any{"providers": s.liveStats(), "rssBytes": engineMemory()})
	case "/nzb/provider-test":
		var provider provider
		if !readRequest(w, r, &provider) {
			return
		}
		writeJSON(w, map[string]string{"result": testProvider(r.Context(), provider, s.roots)})
	case "/nzb/provider-tune/start":
		var request tuneRequest
		if !readRequest(w, r, &request) {
			return
		}
		writeJSON(w, s.tuner.start(request))
	case "/nzb/provider-tune/status":
		writeJSON(w, s.tuner.status())
	case "/nzb/provider-tune/stop":
		s.tuner.stop()
		writeJSON(w, map[string]bool{"ok": true})
	default:
		http.NotFound(w, r)
	}
}

func readRequest(w http.ResponseWriter, r *http.Request, into any) bool {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return false
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(into); err != nil {
		http.Error(w, "Invalid request", http.StatusBadRequest)
		return false
	}
	return true
}

type openError struct {
	message string
	status  int
}

func (e *openError) Error() string { return e.message }

func (s *usenetService) create(w http.ResponseWriter, r *http.Request) {
	var request createRequest
	if !readRequest(w, r, &request) {
		return
	}
	p := &playback{key: engine.RandomToken(), request: request, closed: map[int]providerCounts{}}
	// Another choice replaces an open still in progress, as it does on Android.
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	s.mu.Lock()
	if s.stopOpen != nil {
		s.stopOpen()
	}
	s.stopOpen = cancel
	previous := s.latest
	s.mu.Unlock()
	if err := s.open(ctx, p, previous); err != nil {
		status := http.StatusBadGateway
		var failure *openError
		if errors.As(err, &failure) {
			status = failure.status
		}
		http.Error(w, err.Error(), status)
		return
	}
	s.mu.Lock()
	s.playbacks[p.key] = p
	s.latest = p
	// One earlier playback can still be on screen. Older ones are gone for good.
	for key, other := range s.playbacks {
		if other != p && other != previous {
			delete(s.playbacks, key)
		}
	}
	s.mu.Unlock()
	writeJSON(w, map[string]string{"key": p.key})
}

// open starts the engine session of a playback. The engine keeps two sessions:
// this one and that of the playback still on screen.
func (s *usenetService) open(ctx context.Context, p, keep *playback) error {
	s.openTurn.Lock()
	defer s.openTurn.Unlock()
	if ctx.Err() != nil {
		return errors.New("replaced by another source")
	}
	s.collectStats()
	keepID := ""
	s.mu.Lock()
	if keep != nil {
		keepID = keep.id
	}
	for _, other := range s.playbacks {
		if other.id != "" && other.id != keepID {
			other.end() // The engine drops it now.
		}
	}
	s.mu.Unlock()
	config := engine.Config{FastMKVStartup: true, FastNZBFetch: true, CacheNZB: true}
	if p.request.Config != nil {
		config = *p.request.Config
	}
	body, err := json.Marshal(map[string]any{
		"keepSessionId": keepID, "nzbUrl": p.request.NZBURL, "servers": p.request.Servers, "headers": p.request.Headers,
		"season": p.request.Season, "episode": p.request.Episode, "fileIdx": p.request.FileIdx,
		"fileMustInclude": p.request.FileMustInclude, "config": config, "cacheScope": "vega"})
	if err != nil {
		return err
	}
	answer := s.control(ctx, http.MethodPost, "/sessions", body)
	if answer.status != http.StatusOK {
		s.addPending(p, answer.header.Get("X-Usenet-Providers"))
		message := strings.TrimSpace(answer.body.String())
		if message == "" {
			message = "Usenet stream could not be opened"
		}
		// The page recognises an incomplete release by this word.
		if answer.header.Get("X-Usenet-Failure") == "missing-article" && !strings.Contains(strings.ToLower(message), "missing") {
			message = "Missing articles: " + message
		}
		return &openError{message, answer.status}
	}
	var session struct{ ID, Path string }
	if err := json.Unmarshal(answer.body.Bytes(), &session); err != nil {
		return err
	}
	s.mu.Lock()
	p.id, p.path, p.used, p.reported = session.ID, session.Path, time.Now(), map[int]providerCounts{}
	s.mu.Unlock()
	return nil
}

func (s *usenetService) stream(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	p := s.playbacks[r.URL.Query().Get("key")]
	s.mu.Unlock()
	if p == nil {
		http.NotFound(w, r)
		return
	}
	path, err := s.acquire(r.Context(), p)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	defer s.release(p)
	target, err := url.Parse(path)
	if err != nil {
		http.Error(w, "Invalid stream path", http.StatusInternalServerError)
		return
	}
	request := r.Clone(r.Context())
	request.URL = target
	s.engine.ServeHTTP(w, request)
}

// acquire counts a reader, opening the session again if it was closed meanwhile.
func (s *usenetService) acquire(ctx context.Context, p *playback) (string, error) {
	p.opening.Lock()
	defer p.opening.Unlock()
	s.mu.Lock()
	if p.id != "" {
		defer s.mu.Unlock()
		p.readers++
		p.used = time.Now()
		return p.path, nil
	}
	keep := s.latest
	s.mu.Unlock()
	if keep == p {
		keep = nil
	}
	if err := s.open(ctx, p, keep); err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	p.readers++
	return p.path, nil
}

func (s *usenetService) release(p *playback) {
	s.mu.Lock()
	p.readers--
	p.used = time.Now()
	s.mu.Unlock()
}

// end forgets the session and keeps its totals.
func (p *playback) end() {
	for server, counts := range p.reported {
		p.closed[server] = add(p.closed[server], counts)
	}
	p.id, p.reported = "", nil
}

func (s *usenetService) closeIdle(ctx context.Context) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.closeUnused(idleSession)
		}
	}
}

func (s *usenetService) closeUnused(limit time.Duration) {
	s.openTurn.Lock()
	defer s.openTurn.Unlock()
	s.collectStats()
	s.mu.Lock()
	var unused []string
	for _, p := range s.playbacks {
		if p.id != "" && p.readers == 0 && time.Since(p.used) >= limit {
			unused = append(unused, p.id)
			p.end()
		}
	}
	s.mu.Unlock()
	for _, id := range unused {
		s.control(context.Background(), http.MethodDelete, "/sessions/"+id, nil)
	}
}

type controlAnswer struct {
	status int
	header http.Header
	body   bytes.Buffer
}

func (a *controlAnswer) Header() http.Header { return a.header }
func (a *controlAnswer) WriteHeader(status int) {
	if a.status == 0 {
		a.status = status
	}
}
func (a *controlAnswer) Write(data []byte) (int, error) {
	a.WriteHeader(http.StatusOK)
	return a.body.Write(data)
}

func (s *usenetService) control(ctx context.Context, method, path string, body []byte) *controlAnswer {
	answer := &controlAnswer{header: http.Header{}}
	request, err := http.NewRequestWithContext(ctx, method, path, bytes.NewReader(body))
	if err != nil {
		answer.status = http.StatusInternalServerError
		return answer
	}
	request.Header.Set("Authorization", "Bearer "+s.secret)
	s.engine.ServeHTTP(answer, request)
	if answer.status == 0 {
		answer.status = http.StatusBadGateway // The open was cancelled.
	}
	return answer
}

func add(a, b providerCounts) providerCounts {
	a.Articles += b.Articles
	a.Bytes += b.Bytes
	a.Missing += b.Missing
	a.Errors += b.Errors
	if b.TTFBMs > 0 {
		a.TTFBMs = b.TTFBMs
	}
	return a
}

// account names a provider the way the TV services do, without its password.
func account(server string) string {
	u, err := url.Parse(server)
	if err != nil || u.Hostname() == "" {
		return ""
	}
	port := u.Port()
	if port == "" {
		port = map[string]string{"nntp": "119", "nntps": "563"}[u.Scheme]
	}
	user := ""
	if name := u.User.Username(); name != "" {
		user = strings.ReplaceAll(url.QueryEscape(name), "+", "%20") + "@"
	}
	return u.Scheme + "://" + user + net.JoinHostPort(u.Hostname(), port)
}

func (p *playback) totals(server int, counts providerCounts) providerTotals {
	name := ""
	if server >= 0 && server < len(p.request.Servers) {
		name = account(p.request.Servers[server])
	}
	return providerTotals{name, counts.Articles, counts.Bytes, counts.Missing, counts.Errors, counts.TTFBMs}
}

func (s *usenetService) addPending(p *playback, encoded string) {
	var report struct{ Providers []providerCounts }
	if json.Unmarshal([]byte(encoded), &report) != nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, counts := range report.Providers {
		s.pending = append(s.pending, p.totals(counts.Server, counts))
	}
}

// collectStats moves what the sessions did since the last call to pending.
func (s *usenetService) collectStats() {
	s.mu.Lock()
	open := map[string]*playback{}
	for _, p := range s.playbacks {
		if p.id != "" {
			open[p.id] = p
		}
	}
	s.mu.Unlock()
	for id, p := range open {
		answer := s.control(context.Background(), http.MethodGet, "/sessions/"+id+"/diagnostics", nil)
		var report struct{ Providers []providerCounts }
		if answer.status != http.StatusOK || json.Unmarshal(answer.body.Bytes(), &report) != nil {
			continue
		}
		s.mu.Lock()
		if p.id == id {
			for _, now := range report.Providers {
				before := p.reported[now.Server]
				change := providerCounts{now.Server, now.Articles - before.Articles, now.Bytes - before.Bytes,
					now.Missing - before.Missing, now.Errors - before.Errors, now.TTFBMs}
				if change.Articles+change.Missing+change.Errors > 0 {
					s.pending = append(s.pending, p.totals(now.Server, change))
				}
				p.reported[now.Server] = now
			}
		}
		s.mu.Unlock()
	}
}

func (s *usenetService) drainStats() []providerTotals {
	s.collectStats()
	s.mu.Lock()
	defer s.mu.Unlock()
	drained := s.pending
	s.pending = nil
	if drained == nil {
		drained = []providerTotals{}
	}
	return drained
}

// liveStats returns the running totals of the latest playback.
func (s *usenetService) liveStats() []providerTotals {
	s.collectStats()
	s.mu.Lock()
	defer s.mu.Unlock()
	totals := []providerTotals{}
	if s.latest == nil {
		return totals
	}
	for server := range s.latest.request.Servers {
		counts := add(s.latest.closed[server], s.latest.reported[server])
		if counts.Articles+counts.Missing+counts.Errors > 0 {
			totals = append(totals, s.latest.totals(server, counts))
		}
	}
	return totals
}

// engineMemory is the resident memory of the app, which the engine is part of.
func engineMemory() int64 {
	data, err := os.ReadFile("/proc/self/statm")
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(data))
	if len(fields) < 2 {
		return 0
	}
	pages, _ := strconv.ParseInt(fields[1], 10, 64)
	return pages * int64(os.Getpagesize())
}
