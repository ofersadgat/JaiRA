/**
 * A run a conversation started (the chat-started workflow mockups, 2026-10-25): which runs are the
 * conversation's children, whether the conversation itself is answering, what it all waits on, how a
 * wait reads from where you stand, and how many words a row of pills can afford.
 */
import { describe, expect, it } from "vitest";
import type { InstanceNode, PendingApproval, PendingInteraction, PendingQuestion } from "@jaira/shared/browser";
import {
  childRunFor,
  childRunsOf,
  conversationAnswering,
  fitPills,
  isProgramConversation,
  keysTo,
  openingRunAnswering,
  pillWidth,
  programWaiting,
  runningStepOf,
  scopedWaits,
  secondLine,
  stepsIn,
  stillRunningIn,
  waitCountsByLevel,
  waitsOf,
  type RunWait,
} from "../src/renderer/childRunModel";

const T = 1_000_000;
function node(id: string, stateId: string, status: InstanceNode["status"], children: InstanceNode[] = [], extra: Partial<InstanceNode> = {}): InstanceNode {
  return { instanceId: id, stateId, childKey: stateId.split("/").pop()!, status, index: 0, superseded: false, startedAt: T, children, ...extra } as InstanceNode;
}
const done = (id: string, stateId: string): InstanceNode => node(id, stateId, "completed", [], { endedAt: T + 1, operation: { kind: "prompt", status: "completed" } });

/** The person's task as it stood: a chat whose `start_task` entered `feature`, parked on `answer`. */
const answer = node("answer", "feature/product/answer", "waiting_for_user", [], { operation: { kind: "function", status: "running" }, startedAt: T + 500 });
const feature = node("feature", "feature", "running", [node("product", "feature/product", "running", [done("context", "feature/product/context"), done("draft", "feature/product/draft"), answer])]);
const root = node("root", "chat/session", "running", [feature], { operation: { kind: "prompt", status: "completed" } });
const instances = [root];

const gate = { requestId: "g", taskId: "t", project: "p", component: "choose_option", inputs: {}, config: { component: "choose_option", questions: [{}, {}, {}, {}, {}] } } as unknown as PendingInteraction;

describe("the runs a conversation started", () => {
  it("are its root's children that are not its own states", () => {
    expect(childRunsOf(instances).map((n) => n.instanceId)).toEqual(["feature"]);
    expect(childRunsOf([node("r", "feature", "running", [feature])])).toEqual([]);
    expect(childRunsOf(undefined)).toEqual([]);
  });
  it("are found from the outcome a workflow tool left", () => {
    expect(childRunFor(instances, { verb: "entered", standsAt: "feature" })?.instanceId).toBe("feature");
    expect(childRunFor(instances, { verb: "entered", standsAt: "feature/product" })?.instanceId).toBe("feature");
    expect(childRunFor(instances, { verb: "entered", standsAt: "sync" })).toBeUndefined();
  });
});

describe("whether the conversation itself is answering", () => {
  it("is not, while only a run it started holds the task — nor the record its gate keeps open", () => {
    expect(conversationAnswering(instances, true, 0)).toBe(false);
    expect(conversationAnswering(instances, true, 1)).toBe(false);
  });
  it("is, while one of its turns is, or its opening run is", () => {
    const turn = node("chat:root", "chat/session", "running", [], { operation: { kind: "prompt", status: "running" } });
    expect(conversationAnswering([{ ...root, children: [turn, feature] }], true, 1)).toBe(true);
    const between = node("chat:root", "chat/session", "completed", [], { endedAt: T + 2, operation: { kind: "prompt", status: "completed" } });
    expect(conversationAnswering([{ ...root, children: [between, feature] }], true, 1)).toBe(false);
    const opening = [{ ...root, operation: { kind: "prompt" as const, status: "running" as const } }];
    expect(conversationAnswering(opening, true, 0)).toBe(true);
    expect(conversationAnswering([node("r", "chat/session", "running")], true, 0)).toBe(true);
    expect(conversationAnswering(instances, false, 0)).toBe(false);
  });
  it("takes the index's open record as its own once the run it started has ended", () => {
    const ended = { ...feature, status: "completed" as const, endedAt: T + 3 };
    expect(conversationAnswering([{ ...root, status: "completed" as const, children: [ended] }], false, 1)).toBe(true);
  });
  it("stops the opening run only while that run, not a run it started, holds the task", () => {
    expect(openingRunAnswering(instances, true)).toBe(false);
    expect(openingRunAnswering([{ ...root, operation: { kind: "prompt" as const, status: "running" as const } }], true)).toBe(true);
    expect(openingRunAnswering([node("r", "chat/session", "running")], true)).toBe(true);
  });
});

