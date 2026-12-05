package tailnet

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// The phone's answers, served here on loopback as the node serves them on the tailnet.
func withAnnounced(t *testing.T, wellKnown string) *httptest.Server {
	t.Helper()
	mu.Lock()
	announced, deviceID = "", ""
	expecting = map[string]expected{}
	mu.Unlock()
	if wellKnown != "" {
		var body struct {
			Device struct{ ID string } `json:"device"`
		}
		_ = json.Unmarshal([]byte(wellKnown), &body)
		mu.Lock()
		announced, deviceID = wellKnown, body.Device.ID
		mu.Unlock()
	}
	srv := httptest.NewServer(phoneHandler())
	t.Cleanup(srv.Close)
	return srv
}

// One frame over /engine, and the one answer, as a machine's askOnce sends it.
func ask(t *testing.T, srv *httptest.Server, frame map[string]any) map[string]any {
	t.Helper()
	ctx, done := context.WithTimeout(context.Background(), 5*time.Second)
	defer done()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/engine", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	out, _ := json.Marshal(frame)
	if err := conn.Write(ctx, websocket.MessageText, out); err != nil {
		t.Fatal(err)
	}
	_, in, err := conn.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var answer map[string]any
	if err := json.Unmarshal(in, &answer); err != nil {
		t.Fatal(err)
	}
	return answer
}

const phone = `{"jaira":true,"version":"0.2.0","os":"ios","device":{"id":"phone-1234abcd","label":"Ofer's iPhone","kind":"phone"}}`

func TestWellKnownSaysThePhoneOnceAnnounced(t *testing.T) {
	quiet := withAnnounced(t, "")
	if r, err := http.Get(quiet.URL + "/.well-known/jaira"); err != nil || r.StatusCode != http.StatusNotFound {
		t.Fatalf("before Announce: %v %v", r, err)
	}
	srv := withAnnounced(t, phone)
	r, err := http.Get(srv.URL + "/.well-known/jaira")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(r.Body)
	if string(body) != phone || r.Header.Get("content-type") != "application/json" {
		t.Fatalf("said %q (%s)", body, r.Header.Get("content-type"))
	}
}

func TestAnnounceRefusesWhatIsNotAPhone(t *testing.T) {
	for _, bad := range []string{"", "{}", `{"jaira":true}`, `{"jaira":true,"device":{"id":"x","kind":"machine"}}`, "not json"} {
		if err := Announce(bad); err == nil {
			t.Fatalf("took %q", bad)
		}
	}
}

func TestAutoCheckConfirmsOnlyWhatThisPhoneAsked(t *testing.T) {
	srv := withAnnounced(t, phone)
	check := func(machine, nonce string) map[string]any {
		return ask(t, srv, map[string]any{"t": "pair-auto-check", "machine": map[string]any{"id": machine}, "nonce": nonce})
	}
	// Nothing asked yet.
	if a := check("desk", "n1"); a["t"] != "refused" {
		t.Fatalf("unasked: %v", a)
	}
	ExpectAutoCheck("desk", "n1")
	// Another machine, or another nonce: refused, and the real one still stands.
	if a := check("laptop", "n1"); a["t"] != "refused" {
		t.Fatalf("another machine: %v", a)
	}
	if a := check("desk", "n2"); a["t"] != "refused" {
		t.Fatalf("another nonce: %v", a)
	}
	if a := check("desk", "n1"); a["t"] != "ok" || a["id"] != "phone-1234abcd" {
		t.Fatalf("asked: %v", a)
	}
	// Once only.
	if a := check("desk", "n1"); a["t"] != "refused" {
		t.Fatalf("again: %v", a)
	}
	// Out of time.
	ExpectAutoCheck("desk", "n3")
	mu.Lock()
	expecting["desk"] = expected{nonce: "n3", until: time.Now().Add(-time.Second)}
	mu.Unlock()
	if a := check("desk", "n3"); a["t"] != "refused" {
		t.Fatalf("expired: %v", a)
	}
}

func TestAPhoneTakesNoOtherFrame(t *testing.T) {
	srv := withAnnounced(t, phone)
	a := ask(t, srv, map[string]any{"t": "pair-ask", "machine": map[string]any{"id": "desk"}})
	if a["t"] != "refused" || !strings.Contains(a["reason"].(string), "from the phone") {
		t.Fatalf("pair-ask: %v", a)
	}
	if a := ask(t, srv, map[string]any{"t": "hello", "token": "x"}); a["t"] != "refused" {
		t.Fatalf("hello: %v", a)
	}
}

func TestDevicesWaitsForTheNode(t *testing.T) {
	mu.Lock()
	was := server
	server = nil
	mu.Unlock()
	defer func() {
		mu.Lock()
		server = was
		mu.Unlock()
	}()
	if _, err := Devices(); err == nil {
		t.Fatal("listed devices with no node")
	}
	if err := Announce(phone); err == nil {
		t.Fatal("announced with no node")
	}
}
