package main

import (
	"bytes"
	"encoding/binary"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func buildX224CR(tokenLine string, negReq []byte) []byte {
	varData := append([]byte(tokenLine+"\r\n"), negReq...)
	total := x224MinHdrLen + len(varData)
	pkt := make([]byte, total)
	pkt[0] = 0x03
	pkt[1] = 0x00
	binary.BigEndian.PutUint16(pkt[2:4], uint16(total))
	pkt[4] = byte(6 + len(varData))
	pkt[5] = 0xe0
	copy(pkt[x224MinHdrLen:], varData)
	return pkt
}

func TestParseAndRewriteX224Formats(t *testing.T) {
	negReq := []byte{0x01, 0x00, 0x08, 0x00, 0x01, 0x00, 0x00, 0x00}
	cases := []struct {
		name string
		line string
		want string
	}{
		{"plain", "alice", "alice"},
		{"plain_team_user", "robot-team-a/Alice", "robot-team-a/alice"},
		{"cookie_msts", "Cookie: msts=alice", "alice"},
		{"cookie_mstshash", "Cookie: mstshash=Bob; extra=1", "bob"},
		{"tsv_plugin", "tsv://MS Terminal Services Plugin.1.alice", "alice"},
		{"tsv_team_user", "tsv://robot-team-a/alice", "robot-team-a/alice"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw := buildX224CR(tc.line, negReq)
			got, clean, err := ParseAndRewriteX224(raw)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("tenant mismatch: got %q want %q", got, tc.want)
			}
			if len(clean) != x224MinHdrLen+len(negReq) {
				t.Fatalf("unexpected clean len: got %d want %d", len(clean), x224MinHdrLen+len(negReq))
			}
			if !bytes.Equal(clean[x224MinHdrLen:], negReq) {
				t.Fatalf("RDP_NEG_REQ bytes not preserved")
			}
			if int(binary.BigEndian.Uint16(clean[2:4])) != len(clean) {
				t.Fatalf("TPKT length header mismatch")
			}
			if int(clean[4]) != 6+len(negReq) {
				t.Fatalf("X.224 LI mismatch: got %d want %d", clean[4], 6+len(negReq))
			}
		})
	}
}

func TestParseAndRewriteX224RejectsInvalid(t *testing.T) {
	if _, _, err := ParseAndRewriteX224([]byte{0x03, 0x00, 0x00, 0x04}); err == nil {
		t.Fatal("expected error for short packet")
	}
	badVer := buildX224CR("alice", nil)
	badVer[0] = 0x04
	if _, _, err := ParseAndRewriteX224(badVer); err == nil {
		t.Fatal("expected error for bad TPKT version")
	}
}

func TestEndToEndLoopbackProxy(t *testing.T) {
	backendLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer backendLn.Close()

	ccResp := []byte{0x03, 0x00, 0x00, 0x13, 0x0e, 0xd0, 0x00, 0x00, 0x12, 0x34, 0x00, 0x02, 0x01, 0x08, 0x00, 0x01, 0x00, 0x00, 0x00}
	received := make(chan []byte, 1)
	go func() {
		c, err := backendLn.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		buf := make([]byte, 128)
		n, _ := c.Read(buf)
		received <- buf[:n]
		_, _ = c.Write(ccResp)
	}()

	tmp := t.TempDir()
	routesFile := filepath.Join(tmp, "routes.json")
	if err := os.WriteFile(routesFile, []byte(`{"alice":"`+backendLn.Addr().String()+`"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	store := NewRouteStore(routesFile)
	if _, err := store.LoadIfChanged(); err != nil {
		t.Fatal(err)
	}

	routerLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer routerLn.Close()
	go func() {
		for {
			c, err := routerLn.Accept()
			if err != nil {
				return
			}
			go handleConn(c, store, 2*time.Second, 2*time.Second)
		}
	}()

	// Allowed tenant
	negReq := []byte{0x01, 0x00, 0x08, 0x00, 0x01, 0x00, 0x00, 0x00}
	conn, err := net.DialTimeout("tcp", routerLn.Addr().String(), 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := conn.Write(buildX224CR("alice", negReq)); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 64)
	n, err := conn.Read(buf)
	if err != nil {
		t.Fatalf("expected CC response, got err=%v", err)
	}
	if !bytes.Equal(buf[:n], ccResp) {
		t.Fatalf("unexpected CC response: %x", buf[:n])
	}
	gotBackend := <-received
	if bytes.Contains(gotBackend, []byte("alice")) {
		t.Fatalf("expected routing token stripped from backend packet, got %q", gotBackend)
	}

	// Unknown tenant must be rejected
	badConn, err := net.DialTimeout("tcp", routerLn.Addr().String(), 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer badConn.Close()
	_, _ = badConn.Write(buildX224CR("evil", negReq))
	_ = badConn.SetReadDeadline(time.Now().Add(1 * time.Second))
	if rn, _ := badConn.Read(buf); rn != 0 {
		t.Fatalf("expected unknown tenant closed with 0 bytes, got %d", rn)
	}
}
