package main

import (
	"context"
	"crypto/x509"
	"errors"
	"io"
	"math/rand/v2"
	"net/http"
	"net/netip"
	"regexp"
	"slices"
	"sync"
	"sync/atomic"
	"time"
)

// Port of services/tizen/runtime/usenet-provider-tune.cjs, itself Android TV's
// NntpProviderTuner: finds the account's real connection limit, then the port
// and the connection allowance that download the SABnzbd test NZB fastest.
// Keep the plan and its numbers in step with that file.

const (
	testNZB       = "https://sabnzbd.org/tests/test_download_1GB.nzb"
	maxTestNZB    = 4 << 20
	minArticles   = 50
	missingSample = 10
	probeCap      = 100
	maxProbe      = 200
	probeBatch    = 8
	portProbe     = 8
	goodEnough    = 0.95
	portWin       = 1.1
	gain          = 1.03
)

var connectionSteps = []int{4, 8, 12, 16, 24, 32, 48, 64, 80, 100, 128, 160, 200}

// Tests shorten these.
type tuneTiming struct {
	step, settle, warmup, minStep, poll, signOut, minDrain, maxDrain, idle time.Duration
	maxStepBytes                                                           int64
}

var tvTiming = tuneTiming{step: 8 * time.Second, settle: 2500 * time.Millisecond, warmup: 1500 * time.Millisecond,
	minStep: 3 * time.Second, poll: 100 * time.Millisecond, signOut: 2 * time.Second, minDrain: 3 * time.Second,
	maxDrain: 15 * time.Second, idle: 15 * time.Second, maxStepBytes: 250 << 20}

type tuneRequest struct {
	provider
	Connections int `json:"connections"`
	Pipeline    int `json:"pipeline"`
}

type tuneReading struct {
	Port        int     `json:"port"`
	TLS         bool    `json:"tls"`
	Connections int     `json:"connections"`
	Mbps        float64 `json:"mbps"`
}

type tuneProgress struct {
	Phase       string        `json:"phase"`
	Connections int           `json:"connections"`
	Port        int           `json:"port"`
	TLS         bool          `json:"tls"`
	Readings    []tuneReading `json:"readings"`
}

type tuneResult struct {
	Limit              *int          `json:"limit"`
	Tried              int           `json:"tried"`
	Port               int           `json:"port"`
	TLS                bool          `json:"tls"`
	Connections        int           `json:"connections"`
	FastestConnections int           `json:"fastestConnections"`
	Mbps               float64       `json:"mbps"`
	Readings           []tuneReading `json:"readings"`
	DownloadedBytes    int64         `json:"downloadedBytes"`
}

type tuneOutcome struct {
	OK      bool        `json:"ok"`
	Reason  string      `json:"reason,omitempty"`
	Connect string      `json:"connect,omitempty"`
	Result  *tuneResult `json:"result,omitempty"`
}

type tuneStatus struct {
	Running  bool          `json:"running"`
	Stopped  bool          `json:"stopped"`
	Progress *tuneProgress `json:"progress"`
	Outcome  *tuneOutcome  `json:"outcome"`
}

type tuneFailure struct{ reason, connect string }

func (e tuneFailure) Error() string { return e.reason }

type tuner struct {
	roots  *x509.CertPool
	client *http.Client
	timing tuneTiming
	nzb    string

	mu     sync.Mutex
	state  tuneStatus
	cancel context.CancelFunc
	run    int
}

func newTuner(roots *x509.CertPool, client *http.Client) *tuner {
	return &tuner{roots: roots, client: client, timing: tvTiming, nzb: testNZB}
}

func (t *tuner) status() tuneStatus {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.state
}

func (t *tuner) stop() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.cancel == nil {
		return
	}
	t.cancel()
	t.cancel = nil
	t.run++
	t.state = tuneStatus{Stopped: true}
}

