package main

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const articleSize = 100_000

// nntpServer serves the articles of one file and admits a number of connections.
type nntpServer struct {
	listener net.Listener
	articles map[string][]byte
	limit    int32
	open     atomic.Int32
	bodies   atomic.Int32
}

func yenc(name string, part, parts, offset, size int, data []byte) []byte {
	var out bytes.Buffer
	fmt.Fprintf(&out, "=ybegin part=%d total=%d line=128 size=%d name=%s\r\n=ypart begin=%d end=%d\r\n", part, parts, size, name, offset+1, offset+len(data))
	column := 0
	for _, value := range data {
		value += 42
		if value == 0 || value == '\n' || value == '\r' || value == '=' || value == '.' && column == 0 {
			out.WriteByte('=')
			value += 64
			column++
		}
		out.WriteByte(value)
		if column++; column >= 128 {
			out.WriteString("\r\n")
			column = 0
		}
	}
	fmt.Fprintf(&out, "\r\n=yend size=%d part=%d pcrc32=%08x\r\n", len(data), part, crc32.ChecksumIEEE(data))
	return out.Bytes()
}

func startNNTP(t *testing.T, articles map[string][]byte, limit int) *nntpServer {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s := &nntpServer{listener: listener, articles: articles, limit: int32(limit)}
	t.Cleanup(func() { listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go s.serve(conn)
		}
	}()
	return s
}

func (s *nntpServer) port() int { return s.listener.Addr().(*net.TCPAddr).Port }

func (s *nntpServer) serve(conn net.Conn) {
	defer conn.Close()
	defer s.open.Add(-1)
	if s.open.Add(1) > s.limit {
		io.WriteString(conn, "502 too many connections\r\n")
		return
	}
	io.WriteString(conn, "200 ready\r\n")
	lines := bufio.NewScanner(conn)
	for lines.Scan() {
		command, value, _ := strings.Cut(lines.Text(), " ")
		switch command {
		case "AUTHINFO":
			if value == "USER me" {
				io.WriteString(conn, "381 password\r\n")
			} else if value == "PASS secret" {
				io.WriteString(conn, "281 welcome\r\n")
			} else {
				io.WriteString(conn, "481 no\r\n")
			}
		case "BODY":
			body := s.articles[strings.Trim(value, "<>")]
			if body == nil {
				io.WriteString(conn, "430 no such article\r\n")
				continue
			}
			s.bodies.Add(1)
			fmt.Fprintf(conn, "222 0 %s\r\n%s.\r\n", value, body)
		case "QUIT":
			io.WriteString(conn, "205 bye\r\n")
			return
		default:
			io.WriteString(conn, "500 what\r\n")
		}
	}
}

// release posts data as one MKV file and returns its NZB.
func release(name string, data []byte) (string, map[string][]byte) {
	articles := map[string][]byte{}
	parts := (len(data) + articleSize - 1) / articleSize
	var segments strings.Builder
	for part := 1; part <= parts; part++ {
		offset := (part - 1) * articleSize
		id := fmt.Sprintf("%s-%d@test", strings.ReplaceAll(name, " ", "-"), part)
		body := yenc(name, part, parts, offset, len(data), data[offset:min(len(data), offset+articleSize)])
		articles[id] = body
		fmt.Fprintf(&segments, `<segment bytes="%d" number="%d">%s</segment>`, len(body), part, id)
	}
	return fmt.Sprintf(`<?xml version="1.0"?><nzb xmlns="http://www.newzbin.com/DTD/2003/nzb"><file poster="p" date="1700000000" subject="&quot;%s&quot; yEnc (1/%d)"><groups><group>a.b</group></groups><segments>%s</segments></file></nzb>`, name, parts, segments.String()), articles
}

func video() []byte {
	data := make([]byte, 2_345_678)
	random := rand.NewChaCha8([32]byte{1})
	random.Read(data)
	copy(data, "\x1a\x45\xdf\xa3")
	return data
}

func startService(t *testing.T) *usenetService {
	t.Helper()
	s, err := newUsenetService(usenetOptions{CacheDir: t.TempDir(), MemoryMiB: 96})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.cancel)
	return s
}

