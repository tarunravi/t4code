import { approveEmail, emailList, native, TestVoiceSession } from "../../../test/botChatHost";
import { RegistryContext } from "@effect/atom-react";
import type { ConnectorActionView } from "@t3tools/bots/connectorActions";
import * as Effect from "effect/Effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { act, useState } from "react";
import { EnvironmentId } from "@t3tools/contracts";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { createVoiceInputTarget, VoiceInputSession } from "../voice-input/voiceInputSession";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { BotChatScreen } from "./BotChatScreen";
import { useBotEmailCards } from "./EmailActionCards";
import { BOT_CHAT_BOT_BUBBLE_LIGHT, botUserBubble, bubblesFromEntries } from "./botChatBubbles";

const look = { handle: "wren", shape: "squircle" as const, color: "black" };

it("shows the current bot working without exposing tool labels or moving focus or scroll", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const render = (text: string, working: boolean, activity: string | null = null, bot = look) =>
    act(() =>
      root.render(
        <BotChatScreen
          bubbles={text ? [{ id: "reply", side: "bot", text }] : []}
          draft="Next question"
          look={bot}
          name={bot.handle}
          onBack={() => undefined}
          onChangeDraft={() => undefined}
          onOpenMessaged={() => undefined}
          onOpenProfile={() => undefined}
          onSend={() => undefined}
          sendFill="#2A92FE"
          sendIcon="#FFFFFF"
          sending={false}
          working={working}
          activity={activity}
        />,
      ),
    );
  await render("", true);
  const input = container.querySelector("input")!;
  const progress = () => container.querySelector('[role="progressbar"]');
  const mascot = () => progress()?.querySelector<HTMLElement>("[data-mascot]")?.dataset;
  input.focus();
  expect(progress()?.ariaBusy).toBe("true");
  expect(progress()?.textContent).toBe("Working…");
  expect(mascot()?.mascot).toBe("wren");
  expect(mascot()?.bouncing).toBe("true");
  expect(progress()?.hasAttribute("aria-valuenow")).toBe(false);
  expect(container.querySelector("[data-spinner]")).toBeNull();
  expect(container.textContent).not.toContain("Say hi");
  expect(container.querySelector('section [role="progressbar"]')).toBeNull();
  native.scrollToEnd.mockClear();
  native.scroll(100);
  render("Checking", true, "Read file");
  act(() => native.reduceMotion(true));
  native.resize();
  expect(native.scrollToEnd).not.toHaveBeenCalled();
  expect(progress()?.ariaLabel).toBe("Working…");
  expect(container.textContent).not.toContain("Read file");
  expect(mascot()?.bouncing).toBe("false");
  act(() => native.reduceMotion(false));
  native.scroll(500);
  render("Checking results", true, "Working · Used 1 tool");
  native.resize();
  expect(native.scrollToEnd).toHaveBeenCalledOnce();
  expect(progress()?.textContent).toBe("Working…");
  expect(mascot()?.bouncing).toBe("true");
  expect(container.querySelector("section")?.textContent).toBe("Checking results");
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("Next question");
  render("Checking results", false, "Needs you");
  expect(progress()).toBeNull();
  expect(container.textContent).toContain("Needs you");
  expect(container.querySelector('[data-bouncing="true"]')).toBeNull();
  render("Checking results", true, "Read file", { ...look, handle: "atlas", color: "white" });
  expect(mascot()?.mascot).toBe("atlas");
  expect(progress()?.textContent).toBe("Working…");
  render("Checking results", false, "Failed");
  expect(progress()).toBeNull();
  expect(container.textContent).toContain("Failed");
  render("Done", false);
  expect(progress()).toBeNull();
  expect(container.textContent).not.toContain("Failed");
  act(() => root.unmount());
  container.remove();
});

it.each([false, true])("renders a pending question with composer enabled = %s", (canCompose) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <BotChatScreen
        bubbles={[]}
        draft=""
        look={look}
        name="Wren"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenMessaged={() => undefined}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        pendingUserInput={{ panel: <span>Which files should I use?</span>, canCompose }}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        working
      />,
    ),
  );
  expect(container.textContent).toContain("Which files should I use?");
  expect(container.querySelector('[role="progressbar"]')).toBeNull();
  expect(container.textContent).not.toContain("Working");
  expect(container.querySelector("input") !== null).toBe(canCompose);
  act(() => root.unmount());
});

