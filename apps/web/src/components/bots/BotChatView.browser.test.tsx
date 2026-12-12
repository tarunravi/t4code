import { loadBotClient } from "../../../test/botEnvironment";
import { createMemoryHistory } from "@tanstack/react-router";
import { botReactionMessage } from "@t3tools/client-runtime/state/bot-chat";
import {
  MessageId,
  NodeId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { fakeBot } from "../../../test/fakeBots";
import {
  ENVIRONMENT_ID,
  assistantItem,
  installFakeEnvironment,
  threadWithHistory,
  threadWithQuestion,
  turnItemBase,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { setCharacterChat } from "./botViewStore";

const { AppRoot, __setClientSettingsForTests, getRouter } = await loadBotClient();

/** The transcript and composer share one centered column, capped by --chat-content-max-width. */
function expectCenteredChatLane(chat: Element, lane: Element) {
  const chatBox = chat.getBoundingClientRect();
  const laneBox = lane.getBoundingClientRect();
  const insetStart = laneBox.left - chatBox.left;
  const insetEnd = chatBox.right - laneBox.right;
  expect(insetStart).toBeGreaterThan(24);
  expect(Math.abs(insetStart - insetEnd)).toBeLessThan(2);
  expect(laneBox.width).toBeLessThan(chatBox.width - 8);
}

it("shows a bot's thread as a chat beside its character, and a normal thread as the normal timeline", async () => {
  const seeded = threadWithHistory("lumi-chat", 1);
  const runId = RunId.make("lumi-chat-run-0");
  const at = (id: string, ordinal: number) => turnItemBase(seeded.id, runId, id, ordinal);
  const items: OrchestrationV2TurnItem[] = [
    ...seeded.items,
    {
      ...at("lumi-shell", 2),
      type: "command_execution",
      input: "ls accounts",
      output: "a.csv\n62 accounts",
      exitCode: 0,
    },
    {
      ...at("lumi-mcp", 3),
      type: "dynamic_tool",
      toolName: "mcp__salesforce__list_accounts",
      input: {},
      output: "62 pulled",
    },
    {
      ...at("lumi-helper", 4),
      title: "Account Manager",
      type: "subagent",
      subagentId: "node-helper" as never,
      origin: "app_owned",
      driver: "codex" as never,
      providerInstanceId: "codex" as never,
      childThreadId: null,
      prompt: "Gather the Acme threads",
      result: "Sent over the Acme threads.",
    },
    {
      ...at("lumi-error", 5),
      type: "error",
      failure: {
        class: "provider_error",
        message: "The first request timed out.",
        code: null,
        retryable: true,
      },
    },
    assistantItem(seeded.id, runId, "lumi-final", 6, "All set, the drafts are queued."),
    {
      ...turnItemBase(seeded.id, runId, "lumi-reaction", 7),
      type: "user_message",
      messageId: MessageId.make("lumi-reaction"),
      text: botReactionMessage("👍", "lumi-final"),
      attachments: [],
      inputIntent: "turn_start",
      createdBy: "user",
      creationSource: "web",
    },
  ];
  const lumi = { ...seeded, items, managedByBotId: "bot-lumi" };
  const normal = threadWithHistory("plain-thread", 1);
  using _environment = installFakeEnvironment([lumi, normal], {
    bots: [fakeBot({ id: "bot-lumi", name: "Lumi", threadId: lumi.id, main: true })],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1728, 994);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${lumi.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const chat = page.getByRole("region", { name: "Conversation with Lumi" });
  await expect.element(chat).toBeVisible();
  await expect.element(chat.getByText("lumi-chat: question 0")).toBeVisible();
  await expect.element(chat.getByText("The first request timed out.")).toBeVisible();
  await expect.element(chat.getByText("All set, the drafts are queued.")).toBeVisible();
  // The user's messages sit on the right in bubbles, the bot's replies on the left.
  const userBubble = chat
    .getByText("lumi-chat: question 0")
    .element()
    .closest("[data-bot-chat-user]");
  const replyBubble = chat
    .getByText("All set, the drafts are queued.")
    .element()
    .closest("[data-bot-chat-reply]");
  expect(userBubble).not.toBeNull();
  expect(replyBubble).not.toBeNull();
  const userBox = userBubble!.getBoundingClientRect();
  const replyBox = replyBubble!.getBoundingClientRect();
  const chatBox = chat.element().getBoundingClientRect();
  expect(userBox.right).toBeGreaterThan(chatBox.left + chatBox.width / 2);
  expect(replyBox.left).toBeLessThan(chatBox.left + chatBox.width / 2);
  expect(userBox.left).toBeGreaterThan(replyBox.left);
  const transcript = chat.element().querySelector("[data-bot-chat-transcript]") as HTMLElement;
  const transcriptBox = transcript.getBoundingClientRect();
  // The transcript is the shared centered chat lane, not a full-bleed pane.
  expectCenteredChatLane(chat.element(), transcript);
  expect(replyBox.left).toBeGreaterThanOrEqual(transcriptBox.left);
  expect(userBox.right).toBeLessThanOrEqual(transcriptBox.right + 1);
  const stack = document.querySelector("[data-chat-composer-stack]") as HTMLElement;
  const stackBox = stack.getBoundingClientRect();
  expect(Math.abs(stackBox.left - transcriptBox.left)).toBeLessThan(2);
  expect(Math.abs(stackBox.width - transcriptBox.width)).toBeLessThan(2);
  expect(userBubble!.className).not.toContain("rounded-full");
  expect(chat.getByText(/thumbs up was sent/).query()).toBeNull();
  expect(replyBubble?.parentElement?.querySelector("[data-bot-reaction]")?.textContent).toBe("👍");
  // Command steps stay out of the conversation.
  expect(chat.getByText("Ran ls accounts").query()).toBeNull();
  expect(chat.getByText("Used salesforce list accounts").query()).toBeNull();
  expect(chat.getByText(/^Worked/).query()).toBeNull();
  expect(chat.getByRole("button", { name: /2 steps/ }).query()).toBeNull();
  expect(chat.getByRole("list", { name: "Tool activity" }).query()).toBeNull();
  expect(chat.getByText(/\$ ls accounts/).query()).toBeNull();
  expect(chat.getByRole("button", { name: "Messages from Account Manager" }).query()).toBeNull();
  expect(chat.getByText("Sent over the Acme threads.").query()).toBeNull();
  await expect.element(page.getByText("Message Lumi")).toBeVisible();
  const reply = chat.getByText("All set, the drafts are queued.").element();
  reply.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, button: 0, isPrimary: true }),
  );
  const range = document.createRange();
  range.selectNodeContents(reply);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  reply.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
  await expect.element(page.getByRole("button", { name: "Add to chat" })).toBeVisible();
  const toolbar = page.getByRole("toolbar", { name: "Selection actions" }).element();
  const toolbarBox = toolbar.getBoundingClientRect();
  const selected = range.getBoundingClientRect();
  expect(
    Math.abs(toolbarBox.left + toolbarBox.width / 2 - (selected.left + selected.right) / 2),
  ).toBeLessThan(2);
  reply.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 240, clientY: 180 }),
  );
  await expect.element(page.getByRole("button", { name: "Thumbs up" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Thumbs down" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Reply" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Copy", exact: true }).query()).toBeNull();
  expect(page.getByRole("menuitem", { name: "Copy request ID" }).query()).toBeNull();
  // The workspace details card and its toggle belong to normal threads.
  expect(page.getByText("Add project script").query()).toBeNull();
  expect(page.getByRole("button", { name: "Toggle thread details panel" }).query()).toBeNull();
  // A bot chat has no side panel beside the conversation, and no control that opens one.
  expect(page.getByRole("region", { name: "Lumi's character" }).query()).toBeNull();
  expect(page.getByRole("button", { name: "Character", exact: true }).query()).toBeNull();
  expect(page.getByRole("button", { name: "Toggle right panel" }).query()).toBeNull();

  await page.getByRole("button", { name: "Lumi", exact: true }).click();
  await expect.element(page.getByRole("complementary", { name: "Lumi" })).toBeVisible();
  expect(page.getByRole("region", { name: "Lumi's character" }).query()).toBeNull();

  await router.navigate({ to: `/${ENVIRONMENT_ID}/${normal.id}` as never });
  await expect.element(page.getByText("Answer 0 for plain-thread.")).toBeVisible();
  expect(page.getByRole("region", { name: /Conversation with/ }).query()).toBeNull();
  await expect.element(page.getByText("Add project script")).toBeVisible();
});

it("shows a reply as a gray quote bubble and a peach reply", async () => {
  const seeded = threadWithHistory("quote-chat", 1);
  const citation = {
    version: 1 as const,
    environmentId: ENVIRONMENT_ID,
    threadId: ThreadId.make("quote-chat"),
    messageId: MessageId.make("quote-source"),
    text: "Inside sam\n\nPath\nSize",
    comment: "can u just delete all these",
    start: 0,
    end: 22,
    prefix: "",
    suffix: "",
  };
  const quoted = {
    ...seeded,
    managedByBotId: "bot-nimbus",
    items: seeded.items.map((item) =>
      item.type === "user_message" ? { ...item, text: serializeAssistantCitation(citation) } : item,
    ),
  };
  using _environment = installFakeEnvironment([quoted], {
    bots: [fakeBot({ id: "bot-nimbus", name: "Nimbus", threadId: quoted.id, main: true })],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${quoted.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const chat = page.getByRole("region", { name: "Conversation with Nimbus" });
  await expect.element(chat).toBeVisible();
  const quote = chat.element().querySelector("[data-bot-chat-quote]") as HTMLElement;
  const comment = chat.element().querySelector("[data-bot-chat-quote-comment]") as HTMLElement;
  const reply = comment.closest("[data-bot-chat-quote-reply]") as HTMLElement;
  expect(quote).not.toBeNull();
  expect(comment).not.toBeNull();
  expect(reply).not.toBeNull();
  expect(chat.element().querySelector("[data-bot-chat-quote-block]")).toBeNull();
  expect(quote.textContent).toContain("Inside sam");
  expect(quote.textContent).toContain("Path");
  expect(quote.textContent).not.toContain("can u just delete all these");
  expect(comment.textContent).toContain("can u just delete all these");
  expect(quote.contains(comment)).toBe(false);
  expect(reply.contains(quote)).toBe(false);
  expect(chat.element().textContent).not.toContain("t3-citation:");
  expect(chat.element().textContent).not.toContain("Seen");
  expect(chat.element().textContent).not.toContain("Delivered");
  expect(getComputedStyle(quote).borderLeftWidth).toBe("0px");
  expect(getComputedStyle(quote).backgroundColor).toBe("rgb(243, 243, 243)");
  expect(getComputedStyle(reply).backgroundColor).toBe("rgb(246, 208, 189)");
  const quoteBox = quote.getBoundingClientRect();
  const replyBox = reply.getBoundingClientRect();
  const quoteRadius = parseFloat(getComputedStyle(quote).borderTopLeftRadius);
  const replyRadius = parseFloat(getComputedStyle(reply).borderTopLeftRadius);
  expect(quoteRadius).toBeGreaterThan(16);
  expect(quoteRadius * 2).toBeLessThan(quoteBox.height);
  expect(reply.className).toContain("rounded-full");
  expect(replyRadius * 2).toBeGreaterThanOrEqual(replyBox.height - 1);
  expect(comment.getBoundingClientRect().top).toBeGreaterThan(quoteBox.top);
  expect(quoteBox.left).toBeLessThan(replyBox.left);

  const transcript = chat.element().querySelector("[data-bot-chat-transcript]") as HTMLElement;
  const chatBox = chat.element().getBoundingClientRect();
  const transcriptBox = transcript.getBoundingClientRect();
  expectCenteredChatLane(chat.element(), transcript);
  // Both bubbles sit in the centered lane, the quote on the left and the reply on the right.
  expect(quoteBox.left - chatBox.left).toBeGreaterThan(24);
  expect(chatBox.right - replyBox.right).toBeGreaterThan(24);
  expect(quoteBox.left).toBeGreaterThanOrEqual(transcriptBox.left);
  expect(replyBox.right).toBeLessThanOrEqual(transcriptBox.right + 1);
  expect(quoteBox.width).toBeLessThan(transcriptBox.width * 0.85);
  expect(replyBox.right).toBeGreaterThan(chatBox.left + chatBox.width * 0.7);
  expect(quoteBox.left).toBeLessThan(chatBox.left + chatBox.width * 0.4);
});

it("keeps live tool details folded and shows bot approvals and questions", async () => {
  const seed = threadWithHistory("bot-approval", 1);
  const runId = RunId.make("bot-approval-run-0");
  const requestId = RuntimeRequestId.make("bot-command-approval");
  const tool = turnItemBase(seed.id, runId, "running-shell", 2);
  const approval = {
    ...seed,
    managedByBotId: "bot-lumi",
    items: [
      ...seed.items,
      {
        ...tool,
        type: "command_execution",
        status: "running",
        completedAt: null,
        input: "ls queued-drafts",
        output: "draft-1.txt",
      },
      {
        ...turnItemBase(seed.id, runId, "approval-item", 3),
        type: "approval_request",
        status: "waiting",
        completedAt: null,
        requestId,
        requestKind: "command",
        prompt: "publish drafts",
      },
    ] satisfies OrchestrationV2TurnItem[],
    runtimeRequests: [
      {
        id: requestId,
        nodeId: NodeId.make("approval-node"),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status: "pending",
        responseCapability: { type: "live", providerSessionId: ProviderSessionId.make("session") },
        createdAt: tool.startedAt,
        resolvedAt: null,
      },
    ] as const,
  };
  const question = {
    ...threadWithQuestion("bot-question", "Which draft should I publish?"),
    managedByBotId: "bot-lumi",
  };
  using _environment = installFakeEnvironment([approval, question], {
    bots: [fakeBot({ id: "bot-lumi", name: "Lumi", threadId: approval.id, main: true })],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1728, 994);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${approval.id}`] }),
  );
  await router.load();
  // AppRoot provides its own router.
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const chat = page.getByRole("region", { name: "Conversation with Lumi" });
  const approvalRow = chat.getByRole("group", { name: "Command approval" });
  await expect.element(approvalRow.getByText("publish drafts")).toBeVisible();
  await expect.element(approvalRow.getByRole("button", { name: "Approve" })).toBeEnabled();
  await expect.element(approvalRow.getByRole("button", { name: "Decline" })).toBeEnabled();
  await expect.element(chat.getByText("Running ls queued-drafts")).toBeVisible();
  expect(chat.getByText("draft-1.txt", { exact: true }).query()).toBeNull();
  // Working keeps the bot's eyes (no 3-dot thinking face) and dances.
  const workingMascot = document.querySelector("[data-bot-working-line] [data-bot-mascot]");
  expect(workingMascot?.getAttribute("data-dancing")).toBe("true");
  expect(workingMascot?.hasAttribute("data-thinking")).toBe(false);

  await router.navigate({ to: `/${ENVIRONMENT_ID}/${question.id}` as never });
  await expect.element(page.getByText("Which draft should I publish?")).toBeVisible();
});

it.each(["message_bot", "delegated"] as const)(
  "opens one scoped %s exchange from either bot and after returning to the receiver",
  checkBotExchange,
);

async function checkBotExchange(route: "message_bot" | "delegated") {
  const lumiSeed = threadWithHistory(`bots-${route}`, 1);
  const kaiSeed = threadWithHistory(`kai-${route}`, 2);
  const lumiRun = RunId.make(`${lumiSeed.id}-run-0`);
  const kaiRun = RunId.make(`${kaiSeed.id}-run-1`);
  const sender =
    route === "delegated" ? ThreadId.make("thread:delegated-task:helper") : lumiSeed.id;
  const messageId = MessageId.make(
    route === "delegated" ? `${kaiSeed.id}-user-1` : "bot-message:handoff",
  );
  const lumiItems: OrchestrationV2TurnItem[] = [
    ...lumiSeed.items,
    {
      ...turnItemBase(lumiSeed.id, lumiRun, "lumi-message-kai", 2),
      type: "dynamic_tool",
      toolName: "mcp__t3-code__t3_thread_send",
      input: { threadId: "plain-thread", message: "Different work" },
      output: { messageId: "other" },
    },
  ];
  if (route === "message_bot") {
    lumiItems.push({
      ...turnItemBase(lumiSeed.id, lumiRun, "handoff", 3),
      type: "dynamic_tool",
      toolName: "mcp__t3_code__message_bot",
      input: { bot: "Kai", message: "Is the release branch green?" },
      output: {
        messageId,
        runId: kaiRun,
        botMessage: {
          status: "replied",
          bot: { id: "bot-kai", name: "Kai", handle: "kai" },
          reply: "Green. Two flaky tests retried.",
        },
      },
    });
  }
  lumiItems.push(
    assistantItem(lumiSeed.id, lumiRun, "lumi-after", 4, "Kai says the branch is green."),
  );
  const kaiItems: OrchestrationV2TurnItem[] = [
    ...kaiSeed.items.slice(0, 2),
    {
      ...turnItemBase(kaiSeed.id, kaiRun, `${kaiSeed.id}-user-1`, 2),
      type: "user_message",
      messageId,
      text: "Is the release branch green?",
      attachments: [],
      inputIntent: "turn_start",
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: sender,
    },
    assistantItem(kaiSeed.id, kaiRun, "kai-reply", 3, "Green. Two flaky tests retried."),
  ];
  const lumi = { ...lumiSeed, items: lumiItems, managedByBotId: "bot-lumi" };
  const kai = {
    ...kaiSeed,
    runs: kaiSeed.runs.map((run) =>
      run.id === kaiRun ? { ...run, userMessageId: messageId } : run,
    ),
    items: kaiItems,
    managedByBotId: "bot-kai",
  };
  const delivery = {
    messageId,
    senderThreadId: sender,
    sourceThreadId: lumiSeed.id,
    targetThreadId: kaiSeed.id,
    fromBotId: "bot-lumi",
    toBotId: "bot-kai",
    runId: kaiRun,
    createdAt: "2026-01-01T00:00:01.000Z",
    replyItemId: "kai-reply",
    state: "done" as const,
  };
  using _environment = installFakeEnvironment([lumi, kai], {
    botExchanges: [
      {
        ...delivery,
        message: "Is the release branch green?",
        reply: "Green. Two flaky tests retried.",
      },
    ],
    bots: [
      fakeBot({ id: "bot-lumi", name: "Bots", threadId: lumi.id, main: true, color: "pink" }),
      fakeBot({ id: "bot-kai", name: "Kai", threadId: kai.id, color: "blue", shape: "hex" }),
    ],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1728, 994);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${lumi.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const chat = page.getByRole("region", { name: "Conversation with Bots" });
  const messaged = chat.getByRole("button", { name: "Open the conversation with Kai" });
  await expect.element(messaged).toBeVisible();
  await expect.element(messaged).toHaveTextContent("Messaged Kai");
  // The tool call is the event line, not a tool step.
  expect(chat.getByText("t3-code message bot").query()).toBeNull();
  await messaged.click();
  const side = page.getByRole("dialog", { name: "Conversation between Bots and Kai" });
  await expect.element(side).toBeVisible();
  // Top bar shows only the two-bot pill; no duplicate inner pill and composer stays hidden.
  expect(document.querySelectorAll("[data-bot-chat-header]")).toHaveLength(1);
  expect(document.querySelector("[data-bot-chat-header]")?.textContent).toContain("Bots");
  expect(document.querySelector("[data-bot-chat-header]")?.textContent).toContain("Kai");
  expect(
    document.querySelector('[data-chat-composer-overlay="true"]')?.classList.contains("hidden"),
  ).toBe(true);
  await expect.element(side.getByText("Is the release branch green?")).toBeVisible();
  await expect.element(side.getByText("Green. Two flaky tests retried.")).toBeVisible();
  const sent = side
    .getByText("Is the release branch green?")
    .element()
    .closest("[data-bot-side-message]");
  const answered = side
    .getByText("Green. Two flaky tests retried.")
    .element()
    .closest("[data-bot-side-message]");
  expect(sent?.getAttribute("data-bot-side-message")).toBe("first");
  expect(answered?.getAttribute("data-bot-side-message")).toBe("second");
  // Each message is labelled with its sender's name in that bot's colour.
  const kaiLabel = answered!.querySelector("span[style]") as HTMLElement | null;
  expect(kaiLabel?.textContent).toBe("Kai");
  expect(kaiLabel?.style.color).toBe("rgb(42, 146, 254)");
  await side.getByRole("button", { name: "Close chat" }).click();
  expect(page.getByRole("dialog", { name: /Conversation between/ }).query()).toBeNull();

  await router.navigate({ to: `/${ENVIRONMENT_ID}/${kai.id}` as never });
  const kaiChat = page.getByRole("region", { name: "Conversation with Kai" });
  const inbound = kaiChat.getByRole("button", { name: "Open the conversation with Bots" });
  await expect.element(inbound).toBeVisible();
  await expect.element(inbound).toHaveTextContent("Bots messaged you");
  expect(kaiChat.getByText("Is the release branch green?").query()).toBeNull();
  await inbound.click();
  const kaiSide = page.getByRole("dialog", { name: "Conversation between Bots and Kai" });
  await expect.element(kaiSide.getByText("Green. Two flaky tests retried.")).toBeVisible();
  await expect.element(kaiSide.getByText("Is the release branch green?")).toBeVisible();
  expect(kaiSide.getByText("Different work").query()).toBeNull();
  expect(kaiSide.getByText(`${kaiSeed.id}: question 0`).query()).toBeNull();
  await kaiSide.getByRole("button", { name: "Close chat" }).click();
  expect(kaiChat.getByText("Green. Two flaky tests retried.").query()).toBeNull();
  await router.navigate({ to: `/${ENVIRONMENT_ID}/${lumi.id}` as never });
  await expect.element(messaged).toBeVisible();
  await router.navigate({ to: `/${ENVIRONMENT_ID}/${kai.id}` as never });
  await inbound.click();
  await expect.element(kaiSide.getByText("Green. Two flaky tests retried.")).toBeVisible();
}

it("Character Mode replaces the chat with the character, and the same control switches back", async () => {
  const seeded = threadWithHistory("kai-chat", 1);
  const kai = { ...seeded, managedByBotId: "bot-kai-character" };
  using _environment = installFakeEnvironment([kai], {
    bots: [fakeBot({ id: kai.managedByBotId, name: "Kai", threadId: kai.id, characterMode: true })],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  setCharacterChat(true);
  await page.viewport(1728, 994);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${kai.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const chat = page.getByRole("region", { name: "Conversation with Kai" });
  await expect.element(chat.getByText("kai-chat: question 0")).toBeVisible();
  const chatColumn = document.querySelector("[data-chat-column]")!;
  const composer = () =>
    document.querySelector<HTMLElement>('[data-chat-composer-overlay="true"]')!;
  // The chat fills the main area. The character is not a column beside it, and the panel icon is gone.
  expect(page.getByRole("region", { name: "Kai's character" }).query()).toBeNull();
  expect(document.querySelector("[data-bot-character-chat]")).toBeNull();
  expect(document.querySelector("[data-bot-stage-chat-toggle]")).toBeNull();
  expect(document.querySelectorAll("[data-bot-character-panel]").length).toBe(0);
  expect(document.querySelectorAll("[data-bot-character-toggle]").length).toBe(1);
  // Character Mode swaps in the main panel, so there is no redundant right-panel toggle icon.
  expect(page.getByRole("button", { name: "Toggle right panel" }).query()).toBeNull();
  expect(composer().getBoundingClientRect().width).toBeGreaterThan(
    chatColumn.getBoundingClientRect().width * 0.9,
  );

  // The header's centred name pill opens the inspector, not a second settings surface or a character column.
  const pill = document.querySelector<HTMLElement>("[data-bot-chat-header]")!;
  expect(pill).not.toBeNull();
  const pillBox = pill.getBoundingClientRect();
  const headerBox = document.querySelector("[data-chat-header]")!.getBoundingClientRect();
  expect(
    Math.abs(pillBox.left + pillBox.width / 2 - (headerBox.left + headerBox.width / 2)),
  ).toBeLessThan(2);
  pill.click();
  expect(page.getByRole("button", { name: "All bot settings" }).query()).toBeNull();
  expect(document.querySelector("[data-bot-header-settings]")).toBeNull();
  await expect.element(page.getByRole("complementary", { name: "Kai" })).toBeVisible();
  await expect.element(chat.getByText("kai-chat: question 0")).toBeVisible();
  expect(page.getByRole("region", { name: "Kai's character" }).query()).toBeNull();
  expect(document.querySelector("[data-bot-character-chat]")).toBeNull();

  // The same control replaces the chat with the character.
  await page.getByRole("button", { name: "Show character" }).click();
  const stage = page.getByRole("region", { name: "Kai's character" });
  await expect.element(stage).toBeVisible();
  expect(stage.element().getAttribute("data-bot-stage")).toBe("character");
  expect(page.getByRole("region", { name: "Conversation with Kai" }).query()).toBeNull();
  expect(document.querySelector("[data-bot-character-chat]")).toBeNull();
  expect(document.querySelector("[data-bot-stage-chat-toggle]")).toBeNull();
  expect(document.querySelectorAll("[data-bot-character-panel]").length).toBe(0);
  expect(document.querySelectorAll("[data-bot-character-toggle]").length).toBe(1);
  // Character Mode swaps in the main panel, so there is no redundant right-panel toggle icon.
  expect(page.getByRole("button", { name: "Toggle right panel" }).query()).toBeNull();
  const stageBox = stage.element().getBoundingClientRect();
  expect(stageBox.width).toBeGreaterThan(chatColumn.getBoundingClientRect().width * 0.9);
  const composerBox = composer().getBoundingClientRect();
  expect(Math.abs(composerBox.left - stageBox.left)).toBeLessThan(8);
  expect(composerBox.width).toBeGreaterThan(chatColumn.getBoundingClientRect().width * 0.9);
  // Hold to talk, hands-free, and mute stay on the character. The panel icon does not.
  expect(stage.element().querySelector("[data-bot-push-to-talk]")).not.toBeNull();
  expect(stage.element().querySelector("[data-bot-hands-free]")).not.toBeNull();
  expect(stage.element().querySelector("[aria-label='Mute Kai']")).not.toBeNull();
  expect(stage.element().querySelector("[data-bot-stage-caption]")).toBeNull();
  const controls = stage.element().querySelector<HTMLElement>("[data-bot-stage-controls]");
  expect(controls).not.toBeNull();
  expect(getComputedStyle(controls!).position).toBe("absolute");
  expect(
    stage.element().querySelector("[data-bot-stage-status]")?.classList.contains("sr-only"),
  ).toBe(true);

  // The same control brings the chat back, still with no third column.
  await page.getByRole("button", { name: "Show chat" }).click();
  await expect.element(chat.getByText("kai-chat: question 0")).toBeVisible();
  expect(page.getByRole("region", { name: "Kai's character" }).query()).toBeNull();
  expect(document.querySelector("[data-bot-character-chat]")).toBeNull();
  expect(document.querySelector("[data-bot-stage-chat-toggle]")).toBeNull();
  expect(document.querySelectorAll("[data-bot-character-toggle]").length).toBe(1);
});

it("lists a bot's subagent tasks, not the chat prompt", async () => {
  vi.setSystemTime(new Date("2026-12-09T18:00:00.000Z"));
  const dot = { ...threadWithHistory("dot-chat", 1), managedByBotId: "bot-dot" };
  const wren = { ...threadWithHistory("wren-chat", 1), managedByBotId: "bot-wren" };
  const finished = {
    ...threadWithHistory("price-check", 1),
    title: "Check prices",
    providerSubagentOf: wren.id,
    preview: "Compared the three suppliers.",
    updatedAt: DateTime.makeUnsafe("2026-12-08T16:00:00.000Z"),
  };
  const running = {
    ...threadWithHistory("draft-note", 1),
    title: "Draft the note",
    providerSubagentOf: wren.id,
    preview: "Writing the first paragraph.",
    shellStatus: "running" as const,
    updatedAt: DateTime.makeUnsafe("2026-12-09T16:00:00.000Z"),
  };
  const pip = { ...threadWithHistory("pip-chat", 1), managedByBotId: "bot-pip" };
  const pipHelper = {
    ...threadWithHistory("pip-helper", 1),
    title: "Root-cause the sheet",
    providerSubagentOf: pip.id,
    preview: "Act as the implementation sub-agent",
    shellStatus: "running" as const,
    updatedAt: DateTime.makeUnsafe("2026-12-09T16:05:00.000Z"),
  };
  const fresh = { ...threadWithHistory("fresh-chat", 0), managedByBotId: "bot-fresh" };
  using _environment = installFakeEnvironment(
    [dot, wren, finished, running, pip, pipHelper, fresh],
    {
      bots: [
        fakeBot({ id: "bot-dot", name: "Dot", threadId: dot.id }),
        fakeBot({ id: "bot-wren", name: "Wren", threadId: wren.id, main: true }),
        fakeBot({ id: "bot-pip", name: "Pip", threadId: pip.id }),
        fakeBot({ id: "bot-fresh", name: "Fresh", threadId: fresh.id }),
      ],
    },
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${dot.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await expect.element(page.getByRole("region", { name: "Conversation with Dot" })).toBeVisible();
  (document.querySelector("[data-bot-chat-header]") as HTMLElement).click();
  const dotInspector = page.getByRole("complementary", { name: "Dot" });
  await dotInspector.getByRole("tab", { name: "History" }).click();
  await expect.element(dotInspector.getByText("No work yet")).toBeVisible();
  expect(dotInspector.getByRole("button", { name: /dot-chat: question 0/ }).query()).toBeNull();
  await dotInspector.getByRole("tab", { name: "Settings" }).click();
  await expect.element(dotInspector.getByText("Model")).toBeVisible();
  await expect.element(dotInspector.getByRole("link", { name: "Bot defaults" })).toBeVisible();

  await router.navigate({ to: `/${ENVIRONMENT_ID}/${wren.id}` as never });
  await expect.element(page.getByRole("region", { name: "Conversation with Wren" })).toBeVisible();
  (document.querySelector("[data-bot-chat-header]") as HTMLElement).click();
  const inspector = page.getByRole("complementary", { name: "Wren" });
  await inspector.getByRole("tab", { name: "History" }).click();
  const draft = inspector.getByRole("button", { name: /Draft the note/ });
  await expect.element(draft).toBeVisible();
  await expect.element(inspector.getByRole("button", { name: /Check prices/ })).toBeVisible();
  expect(inspector.getByRole("button", { name: /wren-chat: question 0/ }).query()).toBeNull();
  expect(inspector.getByText("Writing the first paragraph.").query()).toBeNull();
  expect(inspector.getByText("Compared the three suppliers.").query()).toBeNull();
  expect(draft.element().querySelector("time")?.textContent?.trim().length).toBeGreaterThan(0);
  await draft.click();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${running.id}`);

  await router.navigate({ to: `/${ENVIRONMENT_ID}/${pip.id}` as never });
  await expect.element(page.getByRole("region", { name: "Conversation with Pip" })).toBeVisible();
  (document.querySelector("[data-bot-chat-header]") as HTMLElement).click();
  const pipInspector = page.getByRole("complementary", { name: "Pip" });
  await pipInspector.getByRole("tab", { name: "History" }).click();
  await expect
    .element(pipInspector.getByRole("button", { name: /Root-cause the sheet/ }))
    .toBeVisible();
  expect(pipInspector.getByRole("button", { name: /pip-chat: question 0/ }).query()).toBeNull();
  expect(pipInspector.getByText("Act as the implementation sub-agent").query()).toBeNull();
  expect(pipInspector.element().querySelectorAll("[data-bot-history-row]").length).toBe(1);

  await router.navigate({ to: `/${ENVIRONMENT_ID}/${fresh.id}` as never });
  await expect.element(page.getByRole("region", { name: "Conversation with Fresh" })).toBeVisible();
  (document.querySelector("[data-bot-chat-header]") as HTMLElement).click();
  const freshInspector = page.getByRole("complementary", { name: "Fresh" });
  await freshInspector.getByRole("tab", { name: "History" }).click();
  await expect.element(freshInspector.getByText("No work yet")).toBeVisible();
  vi.useRealTimers();
});
