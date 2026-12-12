import { assert, it } from "@effect/vitest";
import {
  CommandId,
  DEFAULT_SERVER_SETTINGS,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { makeController } from "@t3tools/shared/Quiescence";
import * as Calls from "./story/Calls.ts";
import * as StubAdapter from "./story/StubAdapter.ts";
import * as EffectWorker from "./EffectWorker.ts";
import { modelAccountFailoverCommand } from "./ModelAccountFailoverWorker.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const antigravity = ProviderDriverKind.make("antigravity");
const accountA = ProviderInstanceId.make("antigravity");
const accountB = ProviderInstanceId.make("antigravity_work");
const accountC = ProviderInstanceId.make("antigravity_side");
const personalProject = ProjectId.make("project:model-accounts-personal");
const restrictedProject = ProjectId.make("project:model-accounts-restricted");
const adapter = (instanceId: ProviderInstanceId) =>
  ({
    instanceId,
    driver: antigravity,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
    openSession: () => Effect.die("No provider process needed for selection routing"),
  }) as ProviderAdapter.ProviderAdapterV2["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerWithAccounts = (
  providers: Ref.Ref<ReadonlyArray<ServerProvider>>,
  makeAdapter = adapter,
) =>
  Layer.mergeAll(
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(layerDatabase)),
    ProviderReplayHarness.layerWithRegistry(
      { name: "model-accounts" },
      ProviderAdapterRegistry.layerFromAdapters([
        makeAdapter(accountA),
        makeAdapter(accountB),
        makeAdapter(accountC),
      ]),
      {
        databaseLayer: layerDatabase,
        runEffectWorker: false,
        providerInstances: {
          listInstances: Ref.get(providers).pipe(
            Effect.map((accounts) =>
              accounts.map(
                (account) =>
                  ({
                    instanceId: account.instanceId,
                    snapshot: { getSnapshot: Effect.succeed(account) },
                  }) as ProviderInstance,
              ),
            ),
          ),
        },
        settings: {
          providerInstances: {
            [accountA]: { driver: antigravity, enabled: true },
            [accountB]: { driver: antigravity, enabled: true },
            [accountC]: { driver: antigravity, enabled: true },
          },
          projectSettingsOverrides: {
            [personalProject]: { providerInstances: { [accountB]: { enabled: false } } },
            [restrictedProject]: { providerInstances: { [accountA]: { enabled: false } } },
          },
          modelAccounts: {
            [antigravity]: { "gemini-4-neon": accountA, "gemini-4-hydrogen": accountB },
          },
        },
      },
    ),
  );

const layerTest = layerWithAccounts(Ref.makeUnsafe<ReadonlyArray<ServerProvider>>([]));

it.effect("records each mapped Antigravity model on the account that runs it", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make("thread:model-accounts");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create-model-accounts"),
      threadId,
      projectId: ProjectId.make("project:model-accounts"),
      title: "Model accounts",
      modelSelection: { instanceId: accountA, model: "gemini-4-hydrogen" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    const created = yield* projections.getThreadProjection(threadId);
    assert.deepEqual(created.thread.modelSelection, {
      instanceId: accountB,
      model: "gemini-4-hydrogen",
    });

    yield* orchestrator.dispatch({
      type: "thread.model-selection.set",
      commandId: CommandId.make("switch-model-accounts"),
      threadId,
      modelSelection: { instanceId: accountB, model: "gemini-4-neon" },
    });
    const switched = yield* projections.getThreadProjection(threadId);
    assert.deepEqual(switched.thread.modelSelection, {
      instanceId: accountA,
      model: "gemini-4-neon",
    });
  }).pipe(Effect.provide(layerTest)),
);