func post(t *testing.T, address string, body any) (int, string) {
	t.Helper()
	data, _ := json.Marshal(body)
	response, err := http.Post(address, "application/json", bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	text, _ := io.ReadAll(response.Body)
	return response.StatusCode, string(text)
}

func get(t *testing.T, address, byteRange string) (int, []byte) {
	t.Helper()
	request, _ := http.NewRequest(http.MethodGet, address, nil)
	if byteRange != "" {
		request.Header.Set("Range", byteRange)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	data, _ := io.ReadAll(response.Body)
	return response.StatusCode, data
}

func TestPlaysAReleaseThroughTheRoutesOfTheOtherTVs(t *testing.T) {
	data := video()
	nzb, articles := release("Film 2020.mkv", data)
	broken, _ := release("Gone 2020.mkv", data)
	news := startNNTP(t, articles, 20)
	files := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") != "Agent" {
			http.Error(w, "agent", http.StatusForbidden)
		} else if r.URL.Path == "/broken" {
			io.WriteString(w, broken)
		} else {
			io.WriteString(w, nzb)
		}
	}))
	defer files.Close()
	s := startService(t)
	server := fmt.Sprintf("nntp://me:secret@127.0.0.1:%d/4?priority=0", news.port())
	open := func(path string) (int, string) {
		return post(t, s.base+"/nzb/create", map[string]any{"servers": []string{server}, "nzbUrl": files.URL + path,
			"headers": map[string]string{"User-Agent": "Agent"},
			"config":  map[string]any{"profile": "low-memory", "cacheNzb": true, "allowPrivateNetwork": true}})
	}
	status, body := open("/film")
	var created struct{ Key string }
	if json.Unmarshal([]byte(body), &created); status != http.StatusOK || created.Key == "" {
		t.Fatalf("create = %d %s", status, body)
	}
	stream := s.base + "/nzb/stream?key=" + url.QueryEscape(created.Key)
	if status, part := get(t, stream, "bytes=1234567-1334566"); status != http.StatusPartialContent || !bytes.Equal(part, data[1234567:1334567]) {
		t.Fatalf("range = %d, %d bytes", status, len(part))
	}

	// Live totals keep growing; drained ones are handed over once.
	read := func(route, field string) []providerTotals {
		_, text := get(t, s.base+route, "")
		answer := map[string]json.RawMessage{}
		json.Unmarshal(text, &answer)
		var totals []providerTotals
		json.Unmarshal(answer[field], &totals)
		return totals
	}
	name := fmt.Sprintf("nntp://me@127.0.0.1:%d", news.port())
	live := read("/nzb/provider-live", "providers")
	if len(live) != 1 || live[0].Server != name || live[0].Articles == 0 || live[0].Bytes == 0 {
		t.Fatalf("live = %+v", live)
	}
	if drained := read("/nzb/provider-stats", "sessions"); len(drained) == 0 || drained[0].Server != name {
		t.Fatalf("drained = %+v", drained)
	}
	if again := read("/nzb/provider-stats", "sessions"); len(again) != 0 {
		t.Fatalf("drained twice = %+v", again)
	}

	// A player paused for a long time finds its stream again.
	s.closeUnused(0)
	if s.latest.id != "" {
		t.Fatal("the unused session is still open")
	}
	if status, whole := get(t, stream, ""); status != http.StatusOK || !bytes.Equal(whole, data) {
		t.Fatalf("reopened = %d, %d bytes", status, len(whole))
	}
	if after := read("/nzb/provider-live", "providers"); after[0].Articles <= live[0].Articles {
		t.Fatalf("totals were lost: %+v", after)
	}

	status, body = open("/broken")
	if status == http.StatusOK || !strings.Contains(strings.ToLower(body), "missing") {
		t.Fatalf("incomplete release = %d %s", status, body)
	}
	if refused := read("/nzb/provider-stats", "sessions"); len(refused) == 0 || refused[len(refused)-1].Missing == 0 {
		t.Fatalf("refused release = %+v", refused)
	}
	if status, _ := get(t, stream, "bytes=0-9"); status != http.StatusPartialContent {
		t.Fatalf("a failed choice stopped the playing stream: %d", status)
	}
	if status, _ := get(t, strings.Replace(stream, s.token, "guess", 1), ""); status != http.StatusNotFound {
		t.Fatalf("route without the token = %d", status)
	}
}

