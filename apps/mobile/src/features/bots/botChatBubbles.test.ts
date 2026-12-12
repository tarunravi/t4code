import { expect, it } from "vite-plus/test";

import { botReactionMessage } from "@t3tools/client-runtime/state/bot-chat";
import { indexBotActivity } from "@t3tools/client-runtime/state/models";
import { applyOrchestrationV2ThreadTextDelta } from "@t3tools/client-runtime/state/orchestration-v2-projection";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { themeColorContrastRatio } from "../../lib/mobileTheme";
import { makeThreadShellFixture } from "../../test-fixtures";
import { botHelperHistory, botListActivity, botLiveStatus, botTimeline } from "./botLiveActivity";
import {
  botBubbleColor,
  botChatBubbles,
  botSendFill,
  botUserBubble,
  withMessageReactions,
} from "./botChatBubbles";

it("keeps user and bot lines and drops everything else", () => {
  expect(
    botChatBubbles([
      { item: { type: "user_message", messageId: "u1", text: "  Hello  " } },
      { item: { type: "reasoning", messageId: "r1", text: "thinking" } },
      { item: { type: "tool_call", messageId: "t1", text: "ls" } },
      { item: { type: "assistant_message", messageId: "a1", text: "Hi Sam" } },
      { item: { type: "assistant_message", messageId: "a2", text: "   " } },
      {
        item: {
          type: "user_message",
          messageId: "u2",
          text: "from Kai",
          senderThreadId: "bot-main:kai",
        },
      },
    ]),
  ).toEqual([
    { id: "u1", side: "user", text: "Hello" },
    { id: "a1", side: "bot", text: "Hi Sam" },
    { id: "u2", side: "bot", text: "from Kai" },
  ]);
  expect(
    botChatBubbles(
      [
        {
          item: {
            type: "user_message",
            messageId: "u2",
            text: "from Kai",
            senderThreadId: "bot-main:kai",
          },
        },
      ],
      (senderThreadId) => (senderThreadId === "bot-main:kai" ? "Kai" : null),
    ),
  ).toEqual([{ id: "u2", side: "from", name: "Kai", text: "from Kai" }]);
});

it("picks a gray bot bubble for each theme and the bot's own colour for the person", () => {
  expect(botBubbleColor("light")).toBe("#F0F0F0");
  expect(botBubbleColor("dark")).toBe("#2A2A2A");
  const blue = botUserBubble({ color: "blue", handle: "appy" });
  expect(blue.fill).toBe("#2A92FE");
  expect(themeColorContrastRatio(blue.text, blue.fill)).toBeGreaterThanOrEqual(4.5);
  const black = botUserBubble({ color: "black", handle: "wren" });
  expect(black.fill).toBe("#1C1C1E");
  expect(themeColorContrastRatio(black.text, black.fill)).toBeGreaterThanOrEqual(4.5);
  expect(botSendFill({ color: "teal", handle: "kai" }).fill).toBe("#1CC3B0");
  expect(botSendFill({ color: "black", handle: "wren" })).toEqual({
    fill: "#2A92FE",
    icon: "#FFFFFF",
  });
});

it("keeps a message to another bot as its own line", () => {
  expect(
    botChatBubbles([
      {
        item: {
          id: "m1",
          type: "dynamic_tool",
          status: "completed",
          toolName: "mcp__t3-code__message_bot",
          title: null,
          input: { bot: "Desk Helper", message: "Hello" },
          output: {
            status: "replied",
            bot: { id: "bot-desk", handle: "desk-helper", name: "Desk Helper" },
            reply: "Hi",
          },
        },
      },
    ]),
  ).toEqual([{ id: "m1", side: "messaged", name: "Desk Helper" }]);
});

const threadId = ThreadId.make("bot-main:test");
const runId = RunId.make("run");
const messageId = MessageId.make("reply");
const now = DateTime.makeUnsafe(1000);
const run = {
  id: runId,
  threadId,
  status: "running",
  startedAt: now,
  completedAt: null,
} as OrchestrationV2Run;
const reply = {
  type: "assistant_message",
  id: TurnItemId.make("answer"),
  messageId,
  threadId,
  runId,
  text: "",
  status: "running",
  streaming: true,
  startedAt: now,
  updatedAt: now,
  ordinal: 1,
} as const;
const message = {
  id: messageId,
  threadId,
  runId,
  nodeId: null,
  role: "assistant",
  text: "",
  attachments: [],
  streaming: true,
  createdBy: "agent",
  creationSource: "provider",
  createdAt: now,
  updatedAt: now,
} as const;
function projection(...rows: Partial<OrchestrationV2TurnItem>[]) {
  const turnItems = rows.map((row, ordinal) => ({
    threadId,
    runId,
    ordinal,
    updatedAt: now,
    status: "running",
    id: TurnItemId.make(`item-${ordinal}`),
    ...row,
  })) as OrchestrationV2TurnItem[];
  const detail: Partial<OrchestrationV2ThreadProjection> = {
    thread: { id: threadId } as OrchestrationV2ThreadProjection["thread"],
    runs: [run],
    messages: [message],
    turnItems,
    visibleTurnItems: turnItems.map((item, position) => ({
      item,
      position,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: item.id,
    })),
  };
  return detail as OrchestrationV2ThreadProjection;
}
const live = {
  shell: null,
  detail: projection(),
  items: [],
  status: "live",
  connection: "connected",
  syncError: false,
  needsInput: false,
  sending: false,
} as const;

