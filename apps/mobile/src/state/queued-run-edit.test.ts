import { describe, expect, it, vi } from "vite-plus/test";
import { Atom } from "effect/reactivity";
import {
  ChatAttachmentId,
  ComposerContextId,
  EnvironmentId,
  MessageId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ChatAttachment,
  type ComposerContextRecord,
  type OrchestrationMessageContext,
} from "@t3tools/contracts";
import { appAtomRegistry } from "./atom-registry";
import {
  activeComposerDraftKey,
  beginQueuedRunEdit,
  getQueuedRunEdit,
  queuedEditDraftKey,
  resolveQueuedEditPayload,
  startQueuedRunEditSave,
  type QueuedRunEdit,
} from "./queued-run-edit";
import { scopedThreadKey } from "../lib/scopedEntities";
import { selectThreadModel } from "./thread-model-selection";
import { threadComposerErrorsAtom } from "./thread-composer-error";
import {
  flushComposerDrafts,
  getComposerDraftSnapshot,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "./use-composer-drafts";

vi.mock("../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("./session", () => ({ readEnvironmentScope: () => false }));
vi.mock("./threads", () => ({
  environmentThreadShells: { threadShellAtom: () => Atom.make(null) },
  threadEnvironment: { setModelSelection: {} },
}));

vi.mock("expo-file-system", () => ({
  Directory: class {
    create() {}
  },
  File: class {
    exists = false;
    create() {}
    write() {}
    moveSync() {}
  },
  Paths: { document: { uri: "file:///documents" } },
}));

const image = (id: string): ChatAttachment => ({
  type: "image",
  id: ChatAttachmentId.make(id),
  name: `${id}.png`,
  mimeType: "image/png",
  sizeBytes: 10,
});

function edit(attachments: ReadonlyArray<ChatAttachment>): QueuedRunEdit {
  return {
    runId: RunId.make("run-1"),
    messageId: MessageId.make("message-1"),
    originalText: "original",
    existingAttachments: attachments,
  };
}

function record(attachment: ChatAttachment, index: number): ComposerContextRecord {
  const binding = {
    version: 1,
    contextId: ComposerContextId.make(`ctx-${index}`),
    label: attachment.name,
    attachmentId: attachment.id,
    name: attachment.name,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
  } as const;
  return attachment.type === "image" ? { ...binding, kind: "image" } : { ...binding, kind: "file" };
}

function context(attachmentIds: ReadonlyArray<string>): OrchestrationMessageContext {
  return { version: 1, records: attachmentIds.map((id, index) => record(image(id), index)) };
}

describe("resolveQueuedEditPayload", () => {
  it("resends the kept server attachments ahead of the newly uploaded ones", () => {
    const payload = resolveQueuedEditPayload({
      edit: edit([image("kept")]),
      draftContext: undefined,
      draftAttachments: [{ id: "draft-1" }],
      uploaded: [image("uploaded")],
    });

    expect(payload.attachments.map((attachment) => attachment.id)).toEqual(["kept", "uploaded"]);
  });

  it("rebinds context records from the draft's ids to the uploaded ones", () => {
    const payload = resolveQueuedEditPayload({
      edit: edit([]),
      draftContext: context(["draft-1"]),
      draftAttachments: [{ id: "draft-1" }],
      uploaded: [image("uploaded")],
    });

    expect(payload.context?.records).toEqual([
      expect.objectContaining({ attachmentId: "uploaded" }),
    ]);
  });

  it("drops the record of an attachment the user removed", () => {
    const payload = resolveQueuedEditPayload({
      edit: edit([image("kept")]),
      draftContext: context(["kept", "gone"]),
      draftAttachments: [],
      uploaded: [],
    });

    expect(payload.attachments.map((attachment) => attachment.id)).toEqual(["kept"]);
    expect(payload.context?.records).toEqual([expect.objectContaining({ attachmentId: "kept" })]);
  });
});

describe("beginQueuedRunEdit", () => {
  it("silently drops an untouched edit when its run starts", () => {
    const threadKey = "env-exit:thread-untouched";
    const runId = RunId.make("run-1");
    const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
      { id: runId, status: "queued" },
    ]);
    beginQueuedRunEdit(threadKey, edit([]), runs);

    appAtomRegistry.set(runs, [{ id: runId, status: "running" }]);

    expect(getQueuedRunEdit(threadKey)).toBeNull();
    expect(getComposerDraftSnapshot(threadKey).text).toBe("");
    expect(getComposerDraftSnapshot(queuedEditDraftKey(threadKey, runId)).text).toBe("");
    expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBeUndefined();
  });

  it("recovers changed text into an empty thread draft", async () => {
    await waitForComposerDraftsLoaded();
    const threadKey = "env-exit:thread-changed-recover";
    const runId = RunId.make("run-1");
    const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
      { id: runId, status: "queued" },
    ]);
    beginQueuedRunEdit(threadKey, edit([]), runs);
    setComposerDraftText(queuedEditDraftKey(threadKey, runId), "revised");

    appAtomRegistry.set(runs, [{ id: runId, status: "running" }]);
    await flushComposerDrafts();

    expect(getQueuedRunEdit(threadKey)).toBeNull();
    expect(getComposerDraftSnapshot(threadKey).text).toBe("revised");
    expect(getComposerDraftSnapshot(queuedEditDraftKey(threadKey, runId)).text).toBe("");
    expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBe(
      "That message already started. Your edit is back in the composer.",
    );
  });

  it("ends a changed edit when its run starts, without the thread's composer mounted", () => {
    const threadKey = "env-exit:thread-exit";
    const runId = RunId.make("run-1");
    const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
      { id: runId, status: "queued" },
    ]);
    setComposerDraftText(threadKey, "other work");
    beginQueuedRunEdit(threadKey, edit([]), runs);
    setComposerDraftText(queuedEditDraftKey(threadKey, runId), "changed");

    appAtomRegistry.set(runs, [{ id: runId, status: "running" }]);

    expect(getQueuedRunEdit(threadKey)).toBeNull();
    expect(getComposerDraftSnapshot(threadKey).text).toBe("other work");
    expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBe(
      "That message already started, so the edit was discarded.",
    );
  });
  it("seeds an explicit account pick so a text-only save keeps it", () => {
    const threadKey = "env-provenance:thread-explicit";
    const modelSelection = { instanceId: ProviderInstanceId.make("codex_work"), model: "gpt-6.2" };
    const queued = { ...edit([]), modelSelection, explicitAccount: true };
    const runs = Atom.make([{ id: queued.runId, status: "queued" }]);

    beginQueuedRunEdit(threadKey, queued, runs);

    const draft = getComposerDraftSnapshot(queuedEditDraftKey(threadKey, queued.runId));
    expect(draft.modelSelection).toEqual(modelSelection);
    expect(draft.explicitAccount).toBe(true);
  });
});

