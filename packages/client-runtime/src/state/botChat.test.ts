import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { compactDynamicToolOutput } from "@t3tools/shared/toolOutput";
import { describe, expect, it } from "vite-plus/test";

import {
  botActivity,
  botExchange,
  botForExchange,
  buildBotChatEntries,
  helperNames,
  pendingBotUserTexts,
  messageReceipt,
  workStepsFromItems,
  isMessageBotItem,
  receivedSideMessages,
  sameBot,
  sentSideConversation,
  workedSeconds,
} from "./botChat.ts";
import {
  projectBotDeliveries,
  botDeliveryConversation,
  insertBotMarkers,
} from "./botDeliveries.ts";
import { botReactionFromMessage, botReactionMessage } from "./botReaction.ts";

const base = (id: string, status: OrchestrationV2TurnItem["status"] = "completed") => ({
  id,
  threadId: "lumi-main",
  runId: "run-1",
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 0,
  status,
  title: null,
  startedAt: null,
  completedAt: null,
  updatedAt: "2026-11-30T00:00:00.000Z",
});

const user = (id: string, text: string) => ({
  ...base(id),
  type: "user_message",
  creationSource: "mcp",
  text,
});
const reply = (id: string, text: string, streaming = false) => ({
  ...base(id),
  type: "assistant_message",
  text,
  streaming,
});
const shell = (id: string, input: string, output: string, exitCode = 0) => ({
  ...base(id),
  type: "command_execution",
  input,
  output,
  exitCode,
});
const mcp = (id: string, toolName: string, output: unknown) => ({
  ...base(id),
  type: "dynamic_tool",
  toolName,
  input: { q: 1 },
  output,
});
const helper = (id: string, title: string | null, result: string | null, status = "completed") => ({
  ...base(id, status as OrchestrationV2TurnItem["status"]),
  type: "subagent",
  title,
  driver: "codex",
  result,
  progress: undefined,
});

const entriesOf = (items: ReadonlyArray<unknown>) =>
  buildBotChatEntries(items.map((item) => ({ item: item as OrchestrationV2TurnItem })));

describe("botActivity", () => {
  it("uses a sentence title as the live one-liner", () => {
    const entries = entriesOf([
      {
        ...mcp("t1", "read_file", null),
        title: "Checking the apartment details",
        status: "running",
      },
    ]);
    const tools = entries.find((entry) => entry.kind === "tools");
    expect(tools?.kind).toBe("tools");
    if (tools?.kind !== "tools") return;
    expect(botActivity(tools.tools[0]!)).toEqual({
      kind: "phrase",
      text: "Checking the apartment details",
    });
  });

  it("names a web search by its query when there is no sentence", () => {
    const entries = entriesOf([
      {
        ...base("w1", "running"),
        type: "web_search",
        patterns: ["u district apartments"],
        results: [],
      },
    ]);
    const tools = entries.find((entry) => entry.kind === "tools");
    if (tools?.kind !== "tools") throw new Error("expected tools");
    expect(botActivity(tools.tools[0]!)).toEqual({
      kind: "web",
      query: "u district apartments",
    });
  });
});