describe("what still runs, for a rewind to wait for or stop", () => {
  it("is the workflow while only a run it started holds the task, the agent while a turn runs, both together", () => {
    expect(stillRunningIn(instances, true, 1)).toEqual({ agent: false, workflow: true });
    const turn = node("chat:root", "chat/session", "running", [], { operation: { kind: "prompt", status: "running" } });
    expect(stillRunningIn([{ ...root, children: [turn, feature] }], true, 1)).toEqual({ agent: true, workflow: true });
    expect(stillRunningIn([node("r", "chat/session", "running")], true, 0)).toEqual({ agent: true, workflow: false });
    expect(stillRunningIn([{ ...root, status: "completed" as const, children: [] }], false, 1)).toEqual({ agent: true, workflow: false });
    expect(stillRunningIn([{ ...root, status: "completed" as const, children: [] }], false, 0)).toEqual({ agent: false, workflow: false });
  });
});

describe("what it waits on", () => {
  it("is each run's asking step, with its path, the gate's questions and since when", () => {
    expect(waitsOf({ instances, gate })).toEqual([{ instanceId: "answer", path: ["feature", "product"], step: "answer", kind: "ask", note: "5 questions", since: T + 500 }]);
  });
  it("places an agent's approval in the run its instance is in, else in the conversation", () => {
    const inRun = { requestId: "a", tool: "shell", command: "git push origin x", instanceId: "draft", at: T + 9 } as unknown as PendingApproval;
    const own = { requestId: "b", tool: "web_fetch", instanceId: "chat:root", at: T + 7 } as unknown as PendingApproval;
    expect(waitsOf({ instances, approval: inRun }).find((w) => w.instanceId === "draft")).toEqual({ instanceId: "draft", path: ["feature", "product", "draft"], step: "git push", verb: "approve", kind: "approve", note: "a shell command", since: T + 9, requestId: "a" });
    expect(waitsOf({ instances, approval: own }).find((w) => w.instanceId === "chat:root")).toMatchObject({ path: [], step: "web_fetch", verb: "approve", own: true });
  });
  it("makes a gate an agent's tool call asked that call's — the conversation's own, never a run's step", () => {
    const pushGate = { requestId: "g", taskId: "t", project: "p", component: "confirm_action", inputs: {}, callId: "toolu_push", config: { prompt: "Push main to GitHub?" } } as unknown as PendingInteraction;
    const waits = waitsOf({ instances, gate: pushGate });
    expect(waits.filter((w) => w.callId !== undefined)).toEqual([{ instanceId: "", path: [], step: "Push main to GitHub?", kind: "ask", own: true, callId: "toolu_push", requestId: "g" }]);
    // The run's own asking state still waits for itself; the gate is not laid on it.
    expect(waits.filter((w) => w.callId === undefined).map((w) => w.instanceId)).toEqual(["answer"]);
  });
  it("counts an agent's questions", () => {
    const q = { requestId: "q", questions: [{}], instanceId: "chat:root", at: T } as unknown as PendingQuestion;
    expect(waitsOf({ instances, question: q }).find((w) => w.instanceId === "chat:root")).toMatchObject({ path: [], step: "answer", note: "1 question", own: true });
  });
});

const waits: RunWait[] = [
  { instanceId: "answer", path: ["feature", "product"], step: "answer", kind: "ask", note: "5 questions", since: T },
  { instanceId: "impl", path: ["feature", "implementation"], step: "git push", verb: "approve", kind: "approve", note: "a shell command", since: T },
  { instanceId: "chat", path: [], step: "shell", verb: "approve", kind: "approve", since: T },
];

describe("from where you stand", () => {
  it("in the conversation, every wait", () => {
    expect(scopedWaits(waits, [])).toEqual(waits);
  });
  it("walked into a run, only its own, their paths from inside it", () => {
    expect(scopedWaits(waits, ["feature"]).map((w) => [w.step, w.path])).toEqual([
      ["answer", ["product"]],
      ["git push", ["implementation"]],
    ]);
  });
  it("counts each crumb's level the way the sidebar does, a level including what is inside it", () => {
    expect(waitCountsByLevel(waits, ["feature"])).toEqual([3, 2]);
    expect(waitCountsByLevel(waits, [])).toEqual([3]);
  });
});

