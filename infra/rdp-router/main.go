package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	tpktVersion     = 0x03
	tpktHeaderLen   = 4
	x224CRCode      = 0xe0
	x224MinHdrLen   = 11 // 4-byte TPKT + 7-byte X.224 CR fixed header
	maxInitialTPKT  = 4096
)

// RouteStore holds a hot-reloaded allowlist of tenant -> backend host:port.
type RouteStore struct {
	path    string
	mu      sync.RWMutex
	routes  map[string]string
	modTime time.Time
	size    int64
}

func NewRouteStore(path string) *RouteStore {
	return &RouteStore{
		path:   path,
		routes: make(map[string]string),
	}
}

func (rs *RouteStore) LoadIfChanged() (bool, error) {
	info, err := os.Stat(rs.path)
	if err != nil {
		return false, err
	}
	rs.mu.RLock()
	unchanged := info.ModTime().Equal(rs.modTime) && info.Size() == rs.size && len(rs.routes) > 0
	rs.mu.RUnlock()
	if unchanged {
		return false, nil
	}

	raw, err := os.ReadFile(rs.path)
	if err != nil {
		return false, err
	}
	parsed := make(map[string]string)
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return false, err
	}
	normalized := make(map[string]string, len(parsed))
	for k, v := range parsed {
		key := strings.ToLower(strings.TrimSpace(k))
		val := strings.TrimSpace(v)
		if key != "" && val != "" {
			normalized[key] = val
		}
	}

	rs.mu.Lock()
	rs.routes = normalized
	rs.modTime = info.ModTime()
	rs.size = info.Size()
	rs.mu.Unlock()
	return true, nil
}

func (rs *RouteStore) Lookup(tenant string) (string, bool) {
	key := strings.ToLower(strings.TrimSpace(tenant))
	rs.mu.RLock()
	defer rs.mu.RUnlock()
	target, ok := rs.routes[key]
	return target, ok
}

func (rs *RouteStore) Count() int {
	rs.mu.RLock()
	defer rs.mu.RUnlock()
	return len(rs.routes)
}

// extractToken extracts a tenant routing key from the X.224 routingToken / Cookie line.
// Supported formats:
//   - "tsv://MS Terminal Services Plugin.1.alice" -> "alice"
//   - "tsv://robot-team-a/alice"                  -> "robot-team-a/alice"
//   - "Cookie: msts=alice"                        -> "alice"
//   - "Cookie: mstshash=alice"                    -> "alice"
//   - "alice" or "robot-team-a/alice"             -> as-is
func extractToken(line string) string {
	s := strings.TrimSpace(line)
	if s == "" {
		return ""
	}
	lower := strings.ToLower(s)
	switch {
	case strings.HasPrefix(lower, "tsv://"):
		rest := strings.TrimSpace(s[len("tsv://"):])
		if strings.Contains(rest, "/") {
			return strings.ToLower(rest)
		}
		if idx := strings.LastIndex(rest, "."); idx >= 0 && idx+1 < len(rest) {
			return strings.ToLower(strings.TrimSpace(rest[idx+1:]))
		}
		return strings.ToLower(rest)
	case strings.HasPrefix(lower, "cookie:"):
		kv := strings.TrimSpace(s[len("cookie:"):])
		kvLower := strings.ToLower(kv)
		for _, prefix := range []string{"msts=", "mstshash="} {
			if strings.HasPrefix(kvLower, prefix) {
				val := strings.TrimSpace(kv[len(prefix):])
				if semi := strings.IndexByte(val, ';'); semi >= 0 {
					val = strings.TrimSpace(val[:semi])
				}
				return strings.ToLower(val)
			}
		}
		return ""
	default:
		return strings.ToLower(s)
	}
}

// ParseAndRewriteX224 reads the first TPKT + X.224 Connection Request packet,
// extracts the tenant routing token, and returns a clean X.224 CR packet with
// the router-only LoadBalanceInfo/Cookie line stripped while preserving trailing
// RDP_NEG_REQ / correlation bytes.
func ParseAndRewriteX224(pkt []byte) (tenant string, cleanPkt []byte, err error) {
	if len(pkt) < x224MinHdrLen {
		return "", nil, errors.New("packet too short for TPKT+X.224 CR")
	}
	if pkt[0] != tpktVersion || pkt[1] != 0x00 {
		return "", nil, errors.New("invalid TPKT version header")
	}
	totalLen := int(binary.BigEndian.Uint16(pkt[2:4]))
	if totalLen < x224MinHdrLen || totalLen > maxInitialTPKT || totalLen != len(pkt) {
		return "", nil, errors.New("invalid TPKT length")
	}
	// X.224 CR TPDU code is upper nibble 0xE (typically 0xe0)
	if (pkt[5] & 0xf0) != x224CRCode {
		return "", nil, errors.New("not an X.224 Connection Request")
	}

	varData := pkt[x224MinHdrLen:totalLen]
	crlfIdx := bytes.Index(varData, []byte("\r\n"))
	if crlfIdx < 0 {
		return "", nil, errors.New("missing routing token CRLF terminator")
	}
	tokenLine := string(varData[:crlfIdx])
	trailing := varData[crlfIdx+2:]

	tenant = extractToken(tokenLine)
	if tenant == "" {
		return "", nil, errors.New("empty routing token")
	}

	// Reconstruct clean TPKT + X.224 CR without the LoadBalanceInfo/Cookie line
	// X.224 LI = 6 (fixed fields after LI byte) + len(trailing)
	x224LI := 6 + len(trailing)
	if x224LI > 254 {
		return "", nil, errors.New("X.224 length indicator overflow")
	}
	newTotalLen := x224MinHdrLen + len(trailing)
	cleanPkt = make([]byte, newTotalLen)
	cleanPkt[0] = tpktVersion
	cleanPkt[1] = 0x00
	binary.BigEndian.PutUint16(cleanPkt[2:4], uint16(newTotalLen))
	cleanPkt[4] = byte(x224LI)
	copy(cleanPkt[5:x224MinHdrLen], pkt[5:x224MinHdrLen])
	copy(cleanPkt[x224MinHdrLen:], trailing)
	return tenant, cleanPkt, nil
}