describe("buildBotChatEntries", () => {
  it("keeps user messages and bot replies in order", () => {
    const entries = entriesOf([user("u1", "hi"), reply("a1", "Hello!")]);
    expect(entries.map((entry) => entry.kind)).toEqual(["user", "bot"]);
    expect(entries[0]).toMatchObject({ kind: "user", text: "hi", attachments: [] });
    expect(entries[1]).toMatchObject({ kind: "bot", text: "Hello!", streaming: false });
  });

  it("keeps a sent image when the message has no caption", () => {
    const image = {
      type: "image" as const,
      id: "img1",
      name: "photo.png",
      mimeType: "image/png",
      sizeBytes: 12,
    };
    const entries = entriesOf([
      {
        ...user("u1", ""),
        attachments: [image],
      },
    ]);
    expect(entries).toMatchObject([{ kind: "user", text: "", attachments: [image] }]);
  });

  it("folds a run of tool calls into one block of one-line results", () => {
    const entries = entriesOf([
      user("u1", "pull the accounts"),
      shell("t1", "ls accounts", "a.csv\nb.csv\n62 accounts"),
      mcp("t2", "mcp__salesforce__list_accounts", {
        content: [{ type: "text", text: "62 pulled" }],
      }),
      { ...shell("t3", "false", "Command failed", 1), status: "failed" },
      reply("a1", "Done."),
    ]);
    expect(entries.map((entry) => entry.kind)).toEqual(["user", "tools", "bot"]);
    const tools = entries[1]!.kind === "tools" ? entries[1]!.tools : [];
    expect(
      tools.map((tool) => [tool.kind, tool.name, tool.result, tool.state, tool.action]),
    ).toEqual([
      ["shell", null, "62 accounts", "done", "ls accounts"],
      ["tool", "salesforce list accounts", "62 pulled", "done", "salesforce list accounts"],
      ["shell", null, "exit 1", "failed", "false"],
    ]);
    expect(tools[0]!.detail).toBe("$ ls accounts\na.csv\nb.csv\n62 accounts");
    expect(tools[2]!.detail).toBe("$ false\nCommand failed");
  });

  it("credits a run of helpers in one block", () => {
    const entries = entriesOf([
      helper("h1", "Account Manager", "Sent the Acme threads."),
      helper("h2", "Chief", null, "running"),
      helper("h3", "Account Manager", "Also Globex."),
    ]);
    expect(entries).toHaveLength(1);
    const helpers = entries[0]!.kind === "helpers" ? entries[0]!.helpers : [];
    expect(helpers.map((entry) => [entry.name, entry.state])).toEqual([
      ["Account Manager", "done"],
      ["Chief", "running"],
      ["Account Manager", "done"],
    ]);
    expect(helperNames(helpers, "Helper")).toEqual(["Account Manager", "Chief"]);
  });

  it("names an untitled helper by its provider", () => {
    const entries = entriesOf([helper("h1", null, "ok")]);
    expect(entries[0]).toMatchObject({ kind: "helpers", helpers: [{ name: "Codex" }] });
  });

  it("leaves provider system notices out of the conversation", () => {
    const entries = entriesOf([
      user("u1", "Can you read my emails?"),
      {
        ...base("n1"),
        type: "system_notice",
        level: "info",
        message:
          "The monarch-money MCP server is not logged in. Run `codex mcp login monarch-money`.",
      },
      reply("a1", "I'll check what Gmail access is available here."),
    ]);
    expect(entries.map((entry) => [entry.kind, "text" in entry ? entry.text : null])).toEqual([
      ["user", "Can you read my emails?"],
      ["bot", "I'll check what Gmail access is available here."],
    ]);
  });

  it("leaves reasoning and empty replies out, but keeps a reply that is still streaming", () => {
    const entries = entriesOf([
      { ...base("r1"), type: "reasoning", text: "thinking", streaming: false },
      reply("a0", "  "),
      reply("a1", "", true),
    ]);
    expect(entries).toMatchObject([
      { kind: "bot", id: "a1", itemId: "a1", runId: "run-1", text: "", streaming: true },
    ]);
  });

  it("times a run of tool calls from the first start to the last finish", () => {
    const timed = (id: string, start: string, end: string) => ({
      ...shell(id, "ls", "ok"),
      startedAt: DateTime.makeUnsafe(start),
      completedAt: DateTime.makeUnsafe(end),
    });
    const entries = entriesOf([
      timed("t1", "2026-11-30T00:00:00.000Z", "2026-11-30T00:00:04.000Z"),
      timed("t2", "2026-11-30T00:00:05.000Z", "2026-11-30T00:00:12.400Z"),
    ]);
    const tools = entries[0]!;
    expect(tools.kind === "tools" ? workedSeconds(tools) : "not tools").toBe(12);
  });

  it("has no worked time while a step runs", () => {
    const entries = entriesOf([{ ...shell("t1", "ls drafts", "draft.md"), status: "running" }]);
    const tools = entries[0]!;
    expect(tools.kind === "tools" ? workedSeconds(tools) : "not tools").toBeNull();
    expect(tools).toMatchObject({
      kind: "tools",
      tools: [{ state: "running", result: "ls drafts", detail: "$ ls drafts\ndraft.md" }],
    });
  });

  it("names a tool's target by file name, and an edit by its file's name", () => {
    const entries = entriesOf([
      {
        ...base("r1"),
        type: "dynamic_tool",
        toolName: "Read",
        input: { path: "/Users/someone/project/src/module0.ts" },
        output: [{ type: "content", content: { type: "text", text: "export const a = 1;" } }],
      },
      {
        ...base("e1"),
        type: "file_change",
        fileName: "/Users/someone/project/src/module0.ts",
        additions: 2,
        deletions: 1,
      },
    ]);
    const tools = entries[0]!.kind === "tools" ? entries[0]!.tools : [];
    expect(tools.map((tool) => tool.result)).toEqual(["module0.ts", "module0.ts +2 −1"]);
    expect(tools[0]!.detail).toContain("export const a = 1;");
  });

  it("turns a message_bot call into an exchange with the reply it got", () => {
    const entries = entriesOf([
      {
        ...base("m1"),
        type: "dynamic_tool",
        toolName: "mcp__t3-code__message_bot",
        input: { bot: "@kai", message: "Is the build green?" },
        output: {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status: "replied",
                bot: { id: "bot-kai", handle: "kai", name: "Kai" },
                reply: "Green across the board.",
              }),
            },
          ],
        },
      },
      {
        ...base("m2", "running"),
        type: "dynamic_tool",
        toolName: "message_bot",
        input: { bot: "Kai", message: "And the deploy?" },
        output: null,
      },
      {
        ...base("m3"),
        type: "dynamic_tool",
        toolName: "mcp__t3-code__message_bot",
        input: { bot: "lumi", message: "Hi me" },
        output: { code: "invalid_request", message: "A bot can't message itself." },
      },
    ]);
    expect(entries.map((entry) => entry.kind)).toEqual(["messaged", "messaged", "tools"]);
    const [sent, running, refused] = entries.map((entry) =>
      entry.kind === "messaged" ? entry.exchange : null,
    );
    expect(sent).toMatchObject({
      target: "@kai",
      targetId: "bot-kai",
      targetName: "Kai",
      message: "Is the build green?",
      reply: "Green across the board.",
      state: "done",
    });
    expect(running).toMatchObject({ reply: null, state: "running" });
    expect(refused).toBeNull();
    expect(sameBot(sent!, running!)).toBe(true);
  });

  it("reads the summary the server sends clients instead of the full result", () => {
    const wire = (output: unknown) =>
      compactDynamicToolOutput(output, "mcp__t3-code__message_bot") ?? null;
    const reply = JSON.stringify({
      status: "replied",
      bot: { id: "bot-kai", handle: "kai", name: "Kai" },
      threadId: "bot-main:kai",
      reply: `Green. ${"x".repeat(7_000)}`,
    });
    const refusal = JSON.stringify({ code: "invalid_request", message: "Kai is waiting on you." });
    const entries = entriesOf([
      {
        ...base("w1"),
        type: "dynamic_tool",
        toolName: "mcp__t3-code__message_bot",
        input: { bot: "Kai", message: "Is the build green?" },
        output: wire([{ type: "text", text: reply }]),
      },
      {
        ...base("w2"),
        type: "dynamic_tool",
        toolName: "mcp__t3-code__message_bot",
        input: { bot: "Kai", message: "Again?" },
        output: wire([{ type: "text", text: refusal }]),
      },
    ]);
    const [sent, refused] = entries.map((entry) =>
      entry.kind === "messaged" ? entry.exchange : null,
    );
    expect(sent).toMatchObject({ targetId: "bot-kai", targetName: "Kai", state: "done" });
    expect(sent!.reply).toMatch(/^Green\. x+…$/u);
    expect(refused).toBeNull();
    expect(entries[1]?.kind).toBe("tools");
  });

  it("marks a message another thread's agent sent as inbound, never as the user's", () => {
    const entries = entriesOf([
      {
        ...user("u1", "Is the build green?"),
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: "bot-main:lumi",
      },
      { ...user("u2", "thanks"), createdBy: "user", creationSource: "web" },
    ]);
    expect(entries[0]).toMatchObject({
      kind: "inbound",
      text: "Is the build green?",
      senderThreadId: "bot-main:lumi",
    });
    expect(entries[1]).toMatchObject({ kind: "user", text: "thanks" });
  });
});