it.effect("keeps queued-edit account provenance explicit only for explicit picks", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make("thread:model-accounts-queued-provenance");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create-model-accounts-queued-provenance"),
      threadId,
      projectId: ProjectId.make("project:model-accounts"),
      title: "Queued provenance",
      modelSelection: { instanceId: accountA, model: unpinned },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("send-model-accounts-active-provenance"),
      threadId,
      messageId: MessageId.make("message:model-accounts-active-provenance"),
      text: "active",
      attachments: [],
      modelSelection: { instanceId: accountA, model: unpinned },
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });

    const pinnedModel = "gemini-4-neon";
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("send-model-accounts-explicit-queued"),
      threadId,
      messageId: MessageId.make("message:model-accounts-explicit-queued"),
      text: "explicit",
      attachments: [],
      modelSelection: { instanceId: accountB, model: pinnedModel },
      explicitAccount: true,
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "mobile",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("send-model-accounts-logical-queued"),
      threadId,
      messageId: MessageId.make("message:model-accounts-logical-queued"),
      text: "logical",
      attachments: [],
      modelSelection: { instanceId: accountB, model: pinnedModel },
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "mobile",
    });

    const before = yield* projections.getThreadProjection(threadId);
    const explicitQueued = before.runs.find(
      (run) => run.userMessageId === MessageId.make("message:model-accounts-explicit-queued"),
    )!;
    const logicalQueued = before.runs.find(
      (run) => run.userMessageId === MessageId.make("message:model-accounts-logical-queued"),
    )!;
    assert.equal(explicitQueued.modelSelection.instanceId, accountB);
    assert.equal(explicitQueued.explicitAccount, true);
    assert.equal(logicalQueued.modelSelection.instanceId, accountA);
    assert.isUndefined(logicalQueued.explicitAccount);

    yield* orchestrator.dispatch({
      type: "queued-run.edit",
      commandId: CommandId.make("edit-model-accounts-explicit-text-only"),
      threadId,
      runId: explicitQueued.id,
      text: "explicit text only",
    });
    yield* orchestrator.dispatch({
      type: "queued-run.edit",
      commandId: CommandId.make("edit-model-accounts-explicit-selection"),
      threadId,
      runId: explicitQueued.id,
      text: "explicit selection",
      modelSelection: { instanceId: accountB, model: pinnedModel },
      explicitAccount: true,
    });
    yield* orchestrator.dispatch({
      type: "queued-run.edit",
      commandId: CommandId.make("edit-model-accounts-logical-text-only"),
      threadId,
      runId: logicalQueued.id,
      text: "logical text only",
    });
    yield* orchestrator.dispatch({
      type: "queued-run.edit",
      commandId: CommandId.make("edit-model-accounts-logical-selection"),
      threadId,
      runId: logicalQueued.id,
      text: "logical selection",
      modelSelection: { instanceId: accountB, model: pinnedModel },
    });

    const after = yield* projections.getThreadProjection(threadId);
    const explicitAfter = after.runs.find((run) => run.id === explicitQueued.id)!;
    const logicalAfter = after.runs.find((run) => run.id === logicalQueued.id)!;
    assert.equal(explicitAfter.modelSelection.instanceId, accountB);
    assert.equal(explicitAfter.explicitAccount, true);
    assert.equal(logicalAfter.modelSelection.instanceId, accountA);
    assert.isUndefined(logicalAfter.explicitAccount);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("keeps the picked account when the route's account is disabled for the project", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make("thread:model-accounts-personal");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create-model-accounts-personal"),
      threadId,
      projectId: personalProject,
      title: "Model accounts",
      modelSelection: { instanceId: accountA, model: "gemini-4-hydrogen" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "thread.model-selection.set",
      commandId: CommandId.make("switch-model-accounts-personal"),
      threadId,
      modelSelection: { instanceId: accountA, model: "gemini-4-hydrogen" },
    });
    const thread = yield* projections.getThreadProjection(threadId);
    assert.deepEqual(thread.thread.modelSelection, {
      instanceId: accountA,
      model: "gemini-4-hydrogen",
    });
  }).pipe(Effect.provide(layerTest)),
);

const unpinned = "gemini-4-flash";
const snapshot = (instanceId: ProviderInstanceId, usedPercent: number): ServerProvider => ({
  instanceId,
  driver: antigravity,
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-11-30T11:00:00.000Z",
  models: [{ slug: unpinned, name: "Flash", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
  usageLimits: {
    checkedAt: "2026-11-30T11:00:00.000Z",
    windows: [
      {
        id: "gemini-weekly",
        kind: "weekly",
        label: "Weekly",
        usedPercent,
        resetsAt: "2099-01-01T00:00:00.000Z",
      },
    ],
  },
});

const createCommand = (threadId: ThreadId, commandId: string) =>
  ({
    type: "thread.create",
    commandId: CommandId.make(commandId),
    threadId,
    projectId: ProjectId.make("project:model-accounts"),
    title: "Placement",
    modelSelection: {
      instanceId: accountA,
      model: unpinned,
      options: [{ id: "effort", value: "high" }],
    },
    explicitAccount: false,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  }) as const;

it.effect("counts each created thread once, never a replay or a refused create", () => {
  const providers = Ref.makeUnsafe<ReadonlyArray<ServerProvider>>([
    snapshot(accountA, 10),
    snapshot(accountB, 40),
  ]);
  return Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make("thread:model-accounts-replay");
    const create = createCommand(threadId, "create-replay");
    yield* orchestrator.dispatch(create);
    const replay = yield* orchestrator.dispatch(create);
    assert.isTrue(replay.replayed);
    const refused = yield* Effect.exit(
      orchestrator.dispatch(createCommand(threadId, "create-replay-again")),
    );
    assert.isTrue(refused._tag === "Failure");
    const pinned = ThreadId.make("thread:model-accounts-explicit");
    yield* orchestrator.dispatch({ ...createCommand(pinned, "explicit"), explicitAccount: true });
    const next = ThreadId.make("thread:model-accounts-next");
    yield* orchestrator.dispatch(createCommand(next, "next"));
    assert.equal(
      (yield* projections.getThreadProjection(next)).thread.providerInstanceId,
      accountB,
    );
  }).pipe(Effect.provide(layerWithAccounts(providers)));
});

