package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// Web servers whose requests the shell answers. The shell runs the same
// phone-config, poster-config and font-upload services as the other TVs on
// top of them (vega/companion/httpServer.js).

const (
	maxWebBody    = 10<<20 + 64<<10 // The largest subtitle font, 10 MB.
	smallWebBody  = 1 << 20
	answerTimeout = 45 * time.Second
)

type webRequest struct {
	ID      string            `json:"id"`
	Server  string            `json:"server"`
	Method  string            `json:"method"`
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
}

type webAnswer struct {
	ID      string            `json:"id"`
	Status  int               `json:"status"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
}

type webHub struct {
	mu      sync.Mutex
	next    int
	servers map[string]*http.Server
	pending []webRequest
	waiting map[string]chan webAnswer
	// A phone sends one font at a time; others wait instead of filling the memory.
	large sync.Mutex
}

var web = &webHub{servers: map[string]*http.Server{}, waiting: map[string]chan webAnswer{}}

func (h *webHub) id() string {
	h.next++
	return strconv.Itoa(h.next)
}

func (h *webHub) listen(host string, port, connections int) (string, error) {
	listener, err := net.Listen("tcp4", net.JoinHostPort(host, strconv.Itoa(port)))
	if err != nil {
		return "", err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	id := h.id()
	server := &http.Server{
		Handler:           http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { h.serve(id, w, r) }),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		IdleTimeout:       15 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	h.servers[id] = server
	go server.Serve(&limitedListener{Listener: listener, slots: make(chan struct{}, max(1, connections))})
	return id, nil
}

func (h *webHub) close(id string) {
	h.mu.Lock()
	server := h.servers[id]
	delete(h.servers, id)
	kept := h.pending[:0]
	for _, request := range h.pending {
		if request.Server != id {
			kept = append(kept, request)
		}
	}
	h.pending = kept
	h.mu.Unlock()
	if server == nil {
		return
	}
	// Answers already given still reach the phone.
	time.AfterFunc(time.Second, func() { server.Close() })
	server.SetKeepAlivesEnabled(false)
}

func (h *webHub) serve(server string, w http.ResponseWriter, r *http.Request) {
	if r.ContentLength > maxWebBody {
		http.Error(w, "Too large", http.StatusRequestEntityTooLarge)
		return
	}
	limit := int64(smallWebBody)
	if r.ContentLength > smallWebBody {
		h.large.Lock()
		defer h.large.Unlock()
		limit = maxWebBody
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err != nil {
		http.Error(w, "Invalid body", http.StatusBadRequest)
		return
	}
	headers := map[string]string{"host": r.Host}
	for name := range r.Header {
		headers[strings.ToLower(name)] = r.Header.Get(name)
	}
	if r.ContentLength >= 0 {
		headers["content-length"] = strconv.FormatInt(r.ContentLength, 10)
	}
	answers := make(chan webAnswer, 1)
	h.mu.Lock()
	if h.servers[server] == nil {
		h.mu.Unlock()
		http.Error(w, "Closed", http.StatusServiceUnavailable)
		return
	}
	id := h.id()
	h.waiting[id] = answers
	h.pending = append(h.pending, webRequest{ID: id, Server: server, Method: r.Method, URL: r.URL.RequestURI(),
		Headers: headers, Body: base64.StdEncoding.EncodeToString(body)})
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.waiting, id)
		h.mu.Unlock()
	}()
	timer := time.NewTimer(answerTimeout)
	defer timer.Stop()
	select {
	case answer := <-answers:
		for name, value := range answer.Headers {
			w.Header().Set(name, value)
		}
		content, _ := base64.StdEncoding.DecodeString(answer.Body)
		if answer.Status < 200 || answer.Status > 599 {
			answer.Status = http.StatusInternalServerError
		}
		w.WriteHeader(answer.Status)
		w.Write(content)
	case <-timer.C:
		http.Error(w, "The TV did not answer", http.StatusGatewayTimeout)
	case <-r.Context().Done():
	}
}

func (h *webHub) poll() []webRequest {
	h.mu.Lock()
	defer h.mu.Unlock()
	requests := h.pending
	h.pending = nil
	if requests == nil {
		requests = []webRequest{}
	}
	return requests
}

func (h *webHub) respond(answer webAnswer) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	answers := h.waiting[answer.ID]
	delete(h.waiting, answer.ID)
	if answers == nil {
		return false
	}
	answers <- answer
	return true
}

// limitedListener keeps at most len(slots) connections open.
type limitedListener struct {
	net.Listener
	slots chan struct{}
	once  sync.Once
	done  chan struct{}
	init  sync.Once
}

func (l *limitedListener) closed() chan struct{} {
	l.init.Do(func() { l.done = make(chan struct{}) })
	return l.done
}

func (l *limitedListener) Accept() (net.Conn, error) {
	select {
	case l.slots <- struct{}{}:
	case <-l.closed():
		return nil, net.ErrClosed
	}
	conn, err := l.Listener.Accept()
	if err != nil {
		<-l.slots
		return nil, err
	}
	return &limitedConn{Conn: conn, slots: l.slots}, nil
}

func (l *limitedListener) Close() error {
	l.once.Do(func() { close(l.closed()) })
	return l.Listener.Close()
}

type limitedConn struct {
	net.Conn
	slots chan struct{}
	once  sync.Once
}

func (c *limitedConn) Close() error {
	c.once.Do(func() { <-c.slots })
	return c.Conn.Close()
}

type address struct {
	Name     string `json:"name"`
	Address  string `json:"address"`
	Family   string `json:"family"`
	Internal bool   `json:"internal"`
}

func addresses() []address {
	list := []address{}
	// The address used to leave the device comes first: a phone is on that network.
	// Connecting a UDP socket sends nothing.
	if conn, err := net.Dial("udp4", "192.0.2.1:9"); err == nil {
		if local, ok := conn.LocalAddr().(*net.UDPAddr); ok && !local.IP.IsUnspecified() {
			list = append(list, address{Name: "default", Address: local.IP.String(), Family: "IPv4", Internal: local.IP.IsLoopback()})
		}
		conn.Close()
	}
	interfaces, err := net.Interfaces()
	if err != nil {
		return list
	}
	for _, item := range interfaces {
		found, _ := item.Addrs()
		for _, entry := range found {
			ip, _, err := net.ParseCIDR(entry.String())
			if err != nil || ip.To4() == nil {
				continue
			}
			list = append(list, address{Name: item.Name, Address: ip.String(), Family: "IPv4", Internal: ip.IsLoopback()})
		}
	}
	return list
}

func errorCode(err error) string {
	if errors.Is(err, syscall.EADDRINUSE) {
		return "EADDRINUSE"
	}
	return ""
}

func call(operation string, data []byte) (any, error) {
	decode := func(into any) error {
		if len(data) == 0 {
			return nil
		}
		return json.Unmarshal(data, into)
	}
	switch operation {
	case "usenet":
		var options usenetOptions
		if err := decode(&options); err != nil {
			return nil, err
		}
		url, err := startUsenet(options)
		return map[string]string{"url": url}, err
	case "listen":
		var options struct {
			Host        string `json:"host"`
			Port        int    `json:"port"`
			Connections int    `json:"connections"`
		}
		if err := decode(&options); err != nil {
			return nil, err
		}
		id, err := web.listen(options.Host, options.Port, options.Connections)
		return map[string]string{"id": id}, err
	case "close":
		var options struct {
			ID string `json:"id"`
		}
		if err := decode(&options); err != nil {
			return nil, err
		}
		web.close(options.ID)
		return map[string]bool{"closed": true}, nil
	case "poll":
		return map[string]any{"requests": web.poll()}, nil
	case "respond":
		var answer webAnswer
		if err := decode(&answer); err != nil {
			return nil, err
		}
		return map[string]bool{"sent": web.respond(answer)}, nil
	case "addresses":
		return map[string]any{"addresses": addresses()}, nil
	}
	return nil, errors.New("unknown operation: " + operation)
}
