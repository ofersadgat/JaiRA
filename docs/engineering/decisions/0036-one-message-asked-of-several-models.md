---
id: engineering/decisions/0036-one-message-asked-of-several-models
type: decision
status: built
updated: 2026-12-30
decides_for: [ui/components/composer, ui/components/composer-setting-chip, ui/components/model-cascade, ui/components/concurrent-band]
---

# 0036. One message asked of several models: each other model answers in a copy of the conversation, and one answer is gone on with

## The person's words

The person, 2026-12-30:

> I want to be able to select multiple models so that you can run both and compare.

Over the rounds of mockups that followed:

> we should look at the sort of UI that exists for showing multiple models outputs already, dont we
> already have UI for that? that being said, I like the compare view in B1 with the option to switch to B2.

> I like the idea of a + in the composer to add a model, but the issue is size constraints (e.g. what
> happens on mobile?)

And to whether the box replies to every model until one is chosen: "yes, reply to all".

On where what is known of a model comes from: "the model information should already be available from the
library", "you shouldnt need to hardcode anything".

## Context

- A conversation is a task whose program waits for the next message (decision 0029 §2), with one thread
  and one model answering each message. Two models cannot both be the next turn of one thread.
- A conversation can already be forked at a message: `forkTask` (`persistence/cut.ts`) copies everything
  before a point into a new task, sessions and records included.
- The run page already sets sessions that ran at once beside each other, or as tabs, with a switch (the
  [concurrent band](../../ui/components/concurrent-band.md)).

## Decision

**Each other model answers in a copy of the conversation.** The conversation's own model answers in the
conversation. A copy is a task like any other, so it streams, asks for approvals, is stopped and is
recorded with nothing new in the engine; what is new is who is sent a message, and where a copy is shown.

1. **What is asked for** is the composer's setting `also` (`ChatSettings.also`: an id, a model, a
   thinking level), beside `model`. It is the engine's to act on and is never handed to the program
   (`settingsForProgram`). A message is asked of four at most (`MAX_ASKED_MODELS`).
2. **What was asked** is the conversation's record, `TaskMeta.asked`: each copy, the first message it was
   asked (`from`), and the first it was not (`until`). Messages count the same in every copy, so message
   `k` is the same question in all of them.
3. **A copy is made where its model joins.** Asked from the first message, it is a task started as the
   conversation was. Added later, it is a fork cut at the wait for the next message. From then on each
   message goes to the conversation and to every copy still asked. One taken out is stopped, and kept to
   read.
4. **A copy is listed nowhere of its own.** Its origin is `compare`. `isConversation` is false of it,
   though it was started from Chat (`startedFromChat`) and what is said in it is the person's.
5. **Going on with one** is `chat:continueWith`. With the conversation's own answer, the others stop. With
   another's, that copy BECOMES the conversation: it takes the name, the branch and worktree, and the
   messages still waiting, and the task that was the conversation becomes a copy beside it. Nothing is
   merged or rewritten, so every model's thread stays whole. A pane's history treats the two as one place
   (`wentOnAs`), and another window left on the old task goes to the new one.
6. **Until then a reply goes to all**, and the box says so: `Reply to all 2`. Editing a message, sending
   one now and interrupting are off meanwhile: each acts on one thread.
7. **Whose answer it is** is read from the call that made it (`request.config` of its record), not from
   the composer, which says what the NEXT message is asked of. Which levels a model takes, and which
   models of two routes are the same one, come from the library's catalog.

## Consequences

- **The copies work in ONE folder**: the conversation's. Models that only talk or read do not notice. Two
  that change files change the same files, at once, and each sees the other's changes. A folder for each
  was offered (B5 of the mockups) and not taken up.
- Each model costs what it costs, and each copy that learns from corrections makes its own small calls.
- A conversation taken back to before a message forgets the models asked only what was taken back, and
  goes on with its own model alone.
- An ordinary fork of a conversation is now a conversation at once, in the Chat list, with the person's
  words marked as theirs. Before, it was neither until the project was next opened.

## Not built

- Asking another model from an answer already given, and suggesting whom to ask: neither was ruled on.
- The library keeps no readable name for a model, so names and families are still read from its id
  (`modelPicker.ts`).