it.effect(
  "rotates pooled launches across unequal quotas and keeps each first turn on its binding",
  () => {
    const providers = Ref.makeUnsafe<ReadonlyArray<ServerProvider>>([
      snapshot(accountA, 85),
      snapshot(accountB, 2),
      snapshot(accountC, 52),
    ]);
    return Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const place = (index: number) =>
        Effect.gen(function* () {
          const threadId = ThreadId.make(`thread:spread-${index}`);
          const create = createCommand(threadId, `create-${index}`);
          yield* orchestrator.dispatch(create);
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`send-${index}`),
            threadId,
            messageId: MessageId.make(`message:spread-${index}`),
            text: "Hello",
            attachments: [],
            modelSelection: create.modelSelection,
            explicitAccount: false,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const projection = yield* projections.getThreadProjection(threadId);
          const instanceId = projection.thread.providerInstanceId;
          assert.deepEqual(projection.runs[0]?.modelSelection, {
            ...create.modelSelection,
            instanceId,
          });
          assert.equal(projection.providerThreads[0]?.providerInstanceId, instanceId);
          return instanceId;
        });
      assert.deepEqual(yield* Effect.forEach([1, 2, 3, 4], place), [
        accountA,
        accountB,
        accountC,
        accountA,
      ]);
      const placed = yield* Effect.forEach([5, 6, 7, 8, 9, 10], place, {
        concurrency: "unbounded",
      });
      assert.sameMembers(placed, [accountA, accountB, accountC, accountA, accountB, accountC]);
      const threads = yield* ThreadManagement.ThreadManagementService;
      for (const target of [accountB, accountC]) {
        const id = ThreadId.make(`thread:restricted-${target}`);
        yield* threads.dispatch({
          ...createCommand(id, `create-restricted-${target}`),
          projectId: restrictedProject,
        });
        assert.equal((yield* threads.getThreadShell(id))?.providerInstanceId, target);
      }
      assert.equal(yield* place(11), accountB);
    }).pipe(Effect.provide(layerWithAccounts(providers)));
  },
);

it.effect("moves a thread off a spent account and leaves a notice in the thread", () => {
  const providers = Ref.makeUnsafe<ReadonlyArray<ServerProvider>>([
    snapshot(accountA, 0),
    snapshot(accountB, 0),
  ]);
  return Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make("thread:model-accounts-failover");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create-model-accounts-failover"),
      threadId,
      projectId: ProjectId.make("project:model-accounts"),
      title: "Failover",
      modelSelection: { instanceId: accountA, model: unpinned },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("send-model-accounts-failover"),
      threadId,
      messageId: MessageId.make("message:model-accounts-failover"),
      text: "Hello",
      attachments: [],
      modelSelection: { instanceId: accountA, model: unpinned },
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    // The turn ends; the switch applies to the next one.
    yield* orchestrator.dispatch({
      type: "thread.stop",
      commandId: CommandId.make("stop-model-accounts-failover"),
      threadId,
    });
    yield* Ref.set(providers, [snapshot(accountA, 100), snapshot(accountB, 30)]);
    yield* orchestrator.dispatch({
      type: "thread.model-selection.set",
      commandId: CommandId.make("switch-model-accounts-failover"),
      threadId,
      modelSelection: { instanceId: accountA, model: unpinned },
    });
    const projection = yield* projections.getThreadProjection(threadId);
    assert.deepEqual(projection.thread.modelSelection, { instanceId: accountB, model: unpinned });
    const notice = projection.turnItems.find((item) => item.type === "system_notice");
    assert.equal(notice?.type === "system_notice" ? notice.title : undefined, "Switched account");
    assert.include(
      notice?.type === "system_notice" ? notice.message : "",
      "hit its usage limit, so this thread continues on antigravity_work",
    );
  }).pipe(Effect.provide(layerWithAccounts(providers)));
});