func readInitialTPKT(conn net.Conn) ([]byte, error) {
	hdr := make([]byte, tpktHeaderLen)
	if _, err := io.ReadFull(conn, hdr); err != nil {
		return nil, err
	}
	if hdr[0] != tpktVersion || hdr[1] != 0x00 {
		return nil, errors.New("invalid TPKT version header")
	}
	totalLen := int(binary.BigEndian.Uint16(hdr[2:4]))
	if totalLen < x224MinHdrLen || totalLen > maxInitialTPKT {
		return nil, errors.New("invalid TPKT packet length")
	}
	pkt := make([]byte, totalLen)
	copy(pkt[:tpktHeaderLen], hdr)
	if _, err := io.ReadFull(conn, pkt[tpktHeaderLen:]); err != nil {
		return nil, err
	}
	return pkt, nil
}

func handleConn(client net.Conn, store *RouteStore, handshakeTimeout, dialTimeout time.Duration) {
	defer client.Close()
	remote := client.RemoteAddr().String()

	_ = client.SetReadDeadline(time.Now().Add(handshakeTimeout))
	rawPkt, err := readInitialTPKT(client)
	if err != nil {
		log.Printf("reject remote=%s reason=read_tpkt err=%v", remote, err)
		return
	}
	_ = client.SetReadDeadline(time.Time{})

	tenant, cleanPkt, err := ParseAndRewriteX224(rawPkt)
	if err != nil {
		log.Printf("reject remote=%s reason=parse_x224 err=%v", remote, err)
		return
	}

	target, ok := store.Lookup(tenant)
	if !ok {
		log.Printf("reject remote=%s tenant=%q reason=unknown_tenant", remote, tenant)
		return
	}

	backend, err := net.DialTimeout("tcp", target, dialTimeout)
	if err != nil {
		log.Printf("error remote=%s tenant=%q target=%s reason=dial err=%v", remote, tenant, target, err)
		return
	}
	defer backend.Close()

	if _, err := backend.Write(cleanPkt); err != nil {
		log.Printf("error remote=%s tenant=%q target=%s reason=write_initial err=%v", remote, tenant, target, err)
		return
	}
	log.Printf("proxy start remote=%s tenant=%q target=%s", remote, tenant, target)

	var wg sync.WaitGroup
	wg.Add(2)
	pipe := func(dst, src net.Conn) {
		defer wg.Done()
		_, _ = io.Copy(dst, src)
		if tc, ok := dst.(*net.TCPConn); ok {
			_ = tc.CloseWrite()
		}
	}
	go pipe(backend, client)
	go pipe(client, backend)
	wg.Wait()
	log.Printf("proxy end remote=%s tenant=%q target=%s", remote, tenant, target)
}

func main() {
	listenAddr := flag.String("listen", ":3389", "RDP TCP listen address")
	healthAddr := flag.String("health", ":8081", "HTTP health probe address")
	routesPath := flag.String("routes", "/etc/rdp-router/routes.json", "Path to JSON routes allowlist")
	reloadInterval := flag.Duration("reload-interval", 3*time.Second, "Routes file reload interval")
	dialTimeout := flag.Duration("dial-timeout", 5*time.Second, "Backend TCP dial timeout")
	handshakeTimeout := flag.Duration("handshake-timeout", 5*time.Second, "Initial X.224 read timeout")
	flag.Parse()

	store := NewRouteStore(*routesPath)
	if _, err := store.LoadIfChanged(); err != nil {
		log.Printf("warn initial routes load path=%s err=%v", *routesPath, err)
	} else {
		log.Printf("loaded %d route(s) from %s", store.Count(), *routesPath)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		ticker := time.NewTicker(*reloadInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if changed, err := store.LoadIfChanged(); err != nil {
					log.Printf("warn routes reload err=%v", err)
				} else if changed {
					log.Printf("reloaded %d route(s) from %s", store.Count(), *routesPath)
				}
			}
		}
	}()

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.HandleFunc("/readyz", func(w http.ResponseWriter, _ *http.Request) {
		if store.Count() == 0 {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte("no routes loaded\n"))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ready\n"))
	})
	healthSrv := &http.Server{Addr: *healthAddr, Handler: mux}
	go func() {
		if err := healthSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("health server failed: %v", err)
		}
	}()

	ln, err := net.Listen("tcp", *listenAddr)
	if err != nil {
		log.Fatalf("listen %s failed: %v", *listenAddr, err)
	}
	log.Printf("rdp-router listening on %s (health %s)", *listenAddr, *healthAddr)

	go func() {
		<-ctx.Done()
		_ = ln.Close()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = healthSrv.Shutdown(shutdownCtx)
	}()

	for {
		conn, err := ln.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			log.Printf("accept error: %v", err)
			continue
		}
		go handleConn(conn, store, *handshakeTimeout, *dialTimeout)
	}
}
