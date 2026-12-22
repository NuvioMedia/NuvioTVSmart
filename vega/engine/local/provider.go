package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Signing in to an NNTP provider, with the results the provider test of the
// other TVs reports: success, unreachable, tls, auth, refused or private.

type provider struct {
	Host         string `json:"host"`
	Port         int    `json:"port"`
	TLS          *bool  `json:"tls"`
	Username     string `json:"username"`
	Password     string `json:"password"`
	AllowPrivate bool   `json:"allowPrivateNetwork"`
}

func (p provider) secure() bool { return p.TLS == nil || *p.TLS }
func (p provider) name() string {
	return strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(p.Host), "["), "]")
}
func (p provider) valid() bool {
	return p.name() != "" && len(p.name()) <= 255 && !strings.ContainsAny(p.name(), " \t\r\n/@?#") &&
		p.Port >= 1 && p.Port <= 65535 && !strings.ContainsAny(p.Username+p.Password, "\r\n\x00")
}

type providerError string

func (e providerError) Error() string { return "provider " + string(e) }

func resultOf(err error) string {
	var result providerError
	if err == nil {
		return "success"
	}
	if errors.As(err, &result) {
		return string(result)
	}
	return "unreachable"
}

var sharedNetwork = netip.MustParsePrefix("100.64.0.0/10")

func blocked(ip netip.Addr, allowPrivate bool) bool {
	ip = ip.Unmap()
	if !ip.IsValid() || ip.IsUnspecified() || ip.IsMulticast() || ip.IsLinkLocalUnicast() {
		return true
	}
	if ip.Is4() && (ip.As4()[0] == 0 || ip.As4()[0] >= 224) {
		return true
	}
	return !allowPrivate && (ip.IsLoopback() || ip.IsPrivate() || sharedNetwork.Contains(ip))
}

func resolveProvider(ctx context.Context, p provider) ([]netip.Addr, error) {
	if !p.valid() {
		return nil, providerError("unreachable")
	}
	found, err := net.DefaultResolver.LookupNetIP(ctx, "ip", p.name())
	if err != nil || len(found) == 0 {
		return nil, providerError("unreachable")
	}
	var usable []netip.Addr
	for _, ip := range found {
		if !blocked(ip, p.AllowPrivate) {
			usable = append(usable, ip)
		}
	}
	if len(usable) == 0 {
		return nil, providerError("private")
	}
	return usable, nil
}

// idleConn drops a connection that stays silent for too long.
type idleConn struct {
	net.Conn
	limit time.Duration
}

func (c idleConn) Read(p []byte) (int, error) {
	c.SetReadDeadline(time.Now().Add(c.limit))
	return c.Conn.Read(p)
}

type nntpSession struct {
	conn   net.Conn
	reader *bufio.Reader
	forget func() bool
}

func (s *nntpSession) close() { s.forget(); s.conn.Close() }
func (s *nntpSession) send(line string) error {
	_, err := io.WriteString(s.conn, line+"\r\n")
	return err
}

// code reads one status line and returns its three digits.
func (s *nntpSession) code() (string, error) {
	line, err := s.reader.ReadString('\n')
	if err != nil {
		return "", err
	}
	return line[:min(3, len(line))], nil
}

// skipBody reads an article up to its final dot and returns its size.
func (s *nntpSession) skipBody() (int64, error) {
	var size int64
	start := true
	for {
		part, err := s.reader.ReadSlice('\n')
		if err != nil && err != bufio.ErrBufferFull {
			return size, err
		}
		if start && string(part) == ".\r\n" {
			return size, nil
		}
		size += int64(len(part))
		start = err == nil
	}
}

func networkError(err error) bool {
	var timeout net.Error
	return errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, context.DeadlineExceeded) ||
		errors.Is(err, context.Canceled) || errors.Is(err, net.ErrClosed) || errors.Is(err, syscall.ECONNRESET) ||
		errors.Is(err, syscall.EPIPE) || errors.As(err, &timeout) && timeout.Timeout()
}

// openSession signs in on the first address that answers. The session ends with ctx.
func openSession(ctx context.Context, p provider, addresses []netip.Addr, roots *x509.CertPool, idle time.Duration) (*nntpSession, error) {
	deadline := time.Now().Add(10 * time.Second)
	for index, ip := range addresses {
		left := time.Until(deadline)
		if left <= 0 {
			break
		}
		limit := max(left/time.Duration(len(addresses)-index), min(left, 2*time.Second))
		session, err := signIn(ctx, p, ip, roots, limit, idle)
		if err == nil {
			return session, nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		var result providerError
		if errors.As(err, &result) {
			return nil, err
		}
	}
	return nil, providerError("unreachable")
}

func signIn(parent context.Context, p provider, ip netip.Addr, roots *x509.CertPool, limit, idle time.Duration) (*nntpSession, error) {
	ctx, cancel := context.WithTimeout(parent, limit)
	defer cancel()
	var dialer net.Dialer
	conn, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(ip.String(), strconv.Itoa(p.Port)))
	if err != nil {
		return nil, err
	}
	raw := conn
	expired := context.AfterFunc(ctx, func() { raw.Close() })
	opened := false
	defer func() {
		if !opened {
			expired()
			raw.Close()
		}
	}()
	if p.secure() {
		secure := tls.Client(conn, &tls.Config{ServerName: p.name(), RootCAs: roots, MinVersion: tls.VersionTLS12})
		if err := secure.HandshakeContext(ctx); err != nil {
			if networkError(err) || ctx.Err() != nil {
				return nil, err
			}
			return nil, providerError("tls")
		}
		conn = secure
	}
	conn = idleConn{conn, idle}
	s := &nntpSession{conn: conn, reader: bufio.NewReaderSize(conn, 64<<10)}
	greeting, err := s.code()
	if err != nil {
		return nil, err
	}
	if greeting != "200" && greeting != "201" {
		return nil, providerError("refused")
	}
	if p.Username != "" || p.Password != "" {
		if err := s.authenticate(p); err != nil {
			return nil, err
		}
	}
	if !expired() {
		return nil, context.DeadlineExceeded
	}
	s.forget = context.AfterFunc(parent, func() { raw.Close() })
	opened = true
	return s, nil
}

func (s *nntpSession) authenticate(p provider) error {
	for _, step := range []struct{ command, next string }{
		{"AUTHINFO USER " + p.Username, "381"},
		{"AUTHINFO PASS " + p.Password, ""},
	} {
		if err := s.send(step.command); err != nil {
			return err
		}
		code, err := s.code()
		if err != nil {
			return err
		}
		switch {
		case code == "281":
			return nil
		case code == "502":
			return providerError("refused")
		case code != step.next:
			return providerError("auth")
		}
	}
	return providerError("auth")
}

func testProvider(ctx context.Context, p provider, roots *x509.CertPool) string {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	addresses, err := resolveProvider(ctx, p)
	if err != nil {
		return resultOf(err)
	}
	session, err := openSession(ctx, p, addresses, roots, 10*time.Second)
	if err == nil {
		session.send("QUIT")
		session.close()
	}
	return resultOf(err)
}