it("renders a bot chat with a gray bubble, a centered name, and the capsule composer", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <BotChatScreen
        bubbles={[
          { id: "u1", side: "user", text: "Tidy my desktop" },
          { id: "w1", side: "worked", seconds: 4 },
          { id: "a1", side: "bot", text: "Hi Sam" },
        ]}
        draft=""
        look={look}
        name="Wren"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenMessaged={() => undefined}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        unreadCount={2}
        working={false}
      />,
    ),
  );
  expect(container.querySelector("[data-testid='bot-chat']")?.getAttribute("data-bg")).toBe(
    "#fcfcfc",
  );
  expect(container.textContent).toContain("Tidy my desktop");
  expect(container.textContent).toContain("Hi Sam");
  expect(container.textContent).toContain("Worked for 4s");
  expect(container.textContent).toContain("Wren");
  expect(container.textContent).toContain("2");
  expect(container.textContent).not.toContain("project");
  expect(container.textContent).not.toContain("branch");
  expect(container.querySelector("[data-mascot]")).not.toBeNull();
  const backgrounds = [...container.querySelectorAll("[data-bg]")].map((node) =>
    node.getAttribute("data-bg"),
  );
  expect(backgrounds).toContain("#2A92FE");
  expect(backgrounds).toContain(BOT_CHAT_BOT_BUBBLE_LIGHT);
  const userBubble = [...container.querySelectorAll("[data-bg]")].find(
    (node) => node.textContent?.includes("Tidy my desktop") && !node.textContent.includes("Hi Sam"),
  );
  expect(userBubble?.getAttribute("data-bg")).toBe(botUserBubble(look).fill);
  expect(container.querySelector("[data-symbol='gearshape']")).toBeNull();
  expect(container.querySelector("[aria-label='More']")).toBeNull();
  expect(container.querySelector("[data-symbol='ellipsis']")).not.toBeNull();
  expect(container.querySelector("[aria-label='Wren actions']")).not.toBeNull();
  const name = [...container.querySelectorAll("span")].find((node) => node.textContent === "Wren");
  expect(name?.getAttribute("data-lines")).toBe("1");
  expect(name?.getAttribute("data-align")).toBe("center");
  const input = container.querySelector("input");
  expect(input?.getAttribute("placeholder")).toBe("Ask Wren");
  expect(container.querySelector("[data-symbol='plus']")).not.toBeNull();
  expect(container.querySelector("[data-symbol='mic']")).not.toBeNull();
  expect(container.querySelector("[data-symbol='arrow.up']")).not.toBeNull();
  expect(container.querySelector("[aria-label='Wren profile']")).not.toBeNull();
  expect(container.querySelector("[aria-label='Back']")).not.toBeNull();
  expect(container.querySelector("[data-symbol='waveform']")).toBeNull();
  expect(container.textContent).not.toContain("Share");
  expect(container.textContent).not.toContain("Thread");
  expect(container.querySelector("[data-symbol='terminal']")).toBeNull();
  expect(container.querySelector("[data-symbol='folder']")).toBeNull();
  expect(container.querySelector("[data-symbol='desktopcomputer']")).toBeNull();
  act(() => root.unmount());
});

it("greets a brand new bot with the mascot", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <BotChatScreen
        bubbles={[]}
        draft=""
        look={look}
        name="Wren"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenMessaged={() => undefined}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        working={false}
      />,
    ),
  );
  expect(container.textContent).toContain("Say hi to Wren");
  expect(container.querySelectorAll("[data-mascot]").length).toBeGreaterThan(1);
  expect(container.querySelector('[data-bouncing="true"]')).toBeNull();
  act(() => root.unmount());
});

it("paints the person's bubble in the bot colour and keeps the reply's markdown", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const openProfile = vi.fn();
  const blue = { handle: "appy", shape: "pebble" as const, color: "blue" };
  const reply = "**Ready**\n\n- stills\n- interiors";
  act(() =>
    root.render(
      <BotChatScreen
        bubbles={[
          { id: "u1", side: "user", text: "Send the stills" },
          { id: "a1", side: "bot", text: reply },
        ]}
        draft=""
        look={blue}
        name="Appy"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenMessaged={() => undefined}
        onOpenProfile={openProfile}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        working={false}
      />,
    ),
  );
  const userBubble = [...container.querySelectorAll("[data-bg]")].find(
    (node) =>
      node.textContent?.includes("Send the stills") && !node.textContent.includes("**Ready**"),
  );
  expect(userBubble?.getAttribute("data-bg")).toBe("#2A92FE");
  expect(container.querySelector("[data-markdown]")?.getAttribute("data-markdown")).toBe(reply);
  expect(container.querySelector("input")?.getAttribute("placeholder")).toBe("Ask Appy");
  act(() => {
    container.querySelector<HTMLButtonElement>("[aria-label='Appy profile']")?.click();
  });
  expect(openProfile).toHaveBeenCalled();
  act(() => root.unmount());
});

