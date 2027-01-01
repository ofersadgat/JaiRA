---
id: engineering/decisions/0038-time-and-webhooks-in-workflows
type: decision
status: accepted
updated: 2026-12-30
decides_for: [engineering/contracts/ipc-channels, engineering/contracts/sqlite-schema, engineering/contracts/settings-json]
---

# 0038. Schedules and webhooks are events; a workflow can sleep, and a script's steps have names

## The person's words

The person, 2026-12-30, on a comparison with another tool's workflows:

> Schedules/webhooks sound like a good idea, but "named pools" dont really make sense as you should just
> replace/upgrade the file itself, no?

> I think we can explicitly name steps in jaira workflow ts files, no? Hmm, why doesnt JaiRA implement
> finally? Should we? We could add in a durable "sleep" too.

> all three make sense in addition to schedules/webhooks

## Context

A task could start on what a repository or another task did (`on_event`, [0010](0010-git-tools-and-events.md)),
and on nothing else: not at a time, and not because another program said so. A script could not wait for a
day without holding a call open, had to be written without `finally` around a call, and its calls were
`call_0`, `call_1`, so adding one renamed every one after it.

## Decision

1. **Both are events of the one vocabulary**, `schedule.due` and `webhook.received`. An automation, a
   workflow's guard and `wait_for_event` take them as they take a push. There is no second kind of trigger.
2. **The filter is the schedule**: `{ every: '30m' }`, or `{ at: '09:00', days: 'mon-fri' }`, in this
   computer's own time. Not cron: the person reads these lines in Settings.
3. **A schedule is worked out, not delivered.** The wait computes its next moment from the last one it took,
   which is kept (`schedule_runs`). So nothing is queued, and an interval does not drift by how long its work
   takes. Two rules on one schedule are one moment, and the first takes it.
4. **What was missed is one run**, and `missed` says how many moments went by. A time of day more than 12
   hours late is let go. JaiRA does not wake or start the computer.
5. **The events task's schedules are the project's**: editing an automation replaces that task, and the
   countdown goes on. A schedule no line names any more is forgotten.
6. **A webhook is a name and a token of its own**: `POST /hook/<workspace>/<name>/<token>` on the engine's own
   listener. The address is the credential. A wrong part, whichever it is, gets the same 404.
7. **JaiRA opens nothing to the internet.** The listener is on this computer, and on the person's tailnet
   while it is on one. A public service reaches a webhook only once the person publishes `/hook` themselves,
   and that path alone: the same listener answers paired machines.
8. **A request is kept before it is answered** (`event_queue`), since nobody can look it up again: 202 means
   it is kept over a restart. 503 means no rule waits for it, so the sender tries later. A delivery with an id
   is taken once in 24 hours. At most 1 MiB, 60 a minute, and the newest 100 kept for a task.
9. **Headers that carry credentials are not handed on**: a run's journal keeps what it was given.
10. **Neither has a switch in Settings → Events.** An automation that names a time, or a webhook, is the
    switch. `events: { "webhook.received": { "enabled": false } }` still turns one off.
11. **`sleep` is a step** (`sleep("2 days")`, `sleep({ until })`), over at the moment it named when it began.
    Closing JaiRA does not stretch it, and a crashed run that was only asleep goes on by itself.
12. **`finally` is compiled** and **a call's `label` keys its step**: declarative-ai `SCRIPTS.md` §7.

## Consequences

- A run started before a step had its `label` as its key keeps the workflow it was frozen with. Only a hand-over
  to a newer version (`SCRIPTS.md` §17.1) sees the new keys.
- A request is dropped from what is kept as its rule takes it. If JaiRA dies in the instant between that and
  the journal's record, the request is lost.
- A webhook does not check a sender's signature (`X-Hub-Signature-256`). The headers and the parsed body are
  handed over, not the exact bytes a signature is made from.

## Revisit when

- Someone needs a webhook reached from the internet without setting that up themselves.
- A sender can only be trusted by its signature.
