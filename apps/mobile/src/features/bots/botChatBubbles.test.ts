import { expect, it } from "vite-plus/test";

import { botReactionMessage } from "@t3tools/client-runtime/state/bot-chat";

import { themeColorContrastRatio } from "../../lib/mobileTheme";
import {
  botBubbleColor,
  botChatBubbles,
  botSendFill,
  botToBotRequest,
  botUserBubble,
  bubblesFromEntries,
  pendingUserBubbles,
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
  expect(botToBotRequest("Desk Helper", "Hello")).toBe(
    "Message Desk Helper this, with message_bot, and wait for the reply: Hello",
  );
});

it("shows a finished run as how long it took and hides a run still going", () => {
  const tool = {
    id: "t1",
    kind: "shell" as const,
    name: null,
    result: "ls",
    count: null,
    detail: null,
    state: "done" as const,
    phrase: null,
  };
  expect(
    bubblesFromEntries([
      { kind: "user", id: "u1", text: "Look", runId: null },
      {
        kind: "tools",
        id: "tools:1",
        tools: [tool],
        startedAtMs: 1_000,
        endedAtMs: 5_000,
      },
      {
        kind: "bot",
        id: "a1",
        itemId: "a1",
        text: "Done",
        streaming: false,
        runId: null,
        replyPhase: "final_answer",
      },
      {
        kind: "tools",
        id: "tools:2",
        tools: [{ ...tool, id: "t2", state: "running" }],
        startedAtMs: 6_000,
        endedAtMs: null,
      },
    ]),
  ).toEqual([
    { id: "u1", side: "user", text: "Look" },
    { id: "tools:1", side: "worked", seconds: 4 },
    { id: "a1", side: "bot", text: "Done" },
  ]);
});

it("hides a pending send once the same user line is in the thread", () => {
  const loaded = [{ id: "u1", side: "user" as const, text: "Hello" }];
  expect(pendingUserBubbles(loaded, ["Hello", "Again"])).toEqual(["Again"]);
});

it("puts a thumbs up on the message it was sent for", () => {
  expect(
    withMessageReactions(
      [{ id: "a1", side: "bot", text: "Done" }],
      [{ item: { type: "user_message", text: botReactionMessage("👍", "a1") } }],
    ),
  ).toEqual([{ id: "a1", side: "bot", text: "Done", reaction: "👍" }]);
});
