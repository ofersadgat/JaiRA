// Package driver runs one node (../node) from JaiRA's commands, one JSON object each, for as long as
// they come. It is the same loop wherever the node lives: inside the engine's own process (../addon,
// the default) or in a process of its own that relays stdin and stdout (the `engine.separateTailscale`
// setting, ../addon/relay.js).
//
// What it is told:
//
//	{"cmd":"login"}       a new sign-in page
//	{"cmd":"logout"}      sign out, keeping the identity, and end
//	{"cmd":"devices"}     say the devices now
//	{"cmd":"serve","target":"127.0.0.1:47318"}
//	{"cmd":"door","url":"https://mac-mini.tail4c2e.ts.net"}
//
// What it says is ./node's events, and these answers:
//
//	{"door":"https://mac-mini.tail4c2e.ts.net","local":"127.0.0.1:53211"}   a door, asked for
//	{"door":"…","error":"…"}
//	{"state":"signed-out"}                                                 after logout; then it ends
//
// Nothing is exposed outside the tailnet (no Funnel).
package driver

import (
	"context"
	"encoding/json"

	"github.com/ofersadgat/jaira/packages/tailnet/node"
)

// Run brings a node up and serves commands until they end, ctx is done, or it signs out; then it takes
// the node off the tailnet. An error is one that kept the node from coming up.
func Run(ctx context.Context, dir, hostname, target string, say node.Say, commands <-chan []byte) error {
	n := node.New(dir, hostname, say)
	if target != "" {
		if err := n.Serve(target); err != nil {
			return err
		}
	}
	if err := n.Start(); err != nil {
		n.Close()
		return err
	}
	defer n.Close()
	for {
		select {
		case <-ctx.Done():
			return nil
		case line, open := <-commands:
			if !open {
				return nil
			}
			if signedOut := command(n, say, line); signedOut {
				return nil
			}
		}
	}
}

// command does one command, and says whether it signed the node out.
func command(n *node.Node, say node.Say, line []byte) bool {
	var c struct {
		Cmd    string `json:"cmd"`
		Target string `json:"target"`
		URL    string `json:"url"`
	}
	if json.Unmarshal(line, &c) != nil {
		return false
	}
	switch c.Cmd {
	case "login":
		if err := n.Login(); err != nil {
			say(map[string]any{"state": "error", "message": err.Error()})
		}
	case "logout":
		if err := n.Logout(); err != nil {
			say(map[string]any{"state": "error", "message": err.Error()})
			return false
		}
		say(map[string]any{"state": "signed-out"})
		return true
	case "devices":
		n.Devices()
	case "serve":
		if err := n.Serve(c.Target); err != nil {
			say(map[string]any{"state": "error", "message": err.Error()})
		}
	case "door":
		local, err := n.Door(c.URL)
		if err != nil {
			say(map[string]any{"door": c.URL, "error": err.Error()})
		} else {
			say(map[string]any{"door": c.URL, "local": local})
		}
	}
	return false
}