it("opens an incoming bot conversation and a message this bot sent", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const open = vi.fn();
  const from = vi.fn();
  const chat = document.createElement("div");
  const chatRoot = createRoot(chat);
  act(() =>
    chatRoot.render(
      <BotChatScreen
        bubbles={[
          { id: "m1", side: "messaged", name: "Desk Helper" },
          { id: "f1", side: "from", name: "Desk Helper", text: "Hello from the desk" },
        ]}
        draft=""
        look={look}
        name="Wren"
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenFrom={from}
        onOpenMessaged={open}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        working={false}
      />,
    ),
  );
  expect(chat.textContent).toContain("Messaged Desk Helper");
  expect(chat.textContent).toContain("Desk Helper messaged you");
  expect(chat.textContent).not.toContain("Hello from the desk");
  expect(chat.textContent).not.toContain("Message a bot");
  expect(chat.querySelector("[aria-label='Message a bot']")).toBeNull();
  act(() => {
    chat.querySelector<HTMLButtonElement>("[aria-label='Messaged Desk Helper']")?.click();
    chat.querySelector<HTMLButtonElement>("[aria-label='Desk Helper messaged you']")?.click();
  });
  expect(open).toHaveBeenCalledWith("m1");
  expect(from).toHaveBeenCalledWith("f1");
  act(() => chatRoot.unmount());
});

const chat = {
  name: "Wren",
  look,
  bubbles: [],
  sending: false,
  working: false,
  sendFill: "#2A92FE",
  sendIcon: "#FFFFFF",
  onBack: vi.fn(),
  onOpenMessaged: vi.fn(),
  onOpenProfile: vi.fn(),
};

it("keeps sent mail in scroll history across stale lists, later messages and reopening", async () => {
  const registry = AtomRegistry.make();
  const container = document.createElement("div");
  const root = createRoot(container);
  const environmentId = EnvironmentId.make("env");
  const list = emailList(environmentId, "wren", "thread");
  const draft: ConnectorActionView = {
    id: "reply",
    status: "pending",
    connector: "email",
    action: "send",
    to: ["reader@example.test"],
    cc: [],
    subject: "New subject",
    body: "New body",
    error: null,
    from: null,
    sentAt: null,
    createdAt: "2026-12-01T10:05:00Z",
    reply: null,
  };
  const receipt = { ...draft, status: "sent" as const, sentAt: "2026-12-01T10:06:00Z" };
  const older = { ...receipt, id: "older", subject: "Older", createdAt: "2026-12-01T09:00:00Z" };
  const refresh = (...actions: ConnectorActionView[]) =>
    act(() => registry.set(list, AsyncResult.success({ actions })));
  const initial = [{ id: "a", side: "bot" as const, text: "First message" }];
  function Chat({ handle, later }: { handle: string; later: boolean | "optimistic" }) {
    const bubbles = later
      ? [...initial, { id: "b", side: "user" as const, text: "Later message" }]
      : initial;
    const email = useBotEmailCards({
      environmentId,
      handle,
      threadId: "thread",
      canSend: true,
      bubbles,
      markAt: new Map([
        ["a", Date.parse("2026-12-01T10:00:00Z")],
        [later === "optimistic" ? "unrelated" : "b", Date.parse("2026-12-01T10:10:00Z")],
      ]),
    });
    return (
      <BotChatScreen
        {...chat}
        {...email}
        bubbles={bubbles}
        draft=""
        onChangeDraft={vi.fn()}
        onSend={vi.fn()}
      />
    );
  }
  const show = (handle: string, later: boolean | "optimistic") =>
    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <Chat key={handle} handle={handle} later={later} />
        </RegistryContext>,
      ),
    );
  const history = () => container.querySelector("section")!.textContent;
  const send = () => container.querySelector<HTMLButtonElement>('[aria-label="Send email"]');
  show("wren", false);
  refresh(draft, older);
  expect(send()?.disabled).toBe(false);
  approveEmail.mockReturnValueOnce(Effect.succeed({ action: receipt }));
  await act(async () => send()!.click());
  // The next list was read before the approval completed.
  refresh(draft, older);
  expect(send()).toBeNull();
  expect(history()).toMatch(/Older.*First message.*New subject/);
  native.scroll(40);
  native.scrollToEnd.mockClear();
  show("wren", "optimistic");
  expect(history()).toMatch(/Older.*First message.*New subject.*Later message/);
  show("wren", true);
  refresh(draft, older);
  native.resize();
  expect(native.scrollToEnd).not.toHaveBeenCalled();
  expect(send()).toBeNull();
  expect(history()).toMatch(/Older.*First message.*New subject.*Later message/);
  show("other", true);
  expect(container.textContent).not.toContain("New subject");
  expect(container.textContent).not.toContain("Older");
  show("wren", true);
  refresh(draft, older);
  expect(send()).toBeNull();
  refresh(receipt, older, draft);
  expect(send()).toBeNull();
  expect(history().match(/New subject/g)).toHaveLength(1);
  const retry = { ...draft, id: "retry", error: "Delivery failed" };
  refresh(retry, receipt, older);
  expect(history()).toMatch(/Later message.*Delivery failed.*Send email/);
  expect(send()?.disabled).toBe(false);
  refresh({ ...retry, status: "sending", error: null }, receipt, older);
  expect(send()).toBeNull();
  refresh(retry, receipt, older);
  await act(async () =>
    container.querySelector<HTMLButtonElement>(`[aria-label="Don't send"]`)!.click(),
  );
  refresh(retry, receipt, older);
  expect(send()).toBeNull();
  expect(history()).not.toContain("Delivery failed");
  expect(approveEmail).toHaveBeenCalledOnce();
  act(() => root.unmount());
  registry.dispose();
});