func TestProviderTestResults(t *testing.T) {
	news := startNNTP(t, nil, 5)
	full := startNNTP(t, nil, 0)
	s := startService(t)
	plain, secure := false, true
	base := provider{Host: "127.0.0.1", Port: news.port(), TLS: &plain, Username: "me", Password: "secret", AllowPrivate: true}
	change := func(edit func(*provider)) provider { p := base; edit(&p); return p }
	for want, p := range map[string]provider{
		"success":     base,
		"auth":        change(func(p *provider) { p.Password = "wrong" }),
		"refused":     change(func(p *provider) { p.Port = full.port() }),
		"private":     change(func(p *provider) { p.AllowPrivate = false }),
		"tls":         change(func(p *provider) { p.TLS = &secure }),
		"unreachable": change(func(p *provider) { p.Port = 1 }),
	} {
		_, body := post(t, s.base+"/nzb/provider-test", p)
		if !strings.Contains(body, `"`+want+`"`) {
			t.Errorf("%s = %s", want, body)
		}
	}
	for text, want := range map[string]bool{"0.0.0.0": true, "169.254.1.1": true, "10.1.2.3": true, "100.64.0.1": true, "::ffff:192.168.0.1": true, "fe80::1": true, "8.8.8.8": false} {
		if got := blocked(netip.MustParseAddr(text), false); got != want {
			t.Errorf("blocked(%s) = %v", text, got)
		}
	}
}

func TestTuneFindsTheConnectionLimit(t *testing.T) {
	articles := map[string][]byte{}
	var segments strings.Builder
	for i := range 60 {
		id := fmt.Sprintf("t%d@test", i)
		articles[id] = bytes.Repeat([]byte(strings.Repeat("x", 126)+"\r\n"), 40)
		fmt.Fprintf(&segments, `<segment bytes="1" number="%d">%s</segment>`, i+1, id)
	}
	news := startNNTP(t, articles, 10)
	files := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, segments.String()) }))
	defer files.Close()
	s := startService(t)
	ms := time.Millisecond
	s.tuner.nzb = files.URL
	s.tuner.timing = tuneTiming{step: 60 * ms, settle: 30 * ms, warmup: 10 * ms, minStep: 20 * ms, poll: 5 * ms, signOut: 200 * ms,
		minDrain: 200 * ms, maxDrain: 400 * ms, idle: time.Second, maxStepBytes: 1 << 30}
	request := map[string]any{"host": "127.0.0.1", "port": news.port(), "tls": false, "username": "me", "password": "secret",
		"connections": 4, "allowPrivateNetwork": true, "pipeline": 2}
	post(t, s.base+"/nzb/provider-tune/start", request)
	wait := func() tuneStatus {
		for range 400 {
			if status := s.tuner.status(); !status.Running {
				return status
			}
			time.Sleep(20 * ms)
		}
		t.Fatal("the tuner never finished")
		return tuneStatus{}
	}
	status := wait()
	if status.Outcome == nil || !status.Outcome.OK {
		t.Fatalf("outcome = %+v", status.Outcome)
	}
	result := status.Outcome.Result
	if result.Limit == nil || *result.Limit != 10 || result.Tried != 11 || result.Port != news.port() || result.TLS {
		t.Fatalf("result = %+v", result)
	}
	if result.Connections < 4 || result.Connections > 9 || result.Mbps <= 0 || result.DownloadedBytes == 0 || len(result.Readings) < 2 {
		t.Fatalf("result = %+v", result)
	}
	post(t, s.base+"/nzb/provider-tune/start", request)
	post(t, s.base+"/nzb/provider-tune/stop", nil)
	if status := s.tuner.status(); status.Running || !status.Stopped || status.Outcome != nil {
		t.Fatalf("stopped = %+v", status)
	}
	request["password"] = "wrong"
	post(t, s.base+"/nzb/provider-tune/start", request)
	if status := wait(); status.Outcome.OK || status.Outcome.Reason != "connect" || status.Outcome.Connect != "auth" {
		t.Fatalf("wrong password = %+v", status.Outcome)
	}
}

