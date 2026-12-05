---
id: engineering/decisions/0022-one-tailscale-sign-in
type: decision
status: built
updated: 2026-12-04
decides_for: [engineering/units/machines]
---

# 0022. One Tailscale sign-in

Amends decision 0013 §1–§3 (reach and pairing) and its 2026-09-30 amendment (phones and browsers).
Built 2026-10-03 as "0017"; lost from main and restored 2026-10-26 under this number (see the
amendment at the end), since 0017 is the iOS releases' decision.
Mockups, three rounds at one address: https://claude.ai/artifact/EPJzihth8zQvdQ3Bf2yJeo (round 3 is
what this builds). The person's words are quoted where they settle something; nothing below reopens
them.

## Context

2026-10-02. The person found the same PC twice on their tailnet: `jaira-desktop-vuvo7fl` and
`jaira-desktop-vuvo7fl-1`. The second was the screenshot rig's home in another clone
(`JaiRA-2/packages/app/shots/.world-goldens/home`): a second JaiRA home has its own machine id, its
"Reachable" switch was turned on, and the bundled helper signed it in a minute after the real one.
Nothing tied a tailnet registration to one home, and nothing showed what was registered, or let it be
signed out or removed.

Pairing also asked for an address typed by hand, though both machines were already on the same
tailnet and could see each other.

Three facts about Tailscale shaped what follows:

- Signing a regular device out only expires it. It stays on the admin console's Machines page until
  someone removes it there or through the API. Only an ephemeral device goes on sign-out, and an
  ephemeral device also goes after a while offline (so it would need a new sign-in after a long sleep).
- Tailscale's OAuth apps (alpha, made through the API) authorize only users of the tailnet that owns
  the app, and the device scope they document is a single-use `auth_keys:create:once`. A JaiRA app
  built into the installer would work on one tailnet, the author's.
- A device on a tailnet sees every other device on it: name, system, online, last seen. No API
  credential is needed for that.

## Decision

### 1. One sign-in

The person: "i dont want two login processes to tailscale, i want one." The Tailscale sign-in is the
only one: the bundled helper's, or the Tailscale app's where it is installed. JaiRA holds no Tailscale
API credential. (An OAuth client the person creates was mocked up and dropped, and so was a JaiRA app
built into the installer, since it would serve one tailnet.)

