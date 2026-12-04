# jaira-tailnet

JaiRA's own way onto a tailnet, for a machine without the Tailscale app (decision 0013 §2), built on
Tailscale's embeddable library, `tsnet` (BSD-3-Clause). It joins the person's tailnet as its own node
after a one-time sign-in, and forwards to the engine's loopback listener.

- `node/` is the node: sign in and out, devices, publishing the engine, doors to other devices.
- `driver/` runs a node from JaiRA's commands, one JSON object each (its doc comment lists them).
- `addon/` is `jaira-tailnet.node`, a Node-API addon (Go built with cgo, `-buildmode=c-shared`): the
  engine loads it into its own process, whichever hosts it, Node or Electron. `napi.c` finds Node-API's
  functions in that process by name, so nothing is linked against either.
- `mobile/` is the phone's, bound with gomobile by `packages/client/modules/jaira-net`.

It runs inside the engine's process by default. The `engine.separateTailscale` setting (Settings →
About → Engine) runs it in a process of its own instead: the engine's own executable as Node, loading
the same addon and relaying over stdin and stdout (`RELAY` in `service/src/tailnetHelper.ts`). Until
2026-12-03 it was always a program of its own, `jaira-tailnet[.exe]`.

Every installer carries the one for its platform: `packages/app/buildTailnet.mjs` compiles it while the
app is packaged, into `packages/app/dist/tailnet/`, which the installer ships as `resources/tailnet` beside
the built-in layer (JaiRA for Windows as `engine\tailnet`). It needs Go and a C compiler. It uses the `go`
on the PATH, or downloads the current Go release into the temporary directory. For C it uses `CC`, else
what cgo finds (Xcode's `clang` on macOS, `gcc` on Linux); on Windows a MinGW `gcc` or `clang` on the
PATH, else a pinned llvm-mingw it downloads beside Go. `.github/workflows/tailnet.yml` checks that the Go
compiles for all six platforms and that the addon builds and loads on each system when it changes.

A development build has it too: the app's build (`build:main`) runs `buildTailnet.mjs --if-stale`, which
builds it when `dist/tailnet/` has none or one older than this package's sources (Go and C; the
`mobile/` package and the tests aside). A failure there is said and the build goes on without it; under
CI it is left to the packaging. To build it by hand:

```sh
npm --workspace @jaira/app run tailnet
```

Or point JaiRA at any build of it with `JAIRA_TAILNET_HELPER=/path/to/jaira-tailnet.node`. It is used when
the Tailscale app is not installed. `JAIRA_TAILNET_LIVE=1` runs the tests that reach Tailscale's control
plane (`packages/app/test/tailnetHelper.test.ts`, `go test ./mobile`).
