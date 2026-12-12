import {
  CommandId,
  isAccountPoolEnabled,
  MessageId,
  modelAccountRoute,
  multiAccountDriverOf,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import { DEFAULT_ACCOUNT_COOLDOWN_MS, ModelAccountPool } from "./ModelAccountPool.ts";
import {
  ACCOUNT_SIGN_IN_REQUIRED,
  isPrePromptRefusal,
  pickModelAccount,
  type ModelAccountPoolState,
  type ModelAccountRoutingSettings,
} from "./modelAccountRouting.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

/** Only an adapter refusal before the prompt allows a single automatic continuation. */
export function modelAccountFailoverCommand(input: {
  readonly run: Pick<
    OrchestrationV2Run,
    "id" | "explicitAccount" | "manualContinuationOfRunId" | "providerInstanceId"
  >;
  readonly shell: Pick<
    OrchestrationV2ThreadShell,
    | "id"
    | "projectId"
    | "providerInstanceId"
    | "modelSelection"
    | "latestRunId"
    | "archivedAt"
    | "settledOverride"
    | "pendingRuntimeRequest"
    | "status"
    | "lastErrorClass"
    | "lastErrorCode"
  >;
  readonly settings: ModelAccountRoutingSettings;
  readonly pool: ModelAccountPoolState;
  readonly nowMs: number;
}): OrchestrationV2Command | null {
  const { shell, settings, run } = input;
  const driver = multiAccountDriverOf(settings, shell.providerInstanceId);
  if (
    shell.status !== "failed" ||
    shell.lastErrorClass !== "provider_error" ||
    !isPrePromptRefusal(shell.lastErrorCode) ||
    run.id !== shell.latestRunId ||
    run.providerInstanceId !== shell.providerInstanceId ||
    run.explicitAccount === true ||
    run.manualContinuationOfRunId !== undefined ||
    driver === undefined ||
    !isAccountPoolEnabled(settings, driver) ||
    shell.archivedAt !== null ||
    shell.settledOverride === "settled" ||
    shell.pendingRuntimeRequest !== null ||
    modelAccountRoute(settings, driver, shell.modelSelection.model, shell.projectId) !== undefined
  ) {
    return null;
  }
  const pick = pickModelAccount({
    settings,
    projectId: shell.projectId,
    driver,
    model: shell.modelSelection.model,
    requested: shell.providerInstanceId,
    bound: shell.providerInstanceId,
    limited: shell.providerInstanceId,
    pool: input.pool,
    nowMs: input.nowMs,
  });
  if (pick.switchedFrom === null) return null;
  const identity = `account-failover:${shell.id}:${shell.latestRunId}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(identity),
    messageId: MessageId.make(identity),
    threadId: shell.id,
    manualContinuationOfRunId: shell.latestRunId,
    text: "",
    attachments: [],
    modelSelection: shell.modelSelection,
    explicitAccount: false,
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}

/** A quota failure cools the account, but says nothing about whether the prompt ran. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const settingsService = yield* ServerSettingsService.ServerSettingsService;
    const pool = yield* ModelAccountPool;

    const failOver = Effect.fn("ModelAccountFailoverWorker.failOver")(function* (
      run: OrchestrationV2Run,
    ) {
      const shell = yield* projections.getThreadShell(run.threadId);
      if (shell === null || shell.latestRunId !== run.id) return;
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      if (
        shell.lastErrorClass === "usage_limit" ||
        shell.lastErrorCode === ACCOUNT_SIGN_IN_REQUIRED
      ) {
        const resetMs = shell.usageLimitResetAt ? Date.parse(shell.usageLimitResetAt) : Number.NaN;
        yield* pool.coolDown(
          run.providerInstanceId,
          Number.isFinite(resetMs) ? resetMs : nowMs + DEFAULT_ACCOUNT_COOLDOWN_MS,
        );
      }
      if (!isPrePromptRefusal(shell.lastErrorCode)) return;
      const command = modelAccountFailoverCommand({
        shell,
        run,
        settings: yield* settingsService.getSettings,
        pool: {
          providers: yield* pool.providers,
          cooldowns: yield* pool.cooldowns,
        },
        nowMs,
      });
      if (command !== null) yield* threads.dispatch(command);
    });

    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && event.payload.status === "failed"
          ? failOver(event.payload).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("orchestration-v2.model-account-failover.failed", {
                  threadId: event.threadId,
                  cause,
                }),
              ),
            )
          : Effect.void,
      ),
    );
  }),
);
