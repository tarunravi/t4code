import { createMemoryHistory } from "@tanstack/react-router";
import {
  NodeId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it keeps its first transform out of the timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { fakeBot } from "../../../test/fakeBots";
import {
  ENVIRONMENT_ID,
  assistantItem,
  installFakeEnvironment,
  threadWithHistory,
  threadWithQuestion,
  turnItemBase,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { setCharacterChat } from "./botViewStore";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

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
  // Finished steps stay listed by what they did. The raw command log stays hidden.
  await expect.element(chat.getByText("Ran ls accounts")).toBeVisible();
  await expect.element(chat.getByText("Used salesforce list accounts")).toBeVisible();
  await expect.element(chat.getByText(/^Worked/)).toBeVisible();
  expect(chat.getByRole("button", { name: /2 steps/ }).query()).toBeNull();
  expect(chat.getByRole("list", { name: "Tool activity" }).query()).toBeNull();
  expect(chat.getByText(/\$ ls accounts/).query()).toBeNull();
  const helpers = chat.getByRole("button", { name: "Messages from Account Manager" });
  await expect.element(helpers).toBeVisible();
  await helpers.click();
  await expect.element(chat.getByText("Sent over the Acme threads.")).toBeVisible();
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

it("credits bot-to-bot messages: Messaged line, a side conversation, and Message from on the receiver", async () => {
  const lumiSeed = threadWithHistory("lumi-main", 1);
  const kaiSeed = threadWithHistory("kai-main", 1);
  const lumiRun = RunId.make("lumi-main-run-0");
  const kaiRun = RunId.make("kai-main-run-0");
  const lumiItems: OrchestrationV2TurnItem[] = [
    ...lumiSeed.items,
    {
      ...turnItemBase(lumiSeed.id, lumiRun, "lumi-message-kai", 2),
      type: "dynamic_tool",
      toolName: "mcp__t3-code__message_bot",
      input: { bot: "Kai", message: "Is the release branch green?" },
      output: {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              status: "replied",
              bot: { id: "bot-kai", handle: "kai", name: "Kai" },
              reply: "Green. Two flaky tests retried.",
            }),
          },
        ],
      },
    },
    assistantItem(lumiSeed.id, lumiRun, "lumi-after", 3, "Kai says the branch is green."),
  ];
  const kaiItems: OrchestrationV2TurnItem[] = [
    ...kaiSeed.items,
    {
      ...turnItemBase(kaiSeed.id, kaiRun, "kai-inbound", 2),
      type: "user_message",
      messageId: "kai-inbound" as never,
      text: "Is the release branch green?",
      attachments: [],
      inputIntent: "turn_start",
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: lumiSeed.id,
    },
    assistantItem(kaiSeed.id, kaiRun, "kai-reply", 3, "Green. Two flaky tests retried."),
  ];
  const lumi = { ...lumiSeed, items: lumiItems, managedByBotId: "bot-lumi" };
  const kai = { ...kaiSeed, items: kaiItems, managedByBotId: "bot-kai" };
  using _environment = installFakeEnvironment([lumi, kai], {
    bots: [
      fakeBot({ id: "bot-lumi", name: "Lumi", threadId: lumi.id, main: true, color: "pink" }),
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

  const chat = page.getByRole("region", { name: "Conversation with Lumi" });
  const messaged = chat.getByRole("button", { name: "Open the conversation with Kai" });
  await expect.element(messaged).toBeVisible();
  await expect.element(messaged).toHaveTextContent("MessagedKai");
  // The tool call is the event line, not a tool step.
  expect(chat.getByText("t3-code message bot").query()).toBeNull();
  await messaged.click();
  const side = page.getByRole("dialog", { name: "Conversation between Lumi and Kai" });
  await expect.element(side).toBeVisible();
  // Top bar shows only the two-bot pill; no duplicate inner pill and composer stays hidden.
  expect(document.querySelectorAll("[data-bot-chat-header]")).toHaveLength(1);
  expect(document.querySelector("[data-bot-chat-header]")?.textContent).toContain("Lumi");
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
  const inbound = kaiChat.getByRole("button", { name: "Open the conversation with Lumi" });
  await expect.element(inbound).toBeVisible();
  await expect.element(inbound).toHaveTextContent("Message fromLumi");
  // Lumi's message is not shown as Tarun's bubble.
  const inboundText = kaiChat.getByText("Is the release branch green?").element();
  expect(inboundText.closest("[data-bot-chat-user]")).toBeNull();
  expect(inboundText.closest("[data-bot-chat-inbound]")).not.toBeNull();
  await inbound.click();
  const kaiSide = page.getByRole("dialog", { name: "Conversation between Lumi and Kai" });
  await expect.element(kaiSide.getByText("Green. Two flaky tests retried.")).toBeVisible();
});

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

it("lists child threads in History and opens the one you click", async () => {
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
  using _environment = installFakeEnvironment([dot, wren, finished, running], {
    bots: [
      fakeBot({ id: "bot-dot", name: "Dot", threadId: dot.id }),
      fakeBot({ id: "bot-wren", name: "Wren", threadId: wren.id, main: true }),
    ],
  });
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
  await expect
    .element(dotInspector.getByRole("button", { name: /dot-chat: question 0/ }))
    .toBeVisible();
  expect(dotInspector.getByText("No work yet").query()).toBeNull();

  await router.navigate({ to: `/${ENVIRONMENT_ID}/${wren.id}` as never });
  await expect.element(page.getByRole("region", { name: "Conversation with Wren" })).toBeVisible();
  (document.querySelector("[data-bot-chat-header]") as HTMLElement).click();
  const inspector = page.getByRole("complementary", { name: "Wren" });
  await inspector.getByRole("tab", { name: "History" }).click();
  await expect.element(inspector.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect.element(inspector.getByRole("heading", { name: "Yesterday" })).toBeVisible();
  const runningRow = inspector.getByRole("button", { name: /Draft the note/ });
  const finishedRow = inspector.getByRole("button", { name: /Check prices/ });
  await expect.element(runningRow).toBeVisible();
  await expect.element(finishedRow).toBeVisible();
  expect(runningRow.element().getAttribute("data-history-state")).toBe("running");
  expect(finishedRow.element().getAttribute("data-history-state")).toBe("done");
  await expect.element(runningRow.getByText("Writing the first paragraph.")).toBeVisible();
  await expect.element(finishedRow.getByText("Compared the three suppliers.")).toBeVisible();
  expect(runningRow.element().querySelector("time")?.textContent?.trim().length).toBeGreaterThan(0);
  expect(finishedRow.element().querySelector("time")?.textContent?.trim().length).toBeGreaterThan(
    0,
  );

  await finishedRow.click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${finished.id}`);
  });
  await expect.element(page.getByText("Answer 0 for price-check.")).toBeVisible();
  vi.useRealTimers();
});