func (t *tuner) start(request tuneRequest) map[string]any {
	if !request.valid() {
		return map[string]any{"ok": false, "error": "invalid"}
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.state.Running {
		return map[string]any{"ok": true, "alreadyRunning": true}
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.run++
	run := &tuneRun{tuner: t, id: t.run, provider: request.provider, allowance: max(1, request.Connections),
		pipeline: min(16, max(1, request.Pipeline)), timing: t.timing, readings: []tuneReading{}}
	run.next.Store(rand.Int64N(1_000_000))
	t.cancel = cancel
	t.state = tuneStatus{Running: true, Progress: &tuneProgress{Phase: "limit", Port: request.Port, TLS: request.secure(), Readings: []tuneReading{}}}
	go func() {
		defer cancel()
		result, err := run.execute(ctx)
		outcome := &tuneOutcome{OK: true, Result: result}
		if err != nil {
			failure := tuneFailure{"connect", resultOf(err)}
			errors.As(err, &failure)
			outcome = &tuneOutcome{Reason: failure.reason, Connect: failure.connect}
		}
		t.mu.Lock()
		defer t.mu.Unlock()
		if t.run == run.id {
			t.state = tuneStatus{Outcome: outcome}
			t.cancel = nil
		}
	}()
	return map[string]any{"ok": true}
}

type tuneRun struct {
	tuner      *tuner
	id         int
	provider   provider
	allowance  int
	pipeline   int
	timing     tuneTiming
	addresses  []netip.Addr
	articles   []string
	readings   []tuneReading
	next       atomic.Int64
	downloaded int64
}

func (r *tuneRun) progress(phase string, connections, port int, secure bool) {
	r.tuner.mu.Lock()
	defer r.tuner.mu.Unlock()
	if r.tuner.run == r.id {
		r.tuner.state.Progress = &tuneProgress{phase, connections, port, secure, slices.Clone(r.readings)}
	}
}

func sleep(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(max(0, d))
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

type opened struct {
	session *nntpSession
	err     error
}

func (r *tuneRun) open(ctx context.Context, p provider, count int) []opened {
	results := make([]opened, count)
	var group sync.WaitGroup
	for i := range results {
		group.Go(func() {
			results[i].session, results[i].err = openSession(ctx, p, r.addresses, r.tuner.roots, r.timing.idle)
		})
	}
	group.Wait()
	return results
}

func (r *tuneRun) signOut(sessions []*nntpSession) {
	var group sync.WaitGroup
	for _, session := range sessions {
		group.Go(func() {
			session.conn.SetWriteDeadline(time.Now().Add(r.timing.signOut))
			timer := time.AfterFunc(r.timing.signOut, func() { session.conn.Close() })
			defer timer.Stop()
			if session.send("QUIT") == nil {
				session.code()
			}
			session.close()
		})
	}
	group.Wait()
}

func usableConnections(limit *int, tried int) int {
	if limit == nil {
		return tried
	}
	return max(1, *limit-max(1, *limit/10))
}

func ladder(usable int) []int {
	var out []int
	for _, step := range connectionSteps {
		if step < usable {
			out = append(out, step)
		}
	}
	return append(out, usable)
}

type endpoint struct {
	port   int
	secure bool
}

func candidatePorts(p provider) []endpoint {
	out := []endpoint{{p.Port, p.secure()}}
	extras := []endpoint{{119, false}}
	if p.secure() {
		extras = []endpoint{{563, true}, {443, true}}
	}
	for _, extra := range extras {
		if !slices.Contains(out, extra) {
			out = append(out, extra)
		}
	}
	return out
}

func averageSpeeds(readings []tuneReading) map[int]float64 {
	sums, counts := map[int]float64{}, map[int]int{}
	for _, reading := range readings {
		sums[reading.Connections] += reading.Mbps
		counts[reading.Connections]++
	}
	for connections := range sums {
		sums[connections] /= float64(counts[connections])
	}
	return sums
}

// fastestConnections is the smallest count close to the best speed, or 0.
func fastestConnections(readings []tuneReading) int {
	speeds := averageSpeeds(readings)
	best, fastest := 0.0, 0
	for _, speed := range speeds {
		best = max(best, speed)
	}
	if best <= 0 {
		return 0
	}
	for connections, speed := range speeds {
		if speed >= best*goodEnough && (fastest == 0 || connections < fastest) {
			fastest = connections
		}
	}
	return fastest
}

func recommend(current, fastest int, limit *int, tried int, initial, repeats map[int]float64) int {
	faster := func(speeds map[int]float64) bool {
		now, known := speeds[current]
		best, measured := speeds[fastest]
		return known && measured && now < best*goodEnough
	}
	wanted := current
	if fastest > current && faster(initial) && faster(repeats) {
		wanted = fastest
	}
	if limit == nil {
		return wanted
	}
	return min(wanted, usableConnections(limit, tried))
}

func stopRising(speeds []float64) bool {
	noGain := func(i int) bool { return speeds[i] < max(0, slices.Max(speeds[:i]))*gain }
	return len(speeds) >= 3 && noGain(len(speeds)-1) && noGain(len(speeds)-2)
}

func (t tuneTiming) drain(connections, pipeline int, bodyBytes, bytesPerSecond float64) time.Duration {
	if bodyBytes <= 0 || bytesPerSecond <= 0 {
		return t.minDrain
	}
	expected := float64(connections*pipeline) * bodyBytes / bytesPerSecond
	return max(t.minDrain, min(t.maxDrain, time.Duration(2*expected*float64(time.Second))))
}

var segment = regexp.MustCompile(`<segment\b[^>]*>\s*<?([^<>\s]+?)>?\s*</segment>`)

func messageIDs(nzb []byte) []string {
	var out []string
	for _, match := range segment.FindAllSubmatch(nzb, -1) {
		out = append(out, string(match[1]))
	}
	return out
}

func (r *tuneRun) testArticles(ctx context.Context) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, r.tuner.nzb, nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("User-Agent", "NuvioTV/1.0")
	response, err := r.tuner.client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode > 299 {
		return nil, errors.New("test nzb " + response.Status)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, maxTestNZB+1))
	if err != nil {
		return nil, err
	}
	ids := messageIDs(data)
	if len(data) > maxTestNZB || len(ids) < minArticles {
		return nil, errors.New("unusable test nzb")
	}
	return ids, nil
}

type tuneCounts struct {
	received, bodies, answered, missing atomic.Int64
	ending                              atomic.Bool
}

// download keeps the pipeline of one connection full until counts.ending.
func (r *tuneRun) download(session *nntpSession, counts *tuneCounts) {
	quitting := false
	request := func() {
		if !counts.ending.Load() {
			id := r.articles[int(r.next.Add(1)-1)%len(r.articles)]
			session.send("BODY <" + id + ">")
		} else if !quitting {
			quitting = true
			session.send("QUIT")
		}
	}
	for range r.pipeline {
		request()
	}
	for {
		code, err := session.code()
		if err != nil {
			return
		}
		switch code {
		case "222":
			counts.answered.Add(1)
			size, err := session.skipBody()
			if err != nil {
				return
			}
			counts.received.Add(size)
			counts.bodies.Add(1)
		case "430", "423":
			counts.answered.Add(1)
			counts.missing.Add(1)
		default:
			return
		}
		request()
	}
}

// measure returns the speed of one setting, or why there is none.
func (r *tuneRun) measure(ctx context.Context, phase string, at endpoint, connections int) (*tuneReading, string, error) {
	r.progress(phase, connections, at.port, at.secure)
	target := r.provider
	target.Port, target.TLS = at.port, &at.secure
	var sessions []*nntpSession
	for _, result := range r.open(ctx, target, connections) {
		if result.session != nil {
			sessions = append(sessions, result.session)
		}
	}
	if len(sessions) == 0 {
		return nil, "connect", sleep(ctx, r.timing.settle)
	}
	counts := &tuneCounts{}
	finished := make(chan struct{})
	var group sync.WaitGroup
	for _, session := range sessions {
		group.Go(func() { r.download(session, counts) })
	}
	go func() { group.Wait(); close(finished) }()
	defer func() {
		for _, session := range sessions {
			session.close()
		}
	}()
	if err := sleep(ctx, r.timing.warmup); err != nil {
		return nil, "", err
	}
	before, started := counts.received.Load(), time.Now()
	for done := false; !done; {
		select {
		case <-finished:
			done = true
		default:
			if err := sleep(ctx, r.timing.poll); err != nil {
				return nil, "", err
			}
			elapsed := time.Since(started)
			done = elapsed >= r.timing.step || elapsed >= r.timing.minStep && counts.received.Load()-before >= r.timing.maxStepBytes
		}
	}
	seconds := time.Since(started).Seconds()
	bytes := counts.received.Load() - before
	r.downloaded += counts.received.Load()
	var reading *tuneReading
	failure := ""
	switch {
	case counts.answered.Load() >= missingSample && counts.missing.Load()*2 > counts.answered.Load():
		failure = "missing_articles"
	case bytes <= 0:
		failure = "too_slow"
	default:
		reading = &tuneReading{at.port, at.secure, len(sessions), float64(bytes) * 8 / 1e6 / seconds}
		r.readings = append(r.readings, *reading)
		r.progress(phase, connections, at.port, at.secure)
	}
	// Let the provider see the connections close before the next step counts them.
	counts.ending.Store(true)
	closing := time.Now()
	body := float64(counts.received.Load()) / float64(max(1, counts.bodies.Load()))
	timer := time.NewTimer(r.timing.drain(len(sessions), r.pipeline, body, float64(bytes)/seconds))
	defer timer.Stop()
	rest := r.timing.settle
	select {
	case <-ctx.Done():
		return nil, "", ctx.Err()
	case <-finished:
		rest -= time.Since(closing)
	case <-timer.C:
	}
	for _, session := range sessions {
		session.close()
	}
	return reading, failure, sleep(ctx, rest)
}

// connectionLimit opens connections until the provider refuses one more.
func (r *tuneRun) connectionLimit(ctx context.Context) (limit *int, tried int, err error) {
	var held []*nntpSession
	defer func() { r.signOut(held) }()
	most := min(maxProbe, max(probeCap, r.allowance))
	for len(held) < most {
		r.progress("limit", len(held), r.provider.Port, r.provider.secure())
		var failed error
		refused := false
		for _, result := range r.open(ctx, r.provider, min(probeBatch, most-len(held))) {
			if result.session != nil {
				held = append(held, result.session)
				continue
			}
			if failed == nil {
				failed = result.err
			}
			refused = refused || resultOf(result.err) == "refused"
		}
		if ctx.Err() != nil {
			return nil, 0, ctx.Err()
		}
		if failed == nil {
			continue
		}
		if len(held) == 0 {
			return nil, 0, failed
		}
		again := r.open(ctx, r.provider, 1)[0]
		if again.session != nil {
			held = append(held, again.session)
			continue
		}
		if refused && resultOf(again.err) == "refused" {
			count := len(held)
			return &count, count + 1, nil
		}
		break
	}
	return nil, len(held), nil
}

func (r *tuneRun) choosePort(ctx context.Context, usable int) (endpoint, error) {
	last := "too_slow"
	for _, candidate := range candidatePorts(r.provider) {
		reading, failure, err := r.measure(ctx, "port", candidate, min(portProbe, usable))
		if err != nil {
			return endpoint{}, err
		}
		if reading == nil {
			last = failure
			if failure == "missing_articles" {
				return endpoint{}, tuneFailure{reason: failure}
			}
		}
	}
	if len(r.readings) == 0 {
		return endpoint{}, tuneFailure{reason: last}
	}
	// A port that opened fewer connections is compared at the same number.
	working := slices.Clone(r.readings)
	count := slices.MinFunc(working, func(a, b tuneReading) int { return a.Connections - b.Connections }).Connections
	current := endpoint{r.provider.Port, r.provider.secure()}
	var now, best *tuneReading
	currentWorks := false
	for _, reading := range working {
		at := endpoint{reading.Port, reading.TLS}
		currentWorks = currentWorks || at == current
		same := &reading
		if reading.Connections != count {
			again, _, err := r.measure(ctx, "port", at, count)
			if err != nil {
				return endpoint{}, err
			}
			if again == nil || again.Connections != count {
				continue
			}
			same = again
		}
		if at == current {
			now = same
		}
		if best == nil || same.Mbps > best.Mbps {
			best = same
		}
	}
	switch {
	case now == nil && currentWorks:
		return current, nil
	case best == nil:
		return endpoint{}, tuneFailure{reason: last}
	case now != nil && best.Mbps < now.Mbps*portWin:
		return current, nil
	}
	return endpoint{best.Port, best.TLS}, nil
}

func (r *tuneRun) at(where endpoint) []tuneReading {
	var out []tuneReading
	for _, reading := range r.readings {
		if reading.Port == where.port && reading.TLS == where.secure {
			out = append(out, reading)
		}
	}
	return out
}

func (r *tuneRun) execute(ctx context.Context) (*tuneResult, error) {
	articles := make(chan []string, 1)
	go func() {
		ids, _ := r.testArticles(ctx)
		articles <- ids
	}()
	var err error
	if r.addresses, err = resolveProvider(ctx, r.provider); err != nil {
		return nil, err
	}
	limit, tried, err := r.connectionLimit(ctx)
	if err != nil {
		return nil, err
	}
	if err := sleep(ctx, r.timing.settle); err != nil {
		return nil, err
	}
	if r.articles = <-articles; r.articles == nil {
		return nil, tuneFailure{reason: "test_data"}
	}
	usable := usableConnections(limit, tried)
	where, err := r.choosePort(ctx, usable)
	if err != nil {
		return nil, err
	}
	var rising []float64
	for _, connections := range ladder(usable) {
		reading, failure, err := r.measure(ctx, "connections", where, connections)
		if err != nil {
			return nil, err
		}
		speed := 0.0
		if reading != nil {
			speed = reading.Mbps
		}
		rising = append(rising, speed)
		if failure == "connect" || stopRising(rising) {
			break
		}
	}
	measured := slices.ContainsFunc(r.at(where), func(reading tuneReading) bool { return reading.Connections == r.allowance })
	if r.allowance <= usable && !measured {
		if _, _, err := r.measure(ctx, "connections", where, r.allowance); err != nil {
			return nil, err
		}
	}
	initial := averageSpeeds(r.at(where))
	candidate := fastestConnections(r.at(where))
	if candidate == 0 {
		return nil, tuneFailure{reason: "too_slow"}
	}
	// More connections are only advised when a second round agrees.
	repeats := map[int]float64{}
	if _, known := initial[r.allowance]; known && candidate > r.allowance {
		for _, connections := range []int{r.allowance, candidate} {
			reading, _, err := r.measure(ctx, "connections", where, connections)
			if err != nil {
				return nil, err
			}
			if reading != nil && reading.Connections == connections {
				repeats[connections] = reading.Mbps
			}
		}
	}
	fastest := fastestConnections(r.at(where))
	speeds := averageSpeeds(r.at(where))
	recommended := recommend(r.allowance, fastest, limit, tried, initial, repeats)
	mbps, known := speeds[recommended]
	if !known {
		for connections, speed := range speeds {
			if connections <= recommended {
				mbps = max(mbps, speed)
			}
		}
		if mbps == 0 {
			mbps = speeds[fastest]
		}
	}
	return &tuneResult{limit, tried, where.port, where.secure, recommended, fastest, mbps, r.readings, r.downloaded}, nil
}