it.effect.each(["expired", "refused", "ambiguous", "explicit", "configuration", "tool"] as const)(
  "dispatches the original prompt only after definitive non-delivery (%s)",
  (failure) => {
    const next = failure === "expired" ? accountC : accountB;
    const accounts = [
      snapshot(accountA, 0),
      ...(next === accountC ? [snapshot(accountB, 100)] : []),
      snapshot(next, 70),
    ];
    const providers = Ref.makeUnsafe<ReadonlyArray<ServerProvider>>(accounts);
    const accepted: ProviderAdapter.ProviderAdapterV2TurnInput[] = [];
    const opened: ProviderInstanceId[] = [];
    const makeAdapter = (key: ProviderInstanceId): ProviderAdapter.ProviderAdapterV2["Service"] => {
      const stub = StubAdapter.make({
        key,
        config: { driver: antigravity },
        calls: Calls.make(makeController().tracker),
        turns: new Map(),
      });
      return {
        ...stub,
        openSession: (session) =>
          Effect.gen(function* () {
            opened.push(key);
            if (key === accountA && (failure === "expired" || failure === "configuration")) {
              return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
                driver: antigravity,
                providerSessionId: session.providerSessionId,
                ...(failure === "expired" ? { requiresSignIn: true } : {}),
              });
            }
            return {
              ...(yield* stub.openSession(session)),
              unloadThread: () => Effect.void,
              interruptTurn: () => Effect.void,
              startTurn: (turn: ProviderAdapter.ProviderAdapterV2TurnInput) => {
                if (key === accountA) {
                  return Effect.fail(
                    new ProviderAdapter.ProviderAdapterTurnStartError({
                      driver: antigravity,
                      threadId: turn.threadId,
                      providerThreadId: turn.providerThread.id,
                      runId: turn.runId,
                      refusedBeforePrompt: failure !== "ambiguous",
                    }),
                  );
                }
                return Effect.sync(() => {
                  accepted.push(turn);
                });
              },
            };
          }),
      };
    };
    return Effect.gen(function* () {
      const threads = yield* ThreadManagement.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const threadId = ThreadId.make("thread:refusal");
      const create = createCommand(threadId, "create-refusal");
      yield* threads.dispatch({
        ...create,
        explicitAccount: failure === "explicit",
        initialMessage: {
          messageId: MessageId.make("message:refusal"),
          text: "Only once",
          attachments: [],
        },
      });
      yield* worker.drain();
      if (failure === "configuration") {
        // Opening a session has its own bounded retries on the original account.
        for (const delay of [100, 200, 400, 800]) {
          yield* TestClock.adjust(delay);
          yield* worker.drain();
        }
      }
      const shell = yield* threads.getThreadShell(threadId);
      const first = (yield* threads.getThreadProjection(threadId)).runs[0]!;
      assert.equal(first.status, "failed");
      const retry = modelAccountFailoverCommand({
        shell: shell!,
        run: first,
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          providerInstances: Object.fromEntries(
            accounts.map(({ instanceId }) => [instanceId, { driver: antigravity, enabled: true }]),
          ),
        },
        pool: { providers: accounts, cooldowns: new Map() },
        nowMs: 0,
      });
      if (failure === "tool") {
        // Late evidence of execution overrides even a typed pre-prompt refusal.
        const now = yield* DateTime.now;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        yield* projections.apply({
          id: EventId.make("late-tool-event"),
          type: "turn-item.updated",
          threadId,
          runId: first.id,
          occurredAt: now,
          payload: {
            id: TurnItemId.make("late-tool"),
            threadId,
            runId: first.id,
            nodeId: first.rootNodeId,
            providerThreadId: first.providerThreadId,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 10,
            status: "completed",
            title: "Late tool result",
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "command_execution",
            input: "synthetic",
          },
        });
        assert.isNotNull(retry);
        yield* threads.dispatch(retry!).pipe(Effect.flip);
        yield* worker.drain();
        assert.deepEqual(opened, [accountA]);
        return;
      }
      if (failure !== "expired" && failure !== "refused") {
        assert.isNull(retry);
        assert.deepEqual([...new Set(opened)], [accountA]);
        return;
      }
      assert.isNotNull(retry);
      yield* threads.dispatch(retry!);
      yield* worker.drain();
      assert.deepEqual(opened, [accountA, next]);
      assert.equal(accepted.length, 1);
      assert.deepEqual(accepted[0]?.modelSelection, {
        ...create.modelSelection,
        instanceId: next,
      });
      assert.equal(accepted[0]?.message.text, "Only once");
      assert.equal(accepted[0]?.providerThread.providerInstanceId, next);
    }).pipe(Effect.provide(layerWithAccounts(providers, makeAdapter)));
  },
);