it("lets UIKit paste text once, blocks partial sends and reopens an image-only message", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const prepared = Promise.withResolvers<boolean>();
  const onPasteImages = vi.fn(() => prepared.promise);
  const onSend = vi.fn();
  const onChangeDraft = vi.fn();
  const image = {
    id: "photo",
    type: "image" as const,
    name: "pasted-image.png",
    mimeType: "image/png",
    sizeBytes: 4,
  };
  const render = (draft: string, attached = false) =>
    root.render(
      <BotChatScreen
        {...chat}
        environmentId={EnvironmentId.make("env")}
        bubbles={bubblesFromEntries([
          {
            kind: "user",
            id: "sent",
            text: ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
            attachments: [image],
            context: undefined,
            runId: null,
          },
        ])}
        draft={draft}
        attachments={attached ? [{ ...image, previewUri: "file:///paste.png" }] : []}
        onPasteImages={onPasteImages}
        onChangeDraft={onChangeDraft}
        onSend={onSend}
      />,
    );
  act(() => render("ac"));
  expect(container.querySelector('[data-image="photo"]')).not.toBeNull();
  expect(container.textContent).not.toContain(ATTACHMENT_ONLY_BOOTSTRAP_PROMPT);
  const input = container.querySelector("input")!;
  const send = container.querySelector<HTMLButtonElement>('[aria-label="Send"]')!;
  act(() => {
    input.value = "abc";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    native.paste({ type: "text", value: "b" });
    native.paste({ type: "images", uris: ["file:///paste.png", "file:///paste.png"] });
  });
  expect(onChangeDraft.mock.calls).toEqual([["abc"]]);
  expect(onPasteImages.mock.calls).toEqual([[["file:///paste.png"]]]);
  expect(send.disabled).toBe(true);
  await act(async () => prepared.resolve(false));
  expect(onSend).not.toHaveBeenCalled();
  expect(send.disabled).toBe(false);
  act(() => native.paste({ type: "unsupported" }));
  expect(native.alert).toHaveBeenCalledWith("Could not paste images");
  act(() => render("", true));
  act(() => send.click());
  expect(onSend).toHaveBeenCalledOnce();
  act(() => render(""));
  expect(send.disabled).toBe(true);
  act(() => root.unmount());
});

