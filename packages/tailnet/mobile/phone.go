package tailnet

// The phone as one of the tailnet's devices (decision 0022 §6, built 2026-12-04): it lists the other
// devices, so the app can look for JaiRA on them without a machine to ask, and it answers on the tailnet
// as a JaiRA phone, so the machines list it as one rather than as a device where JaiRA is not running.
//
// What it answers, on plain HTTP port 80 of its tailnet address (WireGuard already encrypts it, and a
// phone has no certificate):
//
//	GET /.well-known/jaira     what Announce was given: {"jaira":true,"device":{"id","label","kind":"phone"},…}
//	WebSocket /engine          one frame, answered once: a machine's `pair-auto-check` for an auto pair
//	                           this phone asked for (ExpectAutoCheck), anything else refused
//
// That is the machine's side of auto pair asking the asker back (decision 0022, amended 2026-11-25): only a
// device that really is at this tailnet address, and really asked, can answer it.

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
	"tailscale.com/ipn"
)

// How long a machine has to ask this phone back about an auto pair it asked for.
const autoCheckTTL = time.Minute

var (
	// What /.well-known/jaira says; empty until Announce.
	announced string
	// This phone's device id, from the announcement: what a pair-auto-check is answered with.
	deviceID string
	// Auto pairs this phone asked for, by the asked machine's id: the nonce, and until when.
	expecting = map[string]expected{}
	// The tailnet listener, once there is one.
	served net.Listener
)

type expected struct {
	nonce string
	until time.Time
}

// Devices says the tailnet's devices now, and this phone among them, as JSON:
//
//	{"self":{"dnsName","user"},"devices":[{"id","name","dnsName","os","online","lastSeen","ips","user"}, …]}
//
// the same fields the desktop helper's devices event has. It fails while the node is not running.
func Devices() (string, error) {
	mu.Lock()
	s := server
	mu.Unlock()
	if s == nil {
		return "", errors.New("the tailnet is not started")
	}
	local, err := s.LocalClient()
	if err != nil {
		return "", err
	}
	ctx, done := context.WithTimeout(context.Background(), 10*time.Second)
	defer done()
	status, err := local.Status(ctx)
	if err != nil {
		return "", err
	}
	if status.BackendState != ipn.Running.String() {
		return "", errors.New("this phone is not on the tailnet yet")
	}
	self := map[string]any{}
	if status.Self != nil {
		self["dnsName"] = strings.TrimSuffix(status.Self.DNSName, ".")
		if user, ok := status.User[status.Self.UserID]; ok && user.LoginName != "" {
			self["user"] = user.LoginName
		}
	}
	devices := []map[string]any{}
	for _, peer := range status.Peer {
		ips := []string{}
		for _, ip := range peer.TailscaleIPs {
			ips = append(ips, ip.String())
		}
		device := map[string]any{
			"id":      string(peer.ID),
			"name":    peer.HostName,
			"dnsName": strings.TrimSuffix(peer.DNSName, "."),
			"os":      peer.OS,
			"online":  peer.Online,
			"ips":     ips,
		}
		if user, ok := status.User[peer.UserID]; ok && user.LoginName != "" {
			device["user"] = user.LoginName
		}
		if !peer.LastSeen.IsZero() {
			device["lastSeen"] = peer.LastSeen.UnixMilli()
		}
		devices = append(devices, device)
	}
	line, err := json.Marshal(map[string]any{"self": self, "devices": devices})
	return string(line), err
}

// Announce says what this phone is at /.well-known/jaira — a JSON object with "jaira":true and the
// phone's "device" — and starts answering on the tailnet if it was not yet. Announcing again replaces it.
func Announce(wellKnown string) error {
	var body struct {
		Jaira  bool `json:"jaira"`
		Device struct {
			ID   string `json:"id"`
			Kind string `json:"kind"`
		} `json:"device"`
	}
	if err := json.Unmarshal([]byte(wellKnown), &body); err != nil || !body.Jaira || body.Device.ID == "" || body.Device.Kind != "phone" {
		return errors.New("an announcement is a JSON object saying jaira and this phone's device")
	}
	mu.Lock()
	announced, deviceID = wellKnown, body.Device.ID
	s, listening := server, served != nil
	mu.Unlock()
	if s == nil {
		return errors.New("the tailnet is not started")
	}
	if listening {
		return nil
	}
	l, err := s.Listen("tcp", ":80")
	if err != nil {
		return err
	}
	mu.Lock()
	if served != nil || server != s {
		mu.Unlock()
		l.Close()
		return nil
	}
	served = l
	mu.Unlock()
	go func() {
		_ = http.Serve(l, phoneHandler())
		mu.Lock()
		if served == l {
			served = nil
		}
		mu.Unlock()
	}()
	return nil
}

// ExpectAutoCheck: this phone is asking the machine `machineID` to auto pair, with `nonce`, so that
// machine's pair-auto-check with that nonce is confirmed for the next minute.
func ExpectAutoCheck(machineID, nonce string) {
	mu.Lock()
	defer mu.Unlock()
	now := time.Now()
	for id, e := range expecting {
		if now.After(e.until) {
			delete(expecting, id)
		}
	}
	expecting[machineID] = expected{nonce: nonce, until: now.Add(autoCheckTTL)}
}

// What a machine asked back: confirmed only for a machine this phone asked, with its nonce, in time.
func autoCheck(frame []byte) map[string]any {
	var asked struct {
		T       string `json:"t"`
		Nonce   string `json:"nonce"`
		Machine struct {
			ID string `json:"id"`
		} `json:"machine"`
	}
	if json.Unmarshal(frame, &asked) != nil {
		return map[string]any{"t": "refused", "reason": "that is not a frame"}
	}
	switch asked.T {
	case "pair-auto-check":
	case "pair-ask":
		return map[string]any{"t": "refused", "reason": "a phone is paired from the phone: pick the machine in JaiRA there, under Settings → Machines"}
	default:
		return map[string]any{"t": "refused", "reason": "a phone runs no engine: it answers only an auto pair it asked for"}
	}
	mu.Lock()
	defer mu.Unlock()
	e, ok := expecting[asked.Machine.ID]
	if !ok || asked.Nonce == "" || e.nonce != asked.Nonce || time.Now().After(e.until) || deviceID == "" {
		return map[string]any{"t": "refused", "reason": "this phone did not ask to auto pair with that machine"}
	}
	delete(expecting, asked.Machine.ID)
	return map[string]any{"t": "ok", "id": deviceID}
}

// What the phone answers on the tailnet.
func phoneHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/.well-known/jaira", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		body := announced
		mu.Unlock()
		if body == "" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("content-type", "application/json")
		w.Header().Set("cache-control", "no-store")
		_, _ = w.Write([]byte(body))
	})
	mux.HandleFunc("/engine", func(w http.ResponseWriter, r *http.Request) {
		// A machine's engine, not a page: no Origin to check.
		conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
		if err != nil {
			return
		}
		defer conn.CloseNow()
		conn.SetReadLimit(16 * 1024)
		ctx, done := context.WithTimeout(r.Context(), 15*time.Second)
		defer done()
		kind, frame, err := conn.Read(ctx)
		if err != nil || kind != websocket.MessageText {
			return
		}
		answer, _ := json.Marshal(autoCheck(frame))
		if conn.Write(ctx, websocket.MessageText, answer) == nil {
			conn.Close(websocket.StatusNormalClosure, "")
		}
	})
	return mux
}