A JaiRA account that a person associates with their Tailscale account, and a website they log in to as
another remote control like the phone, are a later goal (the person: "the jaira account + website is a
future goal"). Nothing here builds them; §6 leaves room for them.

### 2. Only the default home

The person: "only the default root/home can have a tailscale connection. the reason for this is that
the test harness uses the second home to not interfere with the users actual operation." A base root
other than `~/.jaira` (`JAIRA_BASE_DIR`, `--home`) never signs in or publishes; its Tailscale row says
which home it is. Development rigs keep `JAIRA_REACH=loopback`, which is no tailnet at all.

### 3. Signed in replaces Reachable

Signed in means this machine is on the tailnet and paired machines can reach it; the tokens from
pairing still decide who gets in. The Reachable switch is gone. The Tailscale row has these states:

| State | Says | Offers |
| --- | --- | --- |
| not signed in | what signing in does, and the name it will have | Sign in to Tailscale |
| signing in | finish in the browser | open the page again, Cancel |
| signed in | the account, this machine's tailnet name and tailnet | Sign out, Remove this machine… |
| signed out | still registered as …; who signed in last | Sign in to Tailscale, Remove this machine… |
| removing | waiting for Tailscale to remove it | open the admin console, Cancel |
| other home | only `~/.jaira` connects | nothing |
| the Tailscale app | signed in through the app, as … | nothing: sign in and out belong to the app |

- **Sign out** (the person: "the machine is still recognized, but a different user might be signed
  in to the machine right now and the original user might sign back in later"): the helper signs
  out and keeps its identity, so signing in again, as anyone, reuses this registration. The original
  user signs back in through Tailscale's sign-in page; there is no remembered-accounts switch.
- **Remove this machine** ("tailscale shouldnt recognize this machine"): only the admin console or the
  API can delete a device, so JaiRA opens this device's page in the admin console. The helper stays
  signed in until Tailscale drops the device; JaiRA sees that, then deletes the helper's identity and
  stops it. Until then the identity is kept, so a later sign-in reuses the registration rather than
  making a `-1`.
- With the Tailscale app, JaiRA never runs `tailscale logout`, which would take the whole PC off the
  tailnet. It only turns its own `tailscale serve` on and off.

### 4. The list is the tailnet

The person: "a list of machines much like you'd see in the workspace list; only that there is a button
on the right of the row for 'pair' if you havent paired with the machine and 'unpair' if you have."

- **Every device on the tailnet is listed**, signed in or with machines paired alike. A device where no
  JaiRA answers says so, "so that the user knows they need to start jaira on that machine to get it to
  appear". Whether JaiRA runs on an offline device is not known until it comes online.
- A device answers as JaiRA at `/.well-known/jaira`, asked over the tailnet: HTTPS on 443 (and 8443 and
  10000, where `tailscale serve` may have put it), then plain HTTP on 80 (the helper on a tailnet
  without certificates).
- **Refresh** asks every device again. The list also asks again by itself when a device comes online.
- Rows use the conversation's machine icon (`MachineIcon`: the form is the shape, the system the mark,
  the connection the dot) and the environment list's layout (the person: "the machines should use the
  same icons that they would use in the machine list in the conversation"). A device with no JaiRA has
  no form: the dashed shape the conversation uses for "not decided", with Tailscale's system as the
  mark; a phone's shape comes from its system.
- An offline device with this machine's tailnet name and a `-N` suffix is marked as an older
  registration of this machine, with its admin console page.
- Paired machines that are not on the tailnet now (another tailnet, a loopback rig) are listed too, as
  offline.

### 5. Pair and Unpair

- **Pair** on machine A for machine B asks B to show a one-time code (a `pair-ask` frame before any
  token). B shows it over whatever its window shows, with Refuse; a `jaira serve` with no window writes
  it to its log. The person types it on A, which then pairs as before (`pair` with the code, tokens
  both ways, introductions to the rest of the group). Typing it on A proves the person can use both
  screens. Either side can start.
- **Unpair** takes the machine out of the whole group (the person: "whole group"), which is what
  `forget` did.
- Typing an address by hand is gone (the person: "for now, we shouldnt need this as every connection
  will use tailscale"), and so is the Show a code row.

### 6. Phones and browsers

- **A phone signs in to Tailscale inside JaiRA** (the person: "phones should also use the tailscale
  flow and not a separate one"), with Tailscale's library built into the app, as the desktop helper
  is. It joins the tailnet as `jaira-<name>`, needs no Tailscale app, and has the same list and the
  same Pair. Pair on the phone makes the machine show the code; Pair on a machine makes the phone show
  it.
- **A phone joins the whole group** like a machine: each machine issues it a token, it can open any of
  them, and Unpair on it reaches every machine. It still runs no engine and keeps no copies.
- **Browser pairing is removed** until the website exists (the person: "leave it out until the website
  is built"), and with it the engine serving the web client to browsers over the tailnet.

### 7. Reaching other devices through the helper

The engine's own process is not on the tailnet when the helper is what joined it: only the helper is.
The helper therefore also opens local doors: asked for a device's address, it serves a loopback port
that forwards HTTP (WebSockets included) to that address over the tailnet, TLS and all. The engine
connects to the loopback port. The phone's built-in Tailscale does the same for the phone's client.

Amended 2026-11-06: the phone's port does not outlive a suspension of the app for certain. iOS takes
back a suspended app's listening sockets (Apple's TN2277), and the port, asked for once at launch and
handed out again by the node, left the phone saying "nothing answers at <machine>" until the app was
restarted. Now the node hands a port out again only while it still answers, and replaces it otherwise
(`Proxy`); the iOS module lets go of every port as the app enters the background (`CloseProxies`); and
the phone's bridge asks for the port before every attempt to connect (`engineBridge`'s `resolveUrl`),
waiting for its own Tailscale to run and saying so, in words about the phone, when it does not.

## Consequences

- `MachineReach`, the `machines:reach` channel and `machines:add` are replaced by the Tailscale row's
  channels and `machines:pair`; the device pairing frame no longer takes a browser. (`machines:pairCode`
  stays for Pair a phone: see the 2026-10-26 amendment.)
- The helper becomes a long-running process JaiRA talks to over stdin and stdout (sign in, sign out,
  devices, doors), rather than a one-shot that publishes and stays.
- A second home on a developer's machine can no longer register by accident.
- Remove is two clicks, one of them in Tailscale's admin console. That is the price of one sign-in.

## Built (2026-10-03, the desktop)

- `packages/tailnet/node` is the node (sign in and out, devices, publishing, doors); `jaira-tailnet` is
  a thin stdin/stdout wrapper over it, which exits when JaiRA does. `service/src/tailnet.ts` is the one
  port with three routes (the helper, the Tailscale app, loopback for rigs) and the default-home rule.
- `Fleet` holds the Tailscale row's state, the tailnet's devices and their probes, `pair-ask` both
  ways, Refuse, and Remove's wait. Settings → Machines draws it (`MachinesPage`, `PairCodeDialog`),
  from `machinesModel.ts`'s `tailnetWords` and `machineRowsOf`.
- The phone keeps pairing in the meantime: its Connect screen asks the machine for a code first. The
  iOS app's own sign-in is planned in [ios-tailnet-module](../contracts/ios-tailnet-module.md).
- **Seen on the real tailnet** (this computer, `~/.jaira`, the person's tailnet): the new helper came up
  on the existing identity with no new sign-in, said who is signed in and the tailnet, listed the
  tailnet's devices (the `-1` duplicate, offline, marked as an older registration with its console
  link), and a door to this machine's own tailnet address reached the published port with the right
  Host. In the real app the Settings page said all of it. Two engines on loopback paired through Pair and
  the code (`shots/machines-real.mts`).
- **Not seen on the real tailnet:** Sign out and a fresh sign-in, Remove completing (both change the
  person's registration), and pairing two real machines (there is no second one yet).

## Amendment, 2026-10-26: restored, phones as built since, and Tailscale going down

**Restored.** The commit that built this (2026-10-03) was never pushed, and on 2026-10-06 the checkout
was reset to the remote's main, which dropped it. The app then started the helper the old way (its
stdin closed) while the helper on disk was this one, which leaves when its stdin closes: it quit at
every start, and the person's phone said the machine "did not answer". Restored onto main 2026-10-26
under this number.

**Phones keep the 2026-10-04 flow** (decision 0013, amended 2026-10-04), which came after §6 and is
what the person's phone uses: Settings → Machines → Your machines → **Pair a phone** shows a code while
this machine announces itself on the local network; the phone finds it, proves the code, joins the
tailnet with Tailscale built in and is told this machine's tailnet address — now the one the
Tailscale row is signed in at, and only while it is (Pair a phone is greyed until then). §6's "Pair on
the phone makes the machine show the code" is not built; a `pair` frame takes either code, the one a
`pair-ask` showed or the one Pair a phone shows. The phone's Connect screen is the 2026-10-04 one.
With the engine serving no client (§6), the phone rigs serve `dist/client` themselves
(`shots/serveClient.mts`).

**Tailscale going down is an error** (the person: "if tailscale goes down, then that should be an
error that surfaces both through the logs and the error badge system"). The Tailscale row has an
eighth state:

| State | Says | Offers |
| --- | --- | --- |
| down | Tailscale went down, and why; this machine is off the tailnet; JaiRA tries again by itself | Reconnect, Sign out (the helper's) |

- **When.** This machine wants to be on the tailnet and has been on it (its registration is kept), and
  Tailscale stops without being asked: the helper exits or will not start, or the Tailscale app
  disconnects. A first sign-in that fails is not one — nothing was lost — and neither is a sign-out
  or Remove the person asked for.
- **Said once per outage**, as an error in the log (source `machines`) that names the Settings item it
  is also shown as (`raised: "tailnet"`), so the log's own count does not count it twice (a later try
  that fails another way is a warning, likewise not counted); and as a
  **Tailscale** error on Settings → Machines' Needs attention, counted on the Settings row and in the
  sidebar like Connections' errors, with **Reconnect**. It clears itself once this machine is back on
  the tailnet; dismissed, it stays hidden until then.
- **Tried again by itself**, 15 seconds after and then twice as long each time up to ten minutes:
  nobody may be at the machine, and a phone cannot press anything on a machine it cannot reach.
  Reconnect tries now.
- **Signed out by Tailscale** (the key expired, or the device was removed in the admin console) is an
  error too, with nothing to try again: it clears once the person signs in.

## Amendment, 2026-11-25: found by itself, and auto pair

The person: "jaira should autodetect other machines in the network and list them in the machines list.
also, there should be a setting for "allow auto pair" which allows other machines to automatically
connect instead of passing the pairing information back and forth". Asked which network, which machines
may pair with no code, and whether they pair with no click, they chose: the tailnet only, but found
without Refresh; the same Tailscale account; and two machines that both allow it pairing by themselves.

**Found by itself.** Every minute while this machine is on the tailnet it says the devices again and asks
each online device whether JaiRA runs there (`Fleet.startRescan`): a device asked over a minute ago is
asked again, keeping what it last answered until the new answer comes, so a row never flickers back to
"checking…". JaiRA started on a device is listed within a minute, and a device's "Start JaiRA there"
says so. Refresh still asks every device now.

**Each device's account.** The tailnet's devices carry the Tailscale login they are signed in as
(`TailnetPeer.user`): the Tailscale app's `status --json` (`Peer.UserID` into `User`), the helper's
`devices` event (`node.go`), and `you` on loopback rigs. The list shows it (`TailnetDeviceView.user`).

**Allow auto pair**, a switch under Your machines, off by default, kept in `fleet.json` (`autoPair`) and
said at `/.well-known/jaira` (`autoPair: true`), which the list reads (`TailnetJaira.autoPair`).

- **Only the same account.** A machine that allows it pairs with no code only with a machine on its
  tailnet whose device is signed in to Tailscale as the same login, compared without case. A tailnet
  may be shared, or a company's: a person's other machines are those signed in as them.
- **The asker is who it says.** The asker sends `pair-auto` before any token: itself (with its tailnet
  address), the token it issued for the asked machine, and a nonce. The asked machine takes it only while
  it allows auto pair, from a machine not unpaired by hand there, published at a device on its tailnet
  that is online and of its account (the devices are asked again, up to five seconds, when the asker is
  not among them yet: a machine just come onto the tailnet may find this one first). It then asks the
  asker back, at that device's tailnet address, `pair-auto-check` with the nonce: answered `ok` with the
  asker's id only by a machine that is asking that machine to auto pair with that nonce, for a minute.
  Only then are tokens traded, as with a code (`paired`, then introductions to the rest of the group).
  Something on the tailnet claiming another machine's address learns nothing: the nonce went only to the
  asked machine, and only the device at that address is asked back. The asker, too, sends its token only
  to a device of its own account that said it allows auto pair.
- **By themselves.** After the devices are asked, a machine that allows auto pair pairs with every JaiRA
  machine found that allows it too, of its account, not paired yet and not unpaired by hand — the one
  with the smaller machine id asking, so two never ask each other at once. One that did not pair is
  tried again after two minutes, its row saying why ("Auto pair did not pair: …").
- **Pair.** Pressed for a machine that allows auto pair and is of this account, it pairs with no code;
  when that is refused, or the machine is another account's, it asks for a code as before.
- **Unpair holds.** A machine unpaired by hand is remembered as declined (`fleet.json`'s `declined`) on
  every member of the group, as Unpair reaches all of them: none auto pairs with it again, or takes its
  `pair-auto`. It pairs again by a code, which takes it off the list.
- **The list says it.** An unpaired JaiRA machine that allows auto pair says what Pair will do ("Allows
  auto pair: Pair pairs it with no code", "…: pairing with this machine by itself"), or that it is
  another account's and Pair asks for a code.

**Verified.** `app/test/autoPair.test.ts`, real engines on a loopback tailnet, each signed in as an
account of its own: off until allowed, and said at `/.well-known/jaira` and to the list; two of one
account pair by themselves once both allow it, and a third that allows it joins and is introduced to
both; Pair pairs with no code; another account's machine is never auto paired, and Pair asks it for a
code; `pair-auto` from an address the tailnet says is another account's, or from a machine that, asked
back, never asked, is refused, as is any while not allowed; a machine unpaired by hand is not auto paired
again, and pairs again by a code. `machinesModel.test.ts`: the switch's words and each row's.

**Not built, or not yet seen.**

- The helper's `node.go` says each device's login; it was not built here (no Go on this machine), so on
  a machine using the bundled helper auto pair finds no device of the same account until the helper is
  rebuilt (the release build does it). The Tailscale app's route needs nothing new.
- Not seen between two real machines on the person's tailnet.
- A machine on the local network that is not on the tailnet is not found: every connection is the
  tailnet's (§5).

## Inside the engine's process (2026-12-03)

The person: "tailscale should, by default be part of the process. we can have an option make it spawn as
a separate process, but that should be off by default".

- **One addon.** `packages/tailnet/addon` builds `jaira-tailnet.node`, a Node-API addon (Go with cgo,
  `-buildmode=c-shared`), in place of the `jaira-tailnet[.exe]` program. `driver/` is the command loop
  the program had. `napi.c` finds Node-API's functions in the loading process by name, so the same file
  loads in Node (`jaira serve`, JaiRA for Windows) and in Electron's main process (the desktop).
- **In-process by default.** `HelperTailnet` (`service/src/tailnetHelper.ts`) loads it with
  `process.dlopen` and speaks the same JSON objects through it. Events reach JavaScript through a
  thread-safe function. `close` waits up to 3 s for the node to let its files go, so Remove can delete
  them at once.
- **The option.** `engine.separateTailscale` (Settings → About → Engine, off by default) runs the same
  addon in a process of its own: the engine's own executable as Node (`ELECTRON_RUN_AS_NODE=1` under
  Electron), relaying over stdin and stdout (`RELAY`). It is read at each start, so it applies the next
  time Tailscale connects. Where the Tailscale app is installed it means nothing.
- **Building it** needs a C compiler (`buildTailnet.mjs`): `CC`, Xcode's `clang`, Linux's `gcc`, or on
  Windows a MinGW compiler on the PATH, else llvm-mingw 20261202, downloaded and checked against its
  published SHA-256. A newer addon is put beside one a running engine holds, and the old one moved aside
  (`replaceLoaded`); installers ship only the addon.

**Verified (Windows x64).** The addon loads in Node 26, in Electron's main process and in Electron as
Node, and comes up to Tailscale's sign-in page in each. `tailnetHelper.test.ts` with
`JAIRA_TAILNET_LIVE=1`: in this process and in a separate one, a sign-in page from Tailscale's control
plane, then stopped and its files removed. The pure-Go packages compile for all six platforms. Not run
here: the addon's build and load on macOS and Linux (`.github/workflows/tailnet.yml` does), and a
sign-in carried through to `running`.

## Amendment, 2026-12-04: the phone on its tailnet

The person: "jaira on my iphone doesnt see jaira running on this machine (and vice versa) theyre both
signed in to the same tailnet". Looked at from the PC (`jaira machine list`): both were on the tailnet,
and the iPhone (`jaira-an-iphone`) online while JaiRA was open on it. Three things kept them apart:

- The phone was paired only with `desktop-vuvo7fl`, this PC's JaiRA before its identity was made anew
  (2026-11-20; it is `desktop-jlotc3r` now). That name is gone from the tailnet, and the phone kept
  dialling it.
- The phone could not list its tailnet's devices: §6's list was never built. It found a machine only on
  its Wi-Fi while that machine showed Pair a phone, or by an address typed.
- A phone answers nothing on the tailnet, so the PC listed it as a device where "JaiRA isn't open".

What this builds of §6 (the person, asked whether to: "Yes, build it"):

- **The phone's Tailscale lists the tailnet** (`packages/tailnet/mobile/phone.go`'s `Devices`: the
  desktop helper's fields, and the phone's own name and login). While Settings → Machines shows the
  phone's machines, the phone's Tailscale is started — a phone never signed in is offered **Sign in to
  Tailscale**, its page opened on the phone — and every online device is asked for `/.well-known/jaira`
  through the node's proxy, where a machine asks (`client/bridges/tailnetMachines.ts`), now and every
  half minute, and on **Look again**. The JaiRA machines found are listed under **On your tailnet**, above
  the Wi-Fi search, each with Pair; how many other devices are online without JaiRA is said.
- **Pair from the phone.** A machine that allows auto pair, signed in to Tailscale as the phone's
  account, pairs with no code: the phone sends `pair-auto` with its device, its tailnet address and a
  nonce; the machine checks that address is an online device of its account, and asks it back there
  (`pair-auto-check`), which the phone's node confirms only for that machine and nonce, once, for a minute
  (`ExpectAutoCheck`). Then the machine issues the phone a token as a code would. Otherwise — another
  account, auto pair not allowed, or refused — the machine is asked to show a code (`pair-ask` as a
  device), typed on the phone (`pair`). The pairing is kept as one reached through the phone's Tailscale.
- **The phone answers as a phone** on plain HTTP port 80 of its tailnet address (`Announce`):
  `/.well-known/jaira` with its device id, name and system, which the machines' probe already read. A
  machine lists it as "iOS phone · JaiRA open", with no Pair of its own: "Pair it from the phone". §5's
  "Pair on a machine makes the phone show it" stays unbuilt; the phone refuses a `pair-ask` and says so.
- **Unpair holds for phones too.** A phone unpaired by hand is declined on that machine: its auto pair is
  refused, Pair on the phone asks for a code, and pairing by the code takes it off the list.
- **A pairing gone from the tailnet says so.** A phone's machine reached through the tailnet whose name
  no device has any more, and which is not among the machines found, says "Not on your tailnet any
  more — JaiRA there may have a new name now. Forget it, and pair with it again from the list below".

**Verified.** `packages/tailnet/mobile/phone_test.go`: `/.well-known/jaira` once announced; an
announcement that is not a phone's refused; `pair-auto-check` confirmed only for the machine and nonce
expected, once, in time; `pair-ask` and anything else refused; nothing listed or announced with no node.
`app/test/phoneTailnet.test.ts`, real engines on the loopback tailnet and a phone stand-in answering as
`phone.go` does: each lists the other, the machine with no Pair for the phone; auto pair with no code,
the token taken at hello; a code from a machine that does not allow it or is another account's; an auto
pair the phone did not ask for, or from an address that is no device, refused; a phone unpaired by hand
asked for a code; a pairing gone from the tailnet. `phoneTailnetWords.test.ts`: the section's words.

**Not seen.** Any of it on the iPhone: the iOS framework is built from `packages/tailnet/mobile` on a Mac
(`modules/jaira-net/build.mjs`), so it needs a nightly with it. The Swift and Kotlin additions were not
compiled here. A build of the app without the new functions says "update it" in the list.