it("streams only visible replies, even when a message delta precedes the mirror", () => {
  const initial = projection({ type: "reasoning", text: "private" }, reply);
  const delta = {
    kind: "text-delta",
    target: "message",
    sequence: 1,
    id: messageId,
    occurredAt: now,
    offset: 0,
    chunk: "Hello",
  } as const;
  expect(botLiveStatus(live)).toEqual({ working: true, label: "Working" });
  for (const event of [delta, { ...delta, mirrorItemId: reply.id }]) {
    const next = applyOrchestrationV2ThreadTextDelta(initial, event)!;
    expect(botTimeline(next.visibleTurnItems, next, [], 1).bubbles).toEqual([
      { id: reply.id, side: "bot", text: "Hello" },
    ]);
    expect(botTimeline([], next, [], 1).bubbles).toEqual([]);
    expect(botLiveStatus({ ...live, items: next.visibleTurnItems, detail: next }).working).toBe(
      true,
    );
  }
});

it("summarizes actual work without tool data and emits one duration only at run completion", () => {
  const detail = projection(
    { type: "command_execution", input: "secret", title: "private", status: "completed" },
    { ...reply, text: "Checking" },
    { type: "file_search", pattern: "private" },
    { type: "command_execution", input: "stale", runId: RunId.make("previous") },
  );
  const items = detail.visibleTurnItems;
  expect(botLiveStatus({ ...live, items }).label).toBe("Searching files");
  expect(botLiveStatus({ ...live, items: items.slice(0, 2) }).label).toBe("Working · Used 1 tool");
  expect(botTimeline(items, detail, [], 0).bubbles).toEqual([
    { id: reply.id, side: "bot", text: "Checking" },
  ]);
  const finished = {
    ...detail,
    runs: [{ ...run, status: "completed" as const, completedAt: DateTime.makeUnsafe(5000) }],
  };
  expect(botLiveStatus({ ...live, items, detail: finished }).working).toBe(false);
  expect(botTimeline(items, finished, [], 0).bubbles).toEqual([
    { id: "worked:run", side: "worked", seconds: 4 },
    { id: reply.id, side: "bot", text: "Checking" },
  ]);
});

it("keeps identical follow-ups through acknowledgement, queue replay and promotion", () => {
  const first = {
    type: "user_message",
    createdBy: "user",
    messageId,
    text: "Hello",
    attachments: [],
  } as const;
  const second = { ...first, messageId: MessageId.make("second") };
  const sent = [{ messageId: second.messageId, text: second.text, sequence: 2 }];
  const items = projection(first).visibleTurnItems;
  const queued = {
    runs: [{ ...run, status: "queued" as const, userMessageId: second.messageId }],
    messages: [
      {
        ...message,
        id: second.messageId,
        role: "user" as const,
        createdBy: "user" as const,
        text: "Hello",
      },
    ],
  };
  expect(botTimeline(items, null, sent, 1).bubbles).toHaveLength(2);
  expect(botTimeline(items, queued, [], 2).bubbles).toHaveLength(2);
  expect(botLiveStatus({ ...live, detail: queued })).toEqual({ working: true, label: "Queued" });
  const promoted = { ...queued, runs: [{ ...run, userMessageId: second.messageId }] };
  expect(botTimeline(items, promoted, sent, 3).bubbles).toHaveLength(2);
  const echoed = botTimeline(projection(first, second).visibleTurnItems, queued, sent, 2);
  expect(echoed.bubbles).toHaveLength(2);
  expect(echoed.pending).toEqual([]);
  expect(botTimeline(items, null, sent, 3).bubbles).toHaveLength(1);
});

it("stops stale progress on reconnect, requests, cancellation and failure", () => {
  expect(botLiveStatus({ ...live, connection: "reconnecting" })).toEqual({
    working: false,
    label: "Reconnecting…",
  });
  expect(botLiveStatus({ ...live, status: "cached" }).working).toBe(false);
  expect(botLiveStatus({ ...live, detail: null, sending: true }).working).toBe(true);
  expect(botLiveStatus({ ...live, syncError: true }).working).toBe(false);
  expect(botLiveStatus({ ...live, needsInput: true }).working).toBe(false);
  expect(
    botLiveStatus({
      ...live,
      shell: makeThreadShellFixture({ pendingSubagentRequest: "approval" }),
    }).working,
  ).toBe(false);
  for (const status of ["cancelled", "interrupted", "failed"] as const) {
    expect(
      botLiveStatus({ ...live, detail: { messages: [], runs: [{ ...run, status }] } }),
    ).toEqual({
      working: false,
      label: status === "failed" ? "Failed" : "Stopped",
    });
  }
});

