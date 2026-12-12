import { isClearComposerCommand, parseSideChatCommand } from "@t3tools/shared/composerTrigger";
import {
  defaultInstanceIdForDriver,
  MULTI_ACCOUNT_DRIVERS,
  multiAccountDriverOf,
  resolveProjectProviderInstanceEnabled,
  type ModelSelection,
  type ProjectId,
  type ServerConfig,
} from "@t3tools/contracts";
import { isUsageLimitsCommand, pooledModelChoice } from "@t3tools/shared/usageLimits";

import * as DateTime from "effect/DateTime";

import { parseCodexFeedbackCommand } from "./threadFeedback.ts";

export type ComposerDispatchMode = "auto" | "queue" | "steer" | "restart";
export type ActiveTurnComposerAction = Exclude<ComposerDispatchMode, "auto">;

/** A cached account identifies the pool, not a request to bill that login. */
export function composerModelPool(
  config: Pick<ServerConfig, "providers" | "settings"> | null | undefined,
  selection: ModelSelection,
  projectId: ProjectId | null,
) {
  if (!config) return null;
  const { instanceId, model } = selection;
  const member = config.providers.find((provider) => provider.instanceId === instanceId);
  const driver =
    member?.driver ??
    multiAccountDriverOf(config.settings ?? { providerInstances: {} }, instanceId);
  if (!driver || !MULTI_ACCOUNT_DRIVERS.has(driver)) return null;
  const accounts = config.providers.filter((provider) => provider.driver === driver);
  if (accounts.length === 0 || (member && accounts.length === 1)) return null;
  const logicalId = defaultInstanceIdForDriver(driver);
  const choice = pooledModelChoice({
    driver,
    model,
    accounts: accounts.filter(
      (account) =>
        !config.settings ||
        resolveProjectProviderInstanceEnabled(config.settings, projectId, account.instanceId),
    ),
    nowMs: DateTime.toEpochMillis(DateTime.nowUnsafe()),
  });
  return {
    driver,
    modelSelection: instanceId === logicalId ? selection : { ...selection, instanceId: logicalId },
    selectable: choice?.selectable === true,
  };
}

export function resolveComposerDispatchMode(input: {
  readonly running: boolean;
  readonly alternateModifier: boolean;
  readonly activeTurnDefault?: ActiveTurnComposerAction;
  /** False while the active turn cannot take steering input, such as an explicit /compact. */
  readonly canSteer?: boolean;
}): ComposerDispatchMode {
  if (!input.running) return "auto";
  if (input.canSteer === false) return "queue";
  const defaultAction = input.activeTurnDefault ?? "steer";
  if (input.alternateModifier) return defaultAction === "queue" ? "steer" : "queue";
  return defaultAction;
}

// Automatic compaction takes steers only where the provider says a steer leaves it running.
export function compactionBlocksSteering(input: {
  readonly compactCommandIsActive: boolean;
  readonly compactionRunning: boolean;
  readonly steersDuringCompaction: boolean;
  readonly run: { readonly userMessageId: string } | undefined;
  readonly messages:
    | ReadonlyArray<{
        readonly id: string;
        readonly text: string;
        readonly attachments?: ReadonlyArray<unknown>;
      }>
    | undefined;
}): boolean {
  if (input.compactCommandIsActive) return true;
  if (!input.compactionRunning) return false;
  if (!input.steersDuringCompaction) return true;
  if (input.run === undefined) return false;
  const message = input.messages?.find((message) => message.id === input.run?.userMessageId);
  return (
    (message?.attachments?.length ?? 0) === 0 &&
    /^\/compact(?:\s|$)/i.test(message?.text.trim() ?? "")
  );
}

export function alternateComposerDispatchAction(
  activeTurnDefault?: ActiveTurnComposerAction,
): ActiveTurnComposerAction {
  return resolveComposerDispatchMode({
    running: true,
    alternateModifier: true,
    ...(activeTurnDefault === undefined ? {} : { activeTurnDefault }),
  }) as ActiveTurnComposerAction;
}

/** The composer runs these drafts itself, so they never queue for or steer a running turn. */
export function composerRunsDraftLocally(input: {
  readonly text: string;
  /** The text a send reads `/feedback` and `/clear` from, when it strips more than `text`. */
  readonly commandText?: string;
  readonly holdsOnlyText: boolean;
  readonly sideChat: boolean;
  readonly usageLimits: boolean;
  readonly codexFeedback: boolean;
  readonly freshSession: boolean;
}): boolean {
  if (input.sideChat && parseSideChatCommand(input.text) !== null) return true;
  if (!input.holdsOnlyText) return false;
  const commandText = input.commandText ?? input.text;
  return (
    (input.usageLimits && isUsageLimitsCommand(input.text)) ||
    (input.codexFeedback && parseCodexFeedbackCommand(commandText) !== null) ||
    (input.freshSession && isClearComposerCommand(commandText))
  );
}
