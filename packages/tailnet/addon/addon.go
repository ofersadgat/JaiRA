// jaira-tailnet.node: JaiRA's own node on the tailnet (decisions 0013 §2 and 0022) as a Node-API addon,
// so it runs inside the engine's own process: Node's (`jaira serve`, JaiRA for Windows) or Electron's
// (the desktop) alike. The person, 2026-12-03: "tailscale should, by default be part of the process. we
// can have an option make it spawn as a separate process, but that should be off by default". That
// option (`engine.separateTailscale`) loads this same file in a Node of its own (`tailnetHelper.ts`).
//
// Built with cgo as a shared library (`-buildmode=c-shared`, packages/app/buildTailnet.mjs). napi.c is
// the Node-API side; it calls these:
//
//	jtOpen(dir, hostname, target, sink) → id   a node, brought up as ../driver runs it
//	jtSend(id, line)                           one command (../driver lists them)
//	jtClose(id)                                take it off the tailnet, waiting a moment for that
//
// Everything a node says reaches JavaScript through `sink` (a Node-API thread-safe function): its events,
// one JSON object each, then once an end, with the reason when it ended of itself on an error.
package main

/*
#cgo linux LDFLAGS: -ldl
#include <stdlib.h>
#include "napi.h"
*/
import "C"

import (
	"context"
	"encoding/json"
	"sync"
	"time"
	"unsafe"

	"github.com/ofersadgat/jaira/packages/tailnet/driver"
)

type session struct {
	commands chan []byte
	cancel   context.CancelFunc
	done     chan struct{}
}

var (
	mu       sync.Mutex
	sessions = map[C.int]*session{}
	nextID   C.int
)

func emit(sink unsafe.Pointer, kind C.int, text string) {
	s := C.CString(text)
	C.jt_emit(sink, kind, s, C.size_t(len(text)))
	C.free(unsafe.Pointer(s))
}

//export jtOpen
func jtOpen(dir, hostname, target *C.char, sink unsafe.Pointer) C.int {
	d, h, t := C.GoString(dir), C.GoString(hostname), C.GoString(target)
	ctx, cancel := context.WithCancel(context.Background())
	s := &session{commands: make(chan []byte, 1024), cancel: cancel, done: make(chan struct{})}
	mu.Lock()
	nextID++
	id := nextID
	sessions[id] = s
	mu.Unlock()
	// Brought up off the caller's thread: JavaScript's, which a node starting must not hold.
	go func() {
		var said sync.Mutex
		say := func(event map[string]any) {
			line, _ := json.Marshal(event)
			said.Lock()
			emit(sink, C.JT_LINE, string(line))
			said.Unlock()
		}
		err := driver.Run(ctx, d, h, t, say, s.commands)
		mu.Lock()
		delete(sessions, id)
		mu.Unlock()
		reason := ""
		if err != nil {
			say(map[string]any{"state": "error", "message": err.Error()})
			reason = err.Error()
		}
		said.Lock()
		emit(sink, C.JT_END, reason)
		said.Unlock()
		C.jt_release(sink)
		close(s.done)
	}()
	return id
}

//export jtSend
func jtSend(id C.int, line *C.char) {
	mu.Lock()
	s := sessions[id]
	mu.Unlock()
	if s == nil {
		return
	}
	command := []byte(C.GoString(line))
	select {
	case s.commands <- command:
	case <-s.done:
	}
}

//export jtClose
func jtClose(id C.int) {
	mu.Lock()
	s := sessions[id]
	mu.Unlock()
	if s == nil {
		return
	}
	s.cancel()
	// Long enough for its files to be let go (a forget removes them next), never long enough to hang.
	select {
	case <-s.done:
	case <-time.After(3 * time.Second):
	}
}

//export napi_register_module_v1
func napi_register_module_v1(env C.napi_env, exports C.napi_value) C.napi_value {
	return C.jt_register(env, exports)
}

func main() {}