it("records, cancels and replaces the selection once without sending; offers error recovery", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const onSend = vi.fn();
  const onVoiceSettings = vi.fn();
  const record = vi.fn();
  const changed = vi.fn();
  const transcriber = {
    prepare: async () => ({ locale: "en-US", transcribe: async () => "green" }),
  };
  const getTranscriber = vi.fn((): typeof transcriber | null => transcriber);
  const requestPermission = vi.fn(async () => ({ granted: true, canAskAgain: true }));
  const session = new VoiceInputSession({
    recorder: {
      uri: "file:///voice.m4a",
      prepareToRecordAsync: async () => {},
      record,
      stop: async () => {},
    },
    getTranscriber,
    requestPermission,
    configureRecording: async () => {},
    releaseRecording: async () => {},
    sampleRecording: () => null,
    publishAudioLevels: vi.fn(),
    deleteRecording: vi.fn(),
    keepAwake: () => vi.fn(),
  });
  function Composer() {
    const [draft, setDraft] = useState("a red apple");
    const [selection, setSelection] = useState({ start: 2, end: 5 });
    const voice = useVoiceInputController({
      ownerKey: "env:bot-chat:wren",
      label: chat.name,
      readDraftMessage: () => draft,
      selection,
      onChangeDraftMessage: (text) => {
        changed(text);
        setDraft(text);
      },
      onChangeSelection: setSelection,
    });
    return (
      <BotChatScreen
        {...chat}
        draft={draft}
        onChangeDraft={setDraft}
        onSend={onSend}
        onVoiceSettings={onVoiceSettings}
        voice={{
          ...voice,
          selection,
          onStart: voice.start,
          onStop: voice.stop,
          onCancel: voice.cancel,
          onChangeSelection: setSelection,
        }}
      />
    );
  }
  const tap = (label: string) =>
    act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
  act(() =>
    root.render(
      <TestVoiceSession value={session}>
        <Composer />
      </TestVoiceSession>,
    ),
  );
  await tap("Start dictation");
  expect(record).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("0:00");
  await tap("Cancel dictation");
  expect(container.querySelector("input")?.value).toBe("a red apple");
  await tap("Start dictation");
  await tap("Finish dictation");
  expect(changed.mock.calls).toEqual([["a green apple"]]);
  expect(container.querySelector("input")?.value).toBe("a green apple");
  requestPermission.mockResolvedValueOnce({ granted: false, canAskAgain: false });
  await tap("Start dictation");
  expect(container.textContent).toContain("Microphone access is required");
  await tap("Open microphone settings");
  expect(native.settings).toHaveBeenCalledOnce();
  getTranscriber.mockReturnValueOnce(null);
  await tap("Start dictation");
  expect(container.textContent).toContain("Voice transcription is not available");
  await tap("Voice");
  expect(onVoiceSettings).toHaveBeenCalledOnce();
  await act(() =>
    session.start(createVoiceInputTarget("other", () => "", vi.fn(), { start: 0, end: 0 })),
  );
  await tap("Start dictation");
  expect(native.alert).toHaveBeenCalledWith("Another voice recording is already active.");
  expect(session.ownerKey).toBe("other");
  await act(async () => session.controller.cancel());
  expect(onSend).not.toHaveBeenCalled();
  act(() => root.unmount());
  session.dispose();
});

it("centers a long name on one line between the back and actions controls", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const longName = "North Side Apartment Search Assistant";
  act(() =>
    root.render(
      <BotChatScreen
        bubbles={[]}
        draft=""
        look={look}
        name={longName}
        onBack={() => undefined}
        onChangeDraft={() => undefined}
        onOpenMessaged={() => undefined}
        onOpenProfile={() => undefined}
        onSend={() => undefined}
        sendFill="#2A92FE"
        sendIcon="#FFFFFF"
        sending={false}
        working={false}
      />,
    ),
  );
  const labels = [...container.querySelectorAll("button")].map((node) =>
    node.getAttribute("aria-label"),
  );
  const back = labels.indexOf("Back");
  expect(labels[back + 1]).toBe(`${longName} profile`);
  expect(labels[back + 2]).toBe(`${longName} actions`);
  const title = [...container.querySelectorAll("span")].find(
    (node) => node.textContent === longName,
  );
  expect(title?.getAttribute("data-lines")).toBe("1");
  expect(title?.getAttribute("data-align")).toBe("center");
  act(() => root.unmount());
});