func TestTunePlan(t *testing.T) {
	limit := 20
	if got := usableConnections(&limit, 21); got != 18 {
		t.Errorf("usable = %d", got)
	}
	if got := ladder(18); !reflect.DeepEqual(got, []int{4, 8, 12, 16, 18}) {
		t.Errorf("ladder = %v", got)
	}
	readings := []tuneReading{{Connections: 4, Mbps: 50}, {Connections: 8, Mbps: 96}, {Connections: 16, Mbps: 100}}
	if got := fastestConnections(readings); got != 8 {
		t.Errorf("fastest = %d", got)
	}
	speeds := averageSpeeds(readings)
	if got := recommend(4, 8, nil, 100, speeds, speeds); got != 8 {
		t.Errorf("recommend = %d", got)
	}
	if got := recommend(4, 8, nil, 100, speeds, nil); got != 4 {
		t.Errorf("recommend without a second round = %d", got)
	}
	if !stopRising([]float64{10, 100, 101, 102}) || stopRising([]float64{10, 100, 120}) {
		t.Error("stopRising")
	}
	if got := messageIDs([]byte(`<segment number="1"> a@b </segment><segment><c@d></segment>`)); !reflect.DeepEqual(got, []string{"a@b", "c@d"}) {
		t.Errorf("ids = %q", got)
	}
}

func TestShellAnswersWebRequests(t *testing.T) {
	answer, err := call("listen", []byte(`{"host":"127.0.0.1","port":0,"connections":2}`))
	if err == nil {
		web.close(answer.(map[string]string)["id"])
	}
	busy, _ := net.Listen("tcp4", "127.0.0.1:0")
	defer busy.Close()
	port := busy.Addr().(*net.TCPAddr).Port
	if _, err := web.listen("127.0.0.1", port, 2); errorCode(err) != "EADDRINUSE" {
		t.Fatalf("busy port = %v", err)
	}
	busy.Close()
	id, err := web.listen("127.0.0.1", port, 2)
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		for range 200 {
			for _, request := range web.poll() {
				body, _ := base64.StdEncoding.DecodeString(request.Body)
				text := request.Method + " " + request.URL + " " + request.Headers["x-file-name"] + " " + string(body)
				web.respond(webAnswer{ID: request.ID, Status: 201, Headers: map[string]string{"X-Test": "1"}, Body: base64.StdEncoding.EncodeToString([]byte(text))})
			}
			time.Sleep(5 * time.Millisecond)
		}
	}()
	address := fmt.Sprintf("http://127.0.0.1:%d", port)
	request, _ := http.NewRequest(http.MethodPost, address+"/a?b=1", strings.NewReader("hello"))
	request.Header.Set("X-File-Name", "f.ttf")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	text, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if response.StatusCode != 201 || response.Header.Get("X-Test") != "1" || string(text) != "POST /a?b=1 f.ttf hello" {
		t.Fatalf("answer = %d %q", response.StatusCode, text)
	}
	response, err = http.Post(address, "", bytes.NewReader(make([]byte, maxWebBody+1)))
	if err == nil {
		response.Body.Close()
		if response.StatusCode != http.StatusRequestEntityTooLarge {
			t.Fatalf("huge upload = %d", response.StatusCode)
		}
	}
	web.close(id)
	time.Sleep(1200 * time.Millisecond)
	if _, err := net.DialTimeout("tcp4", fmt.Sprintf("127.0.0.1:%d", port), time.Second); err == nil {
		t.Fatal("the closed server still accepts connections")
	}
	if len(addresses()) == 0 {
		t.Fatal("no network address")
	}
}