describe("a pill's second line", () => {
  const clock = (): string => "9:37 PM";
  it("says less as the level drops", () => {
    expect(secondLine(waits[0]!, 4, clock)).toBe("in feature › product · 5 questions · 9:37 PM");
    expect(secondLine(waits[0]!, 3, clock)).toBe("in product · 5 questions");
    expect(secondLine(waits[0]!, 2, clock)).toBe("5 questions");
    expect(secondLine(waits[0]!, 1, clock)).toBe("");
  });
  it("names the conversation for its own wait", () => {
    expect(secondLine(waits[2]!, 3, clock)).toBe("in this conversation");
  });
  it("ends the conversation's own wait on how long it has waited, at every level with a second line", () => {
    const own: RunWait = { ...waits[2]!, own: true };
    expect(secondLine(own, 4, clock, "4.2 seconds")).toBe("in this conversation · 4.2 seconds");
    expect(secondLine(own, 2, clock, "4.2 seconds")).toBe("in this conversation · 4.2 seconds");
    // A run's wait keeps its clock.
    expect(secondLine(waits[0]!, 4, clock, "4.2 seconds")).toBe("in feature › product · 5 questions · 9:37 PM");
  });
});

describe("fitting the pills", () => {
  it("keeps every word when there is room, and drops them together as the room shrinks", () => {
    const wide = fitPills(waits, 2000);
    expect(wide).toEqual({ level: 4, shown: 3 });
    const levels = [900, 700, 500, 300].map((room) => fitPills(waits, room).level);
    expect([...levels].sort((a, b) => b - a)).toEqual(levels);
    expect(pillWidth(waits[0]!, 1)).toBeLessThan(pillWidth(waits[0]!, 4));
  });
  it("shows what fits at the least and counts the rest", () => {
    const tight = fitPills(waits, 260);
    expect(tight.level).toBe(0);
    expect(tight.shown).toBeLessThan(3);
    expect(fitPills(waits, 0).shown).toBe(0);
  });
});

describe("the run's own words", () => {
  it("name the step it is working on, and count its steps", () => {
    const working = node("f", "feature", "running", [node("p", "feature/product", "running", [done("c", "feature/product/context"), node("x", "feature/product/explore", "running", [node("cand", "feature/product/explore/candidates", "running", [], { startedAt: T + 3 })])])]);
    expect(runningStepOf(working)).toEqual({ instanceId: "cand", path: ["feature", "product", "explore"], step: "candidates", since: T + 3 });
    expect(runningStepOf(feature)).toBeUndefined();
    expect(stepsIn(feature)).toBe(3);
    expect(keysTo(instances, "answer")).toEqual(["session", "feature", "product", "answer"]);
  });
});

describe("a conversation that is a program (decision 0029 §2)", () => {
  /** `session`: its reply done, waiting at its `input()` — the states are the program's own. */
  const waiting = [
    node("root", "session", "running", [done("reply", "session/call_0"), node("wait", "session/input", "waiting_for_user", [], { operation: { kind: "function", status: "running" } })], { operation: { kind: "function", status: "completed" } }),
  ];
  /** The same, answering: its reply in flight. */
  const answering = [node("root", "session", "running", [done("reply0", "session/call_0"), done("wait0", "session/input"), node("reply", "session/call_0", "running", [], { operation: { kind: "prompt", status: "running" } })])];
  /** Improved while it ran: the newer version, mounted under the root, waits at its `input()`. */
  const improved = [
    node("root", "session", "running", [done("reply", "session/call_0"), node("v", "session@v1a2b3c4d5e6f", "running", [node("wait", "session@v1a2b3c4d5e6f/input", "waiting_for_user", [], { childKey: "input", operation: { kind: "function", status: "running" } })], { childKey: "$version" })]),
  ];

  it("has no runs it started among its own states, a newer version of itself included", () => {
    for (const tree of [waiting, answering, improved]) {
      expect(isProgramConversation(tree)).toBe(true);
      expect(childRunsOf(tree)).toEqual([]);
      expect(waitsOf({ instances: tree })).toEqual([]);
    }
    expect(isProgramConversation(instances)).toBe(false);
  });

  it("is not answering, and nothing of it still runs, while all it does is wait for the next message", () => {
    expect(programWaiting(waiting)).toBe(true);
    expect(programWaiting(improved)).toBe(true);
    // The wait holds its call open as a gate does — what the index counts — and that is no answer.
    expect(conversationAnswering(waiting, true, 1)).toBe(false);
    expect(stillRunningIn(waiting, true, 1)).toEqual({ agent: false, workflow: false });
    expect(stillRunningIn(improved, true, 1)).toEqual({ agent: false, workflow: false });
  });

  it("is answering while its reply is in flight — the agent, never a workflow it started", () => {
    expect(programWaiting(answering)).toBe(false);
    expect(openingRunAnswering(answering, true)).toBe(true);
    expect(stillRunningIn(answering, true, 1)).toEqual({ agent: true, workflow: false });
  });
});