const messageBot = (id: string, bot: string, message: string, reply: string | null) => ({
  ...base(id, reply === null ? "running" : "completed"),
  type: "dynamic_tool",
  toolName: "mcp__t3-code__message_bot",
  input: { bot, message },
  output:
    reply === null
      ? null
      : {
          botMessage: {
            status: "replied",
            bot: { id: `bot-${bot}`, handle: bot, name: bot },
            reply,
          },
        },
});

describe("bot exchanges", () => {
  it("recognizes the built-in message_bot but ignores unrelated tools with the same suffix", () => {
    expect(
      isMessageBotItem(
        mcp("fake", "mcp__third_party__message_bot", null) as unknown as OrchestrationV2TurnItem,
      ),
    ).toBe(false);
    const item = messageBot("m1", "kai", "hi", "hey") as unknown as OrchestrationV2TurnItem;
    expect(isMessageBotItem(item)).toBe(true);
    expect(isMessageBotItem({ ...item, toolName: "read_file" } as OrchestrationV2TurnItem)).toBe(
      false,
    );
    expect(botExchange(user("u1", "hi") as unknown as OrchestrationV2TurnItem)).toBeNull();
  });

  it("finds the target bot by id, then by handle or name", () => {
    const bots = [
      { id: "bot-kai", handle: "kai", name: "Kai" },
      { id: "bot-lumi", handle: "lumi", name: "Lumi" },
    ];
    const answered = botExchange(
      messageBot("m1", "kai", "hi", "hey") as unknown as OrchestrationV2TurnItem,
    )!;
    expect(botForExchange(bots, answered)?.name).toBe("Kai");
    const pending = botExchange(
      messageBot("m2", "@Lumi", "hi", null) as unknown as OrchestrationV2TurnItem,
    )!;
    expect(botForExchange(bots, pending)?.name).toBe("Lumi");
    const unknown = botExchange(
      messageBot("m3", "Grok", "hi", null) as unknown as OrchestrationV2TurnItem,
    )!;
    expect(botForExchange(bots, unknown)).toBeNull();
  });

  it("gathers every exchange with the same bot into one side conversation", () => {
    const entries = entriesOf([
      messageBot("m1", "kai", "Build green?", "Yes."),
      user("u1", "thanks"),
      messageBot("m2", "lumi", "Lunch?", "Sure."),
      messageBot("m3", "kai", "Deploy?", null),
    ]);
    const side = sentSideConversation(entries, "m3");
    expect(side?.anchor.target).toBe("kai");
    expect(side?.messages.map((message) => [message.from, message.text, message.state])).toEqual([
      ["first", "Build green?", "done"],
      ["second", "Yes.", "done"],
      ["first", "Deploy?", "done"],
      ["second", null, "running"],
    ]);
    expect(sentSideConversation(entries, "missing")).toBeNull();
  });

  it("matches persisted deliveries by id across all three tools and leaves other turns in place", () => {
    const bots = [
      { id: "bots", name: "Bots" },
      { id: "kai", name: "Kai" },
    ];
    const delivery = {
      messageId: "bot-message:one",
      senderThreadId: "thread:delegated-task:helper",
      sourceThreadId: "source",
      targetThreadId: "target",
      fromBotId: "bots",
      toBotId: "kai",
      runId: "run",
      createdAt: "2026-12-11T00:00:00Z",
      replyItemId: "reply",
      state: "done" as const,
      message: "Same words",
      reply: "Actual answer",
    };
    const incoming = projectBotDeliveries([delivery], "target", bots);
    const outgoing = projectBotDeliveries([delivery], "source", bots);
    const keep = (item: unknown) => incoming.keep({ item: item as OrchestrationV2TurnItem });
    expect(keep({ ...user("row", delivery.message), messageId: delivery.messageId })).toBe(false);
    expect(keep({ ...user("row", delivery.message), messageId: "human" })).toBe(true);
    expect(keep(reply("reply", delivery.reply))).toBe(false);
    expect(keep(reply("unrelated", delivery.reply))).toBe(true);
    const keepTool = (tool: string, data: object) =>
      outgoing.keep({
        item: mcp(
          "tool",
          tool,
          compactDynamicToolOutput(data, tool),
        ) as unknown as OrchestrationV2TurnItem,
      });
    expect(keepTool("mcp__t3_code__t3_thread_send", { messageId: delivery.messageId })).toBe(false);
    expect(keepTool("t3_bot_send", { runId: "run" })).toBe(false);
    expect(keepTool("message_bot", { handoffId: "one", status: "replied" })).toBe(false);
    expect(keepTool("t3_thread_send", { messageId: "another" })).toBe(true);
    expect(keepTool("mcp__other__t3_thread_send", { messageId: delivery.messageId })).toBe(true);
    const pending = {
      item: messageBot(
        "waiting",
        "kai",
        delivery.message,
        null,
      ) as unknown as OrchestrationV2TurnItem,
    };
    const active = projectBotDeliveries(
      [{ ...delivery, state: "running", senderThreadId: "source" }],
      "source",
      bots,
    );
    expect(active.keep(pending)).toBe(false);
    expect(outgoing.keep(pending)).toBe(true);
    expect(incoming.markers.map((m) => m.peer.name)).toEqual(["Bots"]);
    expect(outgoing.markers.map((m) => m.peer.name)).toEqual(["Kai"]);
    expect(projectBotDeliveries([delivery], "another-chat", bots).markers).toEqual([]);
    expect(
      projectBotDeliveries([{ ...delivery, fromBotId: "kai" }], "target", bots).markers,
    ).toEqual([]);
    expect(projectBotDeliveries([delivery], "target", bots.slice(1)).markers).toEqual([]);
    expect(botDeliveryConversation(bots, delivery)?.messages.map((m) => m.text)).toEqual([
      delivery.message,
      delivery.reply,
    ]);
    expect(
      botDeliveryConversation(bots, { ...delivery, state: "shared" })?.messages.map((m) => m.text),
    ).toEqual([delivery.message]);
    const times = new Map([
      ["a", 0],
      ["b", Date.parse(delivery.createdAt) + 1],
    ]);
    expect(
      insertBotMarkers([{ id: "a" }, { id: "b" }], times, incoming.markers, (m) => m).map(
        (m) => m.id,
      ),
    ).toEqual(["a", "delivery:bot-message:one", "b"]);
  });

  it("does not infer a bot from user text or claim an existing turn after a steer", () => {
    const inbound = {
      ...user("i", "Bots messaged you"),
      createdBy: "agent",
      senderThreadId: "bot-main:kai",
    };
    for (const changed of [
      { createdBy: "user" },
      { creationSource: "server" },
      { linkedSender: {} },
      { senderThreadId: "lumi-main" },
    ]) {
      expect(entriesOf([{ ...inbound, ...changed }])[0]?.kind).toBe("user");
    }
    const entries = entriesOf([{ ...inbound, inputIntent: "steer" }, reply("r", "Private")]);
    expect(receivedSideMessages(entries, () => true, true).map((m) => m.text)).toEqual([
      inbound.text,
    ]);
  });

  it("pairs each message another bot sent with the reply that followed", () => {
    const inbound = (id: string, text: string, senderThreadId: string, runId = "run-1") => ({
      ...user(id, text),
      runId,
      createdBy: "agent",
      senderThreadId,
    });
    const entries = entriesOf([
      inbound("i1", "FYI the Sparks are offline.", "bot-main:grok"),
      reply("a1", "Noted."),
      { ...user("u1", "what was that?"), runId: "run-2" },
      { ...reply("a2", "Grok told me the Sparks are offline."), runId: "run-2" },
      inbound("i2", "Ping from someone else", "bot-main:kai", "run-3"),
      inbound("i3", "Back online.", "bot-main:grok", "run-4"),
    ]);
    const fromGrok = (threadId: string) => threadId === "bot-main:grok";
    expect(
      receivedSideMessages(entries, fromGrok, true).map((message) => [
        message.from,
        message.text,
        message.state,
      ]),
    ).toEqual([
      ["first", "FYI the Sparks are offline.", "done"],
      ["second", "Noted.", "done"],
      ["first", "Back online.", "done"],
      ["second", null, "running"],
    ]);
    expect(receivedSideMessages(entries, fromGrok, false)).toHaveLength(3);
  });

  it("uses the answering run's final answer even when more commentary follows", () => {
    const entries = entriesOf([
      {
        ...user("i1", "Is the build green?"),
        runId: "run-1",
        createdBy: "agent",
        senderThreadId: "bot-main:kai",
      },
      { ...reply("a1", "Let me check."), phase: "commentary" },
      { ...reply("a2", "Green across the board."), phase: "final_answer" },
      { ...reply("a3", "One more update."), phase: "commentary" },
      { ...reply("a4", "A background notification."), delivery: "async" },
    ]);
    expect(
      receivedSideMessages(entries, (threadId) => threadId === "bot-main:kai", false).map(
        (message) => [message.from, message.text, message.state],
      ),
    ).toEqual([
      ["first", "Is the build green?", "done"],
      ["second", "Green across the board.", "done"],
    ]);
  });

  it("keeps a received message unanswered when its run has only intermediate text", () => {
    const entries = entriesOf([
      { ...user("i1", "Ping."), createdBy: "agent", senderThreadId: "bot-main:kai" },
      { ...reply("a1", "Checking."), phase: "commentary" },
      { ...reply("a2", "So far…"), phase: "partial_answer" },
    ]);
    const fromKai = (threadId: string) => threadId === "bot-main:kai";
    expect(receivedSideMessages(entries, fromKai, false).map((message) => message.text)).toEqual([
      "Ping.",
    ]);
  });

  it("doesn't take another turn's message as the reply", () => {
    const entries = entriesOf([
      {
        ...user("i1", "Ping."),
        runId: "run-1",
        createdBy: "agent",
        senderThreadId: "bot-main:kai",
      },
      { ...user("u1", "hi"), runId: "run-2" },
      { ...reply("a1", "Hi!"), runId: "run-2" },
    ]);
    const fromKai = (threadId: string) => threadId === "bot-main:kai";
    expect(
      receivedSideMessages(entries, fromKai, false).map((message) => [
        message.from,
        message.text,
        message.state,
      ]),
    ).toEqual([["first", "Ping.", "done"]]);
    expect(
      receivedSideMessages(entries, fromKai, true).map((message) => [
        message.from,
        message.text,
        message.state,
      ]),
    ).toEqual([
      ["first", "Ping.", "done"],
      ["second", null, "running"],
    ]);
  });

  it("shows the answering run's failure where the reply would be", () => {
    const entries = entriesOf([
      {
        ...user("i1", "Ping."),
        runId: "run-1",
        createdBy: "agent",
        senderThreadId: "bot-main:kai",
      },
      {
        ...base("e1"),
        type: "error",
        failure: { message: "The turn crashed." },
      },
    ]);
    expect(
      receivedSideMessages(entries, (threadId) => threadId === "bot-main:kai", false).map(
        (message) => [message.from, message.text, message.note, message.state],
      ),
    ).toEqual([
      ["first", "Ping.", null, "done"],
      ["second", null, "The turn crashed.", "failed"],
    ]);
  });

  it("does not guess a reply to an inbound entry without a run", () => {
    const entries = entriesOf([
      {
        ...user("i1", "Ping."),
        runId: null,
        createdBy: "agent",
        senderThreadId: "bot-main:kai",
      },
      { ...reply("a1", "Pong."), runId: "run-9" },
    ]);
    expect(
      receivedSideMessages(entries, (threadId) => threadId === "bot-main:kai", false).map(
        (message) => [message.from, message.text, message.state],
      ),
    ).toEqual([["first", "Ping.", "done"]]);
  });

  it("lists a bot's own commands newest first", () => {
    const at = DateTime.makeUnsafe("2026-12-09T18:00:00.000Z");
    const steps = workStepsFromItems([
      { ...shell("c1", "ls accounts", ""), updatedAt: at, completedAt: at },
      { ...shell("c2", "pwd", "/tmp"), status: "running" as const, updatedAt: at, startedAt: at },
    ] as unknown as ReadonlyArray<OrchestrationV2TurnItem>);
    expect(steps.map((step) => [step.action, step.state])).toEqual([
      ["pwd", "running"],
      ["ls accounts", "done"],
    ]);
  });

  it("hides a reaction turn and keeps the message it points at", () => {
    const text = botReactionMessage("👍", "reply-1");
    expect(botReactionFromMessage(text)).toEqual({ emoji: "👍", messageId: "reply-1" });
    const entries = entriesOf([
      user("ask", "How is Rowan?"),
      reply("reply-1", "The rig is off."),
      user("react", text),
    ]);
    expect(entries.map((entry) => entry.kind)).toEqual(["user", "bot"]);
    expect(entries.some((entry) => entry.kind === "user" && entry.text.includes("thumbs up"))).toBe(
      false,
    );
  });

  it("keeps a delivered or seen receipt and ignores every other status", () => {
    expect(messageReceipt("delivered")).toBe("delivered");
    expect(messageReceipt("seen")).toBe("seen");
    expect(messageReceipt("completed")).toBeNull();
    const seen = entriesOf([user("ask", "How is Rowan?")]).find((entry) => entry.kind === "user");
    expect(seen?.kind === "user" ? seen.receipt : "missing").toBeUndefined();
  });
});

describe("pendingBotUserTexts", () => {
  it("keeps a new line", () => {
    const entries = entriesOf([user("u1", "hi"), reply("a1", "On my way")]);
    expect(pendingBotUserTexts(entries, ["On my way"])).toEqual(["On my way"]);
  });

  it("drops a line already in a user entry", () => {
    const entries = entriesOf([user("u1", "hi")]);
    expect(pendingBotUserTexts(entries, ["hi"])).toEqual([]);
    expect(pendingBotUserTexts(entries, ["  hi  "])).toEqual([]);
  });

  it("keeps two copies of the same line until both exist", () => {
    const one = entriesOf([user("u1", "again")]);
    expect(pendingBotUserTexts(one, ["again", "again"])).toEqual(["again"]);
    const both = entriesOf([user("u1", "again"), user("u2", "again")]);
    expect(pendingBotUserTexts(both, ["again", "again"])).toEqual([]);
  });

  it("drops an empty string", () => {
    expect(pendingBotUserTexts([], ["", "   "])).toEqual([]);
  });
});