describe("queued edit account provenance", () => {
  it("seeds an explicit account pick so a text-only save keeps it", () => {
    const threadKey = "env-provenance:thread-explicit";
    const modelSelection = { instanceId: ProviderInstanceId.make("codex_work"), model: "gpt-6.2" };
    const queued = { ...edit([]), modelSelection, explicitAccount: true };
    const runs = Atom.make([{ id: queued.runId, status: "queued" }]);

    beginQueuedRunEdit(threadKey, queued, runs);

    const draft = getComposerDraftSnapshot(queuedEditDraftKey(threadKey, queued.runId));
    expect(draft.modelSelection).toEqual(modelSelection);
    expect(draft.explicitAccount).toBe(true);
  });

  it.each([undefined, false])(
    "seeds missing or ordinary provenance as non-explicit instead of inferring it (%s)",
    (explicitAccount) => {
      const threadKey = `env-provenance:thread-ordinary-${explicitAccount}`;
      const modelSelection = {
        instanceId: ProviderInstanceId.make("codex_work"),
        model: "gpt-6.2",
      };
      const queued = { ...edit([]), modelSelection, explicitAccount };
      const runs = Atom.make([{ id: queued.runId, status: "queued" }]);

      beginQueuedRunEdit(threadKey, queued, runs);

      const draft = getComposerDraftSnapshot(queuedEditDraftKey(threadKey, queued.runId));
      expect(draft.modelSelection).toEqual(modelSelection);
      expect(draft.explicitAccount).toBe(false);
    },
  );
});

describe("activeComposerDraftKey", () => {
  const threadKey = "env:thread";
  const editKey = queuedEditDraftKey(threadKey, RunId.make("run-1"));

  it("keeps a queued edit's draft while that edit is open", () => {
    expect(activeComposerDraftKey(threadKey, editKey, edit([]))).toBe(editKey);
  });

  it("falls back to the thread's draft once the edit has ended", () => {
    expect(activeComposerDraftKey(threadKey, editKey, null)).toBe(threadKey);
  });
});

it("blocks model and option picks while a queued edit save is in flight", () => {
  const ref = {
    environmentId: EnvironmentId.make("env-model-save"),
    threadId: ThreadId.make("thread"),
  };
  const threadKey = scopedThreadKey(ref.environmentId, ref.threadId);
  const originalSelection = { instanceId: ProviderInstanceId.make("codex"), model: "original" };
  const edited = { ...edit([]), modelSelection: originalSelection };
  const draftKey = queuedEditDraftKey(threadKey, edited.runId);
  const runs = Atom.make([{ id: edited.runId, status: "queued" }]);
  beginQueuedRunEdit(threadKey, edited, runs);
  const finishSave = startQueuedRunEditSave(threadKey)!;
  const changed = {
    ...originalSelection,
    model: "changed",
    options: [{ id: "effort", value: "high" }],
  };
  selectThreadModel({ ...ref, draftKey }, changed);
  expect(getComposerDraftSnapshot(draftKey).modelSelection).toEqual(originalSelection);
  finishSave(false);
  selectThreadModel({ ...ref, draftKey }, changed);
  expect(getComposerDraftSnapshot(draftKey).modelSelection).toEqual(changed);
});
