import type { EnvironmentId } from "@t3tools/contracts";
import type { NewBotInput } from "@t3tools/bots/settings";

/** One paired machine, labeled the way the rest of the app already labels it. */
export interface BotMachineChoice {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export type BotComputerAction =
  | "status"
  | "attach"
  | "takeover"
  | "handback"
  | "cancel-takeover"
  | "viewer-ticket";

export type BotEndpoint =
  | { readonly kind: "collection" }
  | { readonly kind: "bot"; readonly handle: string }
  | { readonly kind: "connectors"; readonly handle: string }
  | { readonly kind: "email"; readonly handle: string }
  | { readonly kind: "connector-connect"; readonly handle: string; readonly connectorId: string }
  | { readonly kind: "connector-disconnect"; readonly handle: string; readonly connectorId: string }
  | { readonly kind: "actions"; readonly handle: string; readonly threadId: string }
  | { readonly kind: "action-send"; readonly handle: string; readonly actionId: string }
  | { readonly kind: "action-decline"; readonly handle: string; readonly actionId: string }
  | { readonly kind: "action-update"; readonly handle: string; readonly actionId: string }
  | { readonly kind: "computer"; readonly handle: string; readonly action: BotComputerAction };

/** A bots HTTP call for one environment. `POST` collection is `POST /api/bots`. */
export interface BotHttpCall {
  readonly environmentId: EnvironmentId;
  readonly method: "GET" | "POST" | "PATCH" | "DELETE";
  readonly endpoint: BotEndpoint;
  readonly body?: unknown;
  /** Attach can spend a while creating the bot's Space. */
  readonly timeoutMs?: number;
}

export interface BotSearch {
  readonly bot?: string;
  readonly environment?: string;
}

/** The machine picker is only there once a second machine is connected. */
export function showMachineControl(machineCount: number): boolean {
  return machineCount > 1;
}

/** `null` keeps every machine. A machine id keeps only the bots that live there. */
export function botsOnMachine<Bot extends { readonly environmentId: string }>(
  bots: readonly Bot[],
  environmentId: string | null,
): readonly Bot[] {
  if (environmentId === null || environmentId === "") return bots;
  return bots.filter((bot) => bot.environmentId === environmentId);
}

/**
 * Which bot the page should open. A handle that exists on two machines needs
 * the machine too; otherwise the Mac bot would open for a T1 link.
 */
export function resolveOpenBot<
  Bot extends { readonly handle: string; readonly environmentId: string },
>(bots: readonly Bot[], search: BotSearch): Bot | null {
  const named = search.bot === undefined ? bots : bots.filter((bot) => bot.handle === search.bot);
  const scoped =
    search.environment === undefined
      ? named
      : named.filter((bot) => bot.environmentId === search.environment);
  if (search.bot !== undefined && search.environment !== undefined) return scoped[0] ?? null;
  if (search.bot !== undefined) return named.length === 1 ? (named[0] ?? null) : null;
  if (search.environment !== undefined) return scoped[0] ?? null;
  return bots[0] ?? null;
}

/** `POST /api/bots` on the chosen machine, including the look the form picked. */
export function botCreateCall(environmentId: EnvironmentId, input: NewBotInput): BotHttpCall {
  return {
    environmentId,
    method: "POST",
    endpoint: { kind: "collection" },
    body: input,
  };
}