it("keeps a child visible only for its parent and prioritizes input over working", () => {
  const shell = makeThreadShellFixture({ id: threadId, runningSubagentCount: 1 });
  const child = makeThreadShellFixture({
    id: ThreadId.make("child"),
    lineage: { rootThreadId: threadId, parentThreadId: threadId, relationshipToParent: "subagent" },
    source: { ...shell.source, status: "running" },
  });
  const bot = { environmentId: shell.environmentId, threadId, id: "bot" };
  const index = indexBotActivity([shell, child]);
  expect(botLiveStatus({ ...live, shell, detail: null }).label).toBe("Subagent work");
  const latest = { id: messageId, role: "assistant" as const, text: "Checking", updatedAt: now };
  expect(botListActivity(index, bot, true, latest)).toMatchObject({
    working: true,
    preview: "Checking",
  });
  expect(botListActivity(index, bot, false, latest).working).toBe(false);
  expect(botListActivity(index, bot, true, { ...latest, role: "system" }).preview).toBeNull();
  expect(botListActivity(index, { ...bot, threadId: "other" }, true).working).toBe(false);
  const waiting = indexBotActivity([shell, { ...child, hasPendingUserInput: true }]);
  expect(botListActivity(waiting, bot, true)).toMatchObject({
    working: false,
    indicator: "attention",
  });
});

it("keeps the open chat working after its parent stops until its own helper finishes", () => {
  const shell = makeThreadShellFixture({ id: threadId, runningSubagentCount: 0 });
  const parent = { environmentId: shell.environmentId, threadId };
  const child = makeThreadShellFixture({
    id: ThreadId.make("child"),
    title: "Review landing",
    lineage: { rootThreadId: threadId, parentThreadId: threadId, relationshipToParent: "subagent" },
    source: { ...shell.source, status: "running" },
  });
  const other = { ...child, environmentId: EnvironmentId.make("other") };
  const detail = { messages: [], runs: [{ ...run, status: "interrupted" as const }] };
  const status = (helper: typeof child) => {
    const rows = botHelperHistory(parent, [shell, helper, other], null, false);
    return botLiveStatus({
      ...live,
      shell,
      detail,
      helperWorking: rows.some((row) => row.running),
    });
  };
  expect(status(child)).toEqual({ working: true, label: "Subagent work" });
  expect(status({ ...child, source: { ...child.source, status: "completed" } })).toEqual({
    working: false,
    label: "Stopped",
  });
  expect(status({ ...child, lineage: { ...child.lineage, sideChat: true } }).working).toBe(false);
});

it("uses real projected remote tasks without leaking their prompts or duplicating loaded children", () => {
  const parent = { environmentId: EnvironmentId.make("home"), threadId };
  const remoteChild = {
    environmentId: EnvironmentId.make("away"),
    threadId: ThreadId.make("child"),
    label: "Remote",
  };
  const agent: OrchestrationV2Subagent = {
    id: NodeId.make("agent"),
    threadId,
    runId,
    parentNodeId: NodeId.make("root"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: null,
    remoteChild,
    nativeTaskRef: null,
    prompt: "Private instructions",
    title: "Check layout",
    model: null,
    status: "running",
    result: null,
    startedAt: now,
    completedAt: null,
    updatedAt: now,
  };
  const projection = { runs: [run], subagents: [agent] };
  const rows = botHelperHistory(parent, [], projection, false);
  expect(rows).toMatchObject([
    { environmentId: "away", id: "child", title: "Check layout", running: true },
  ]);
  expect(JSON.stringify(rows)).not.toContain(agent.prompt);
  expect(botHelperHistory(parent, [], projection, true)).toEqual([]);
  expect(
    botHelperHistory(
      parent,
      [],
      { ...projection, runs: [{ ...run, status: "rolled_back" }] },
      false,
    ),
  ).toEqual([]);
  const finished = makeThreadShellFixture({
    environmentId: remoteChild.environmentId,
    id: remoteChild.threadId,
    title: "Checked layout",
    delegatedFrom: { ...parent, title: "Pilot" },
  });
  expect(botHelperHistory(parent, [finished], projection, false)).toMatchObject([
    { title: "Checked layout", running: false },
  ]);
});

it("puts a thumbs up on the message it was sent for", () => {
  expect(
    withMessageReactions(
      [{ id: "a1", side: "bot", text: "Done" }],
      [{ item: { type: "user_message", text: botReactionMessage("👍", "a1") } }],
    ),
  ).toEqual([{ id: "a1", side: "bot", text: "Done", reaction: "👍" }]);
});
