import { useAtomValue } from "@effect/atom-react";
import { BotComputerSummary } from "@t3tools/bots/computer";
import {
  presentServerConnectors,
  type BotConnector,
  type BotConnectorWrite,
  type EmailCallbackResponse,
  type EmailConnectResponse,
  type EmailProviderId,
} from "@t3tools/bots/connectors";
import type { BotCharacterId, NewBotInput } from "@t3tools/bots/settings";
import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import { botModelDefaultsKey, isBotHelperThread } from "@t3tools/client-runtime/state/models";
import {
  createEnvironmentCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";

import { m } from "~/i18n/messages";

import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  readPrimaryEnvironmentId,
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { environmentSummaries } from "~/state/presentation";
import { primaryServerConfigAtom } from "~/state/server";
import { readEnvironmentScope, useEnvironmentsWithScope } from "~/state/session";

import { botCreateCall, type BotHttpCall, type BotMachineChoice } from "./botMachines.ts";
import type { BotModelRef } from "./botModels.ts";

export type { BotMachineChoice } from "./botMachines.ts";
export { botsOnMachine, resolveOpenBot, showMachineControl } from "./botMachines.ts";

export interface BotCard {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly handle: string;
  readonly name: string;
  readonly main: boolean;
  readonly character: BotCharacterId;
  readonly threadId: string | null;
  readonly characterState: "idle" | "thinking" | "speaking" | "error";
  readonly modelPath: string | null;
  readonly configuredModelPath?: string | null;
  readonly preferredModel?: BotModelRef | null;
  /** The model the bot's threads run on now, and the one it would get without its own. */
  readonly effectiveModel?: BotModelRef;
  readonly defaultModel?: BotModelRef;
  readonly coreScriptUrl: string | null;
  readonly sealed: boolean;
  readonly dailyTokenCap: number | null;
  /** The voice the bot speaks with, and the configured one (null uses the default). */
  readonly voice?: string;
  readonly configuredVoice?: string | null;
  /** The mascot: a shape id and a palette colour id, already normalised by the server. */
  readonly shape: string;
  readonly color: string;
  /** Lets the main view switch between the chat and the character. */
  readonly characterMode?: boolean;
  /** Whether the desktop pet shows this bot (resolved), and the stored choice (null follows Character Mode). */
  readonly pet?: boolean;
  readonly configuredPet?: boolean | null;
  /** Computer status from the bot list. Null when the bot has no computer. */
  readonly computer?: BotComputerSummary | null;
}

const decodeBotComputer = Schema.decodeUnknownExit(Schema.NullOr(BotComputerSummary));

function readBotCard(value: unknown, environmentId: EnvironmentId): BotCard | null {
  if (typeof value !== "object" || value === null) return null;
  const card = value as Omit<BotCard, "environmentId"> & { readonly computer?: unknown };
  const decoded = decodeBotComputer(card.computer ?? null);
  return {
    ...card,
    environmentId,
    computer: decoded._tag === "Success" ? decoded.value : null,
  };
}

export type BotHttpResult = {
  readonly ok: boolean;
  readonly json: unknown;
  readonly error: string | null;
};

/**
 * One bots request on a connected machine. The URL callback runs before the
 * fetch, and that same string is what gets signed, so a relay proof matches.
 * The body stays the JSON the server already accepts: the typed create client
 * would drop shape and color, and the typed list would drop the rest of the card.
 */
const botHttpCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "web:bots:http",
  execute: (call: BotHttpCall) => {
    const signed = { url: "" };
    return executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: call.method,
      url: (urls) => {
        const handle = "handle" in call.endpoint ? call.endpoint.handle : "";
        const params = { handle };
        switch (call.endpoint.kind) {
          case "collection":
            signed.url = call.method === "POST" ? urls.create() : urls.list();
            break;
          case "connectors":
            signed.url =
              call.method === "POST"
                ? urls.writeConnector({ params })
                : urls.connectors({ params });
            break;
          case "email":
            signed.url = urls.connectEmail({ params });
            break;
          case "connector-connect":
            signed.url = urls.connectConnector({
              params: { ...params, connectorId: call.endpoint.connectorId },
            });
            break;
          case "connector-disconnect":
            signed.url = urls.disconnectConnector({
              params: { ...params, connectorId: call.endpoint.connectorId },
            });
            break;
          case "actions":
            signed.url = urls.connectorActions({
              params,
              query: { threadId: call.endpoint.threadId },
            });
            break;
          case "action-send":
            signed.url = urls.sendConnectorAction({
              params: { ...params, actionId: call.endpoint.actionId },
            });
            break;
          case "action-decline":
            signed.url = urls.declineConnectorAction({
              params: { ...params, actionId: call.endpoint.actionId },
            });
            break;
          case "action-update":
            signed.url = urls.updateConnectorAction({
              params: { ...params, actionId: call.endpoint.actionId },
            });
            break;
          case "bot":
            signed.url =
              call.method === "DELETE" ? urls.archive({ params }) : urls.updateSettings({ params });
            break;
          case "computer":
            switch (call.endpoint.action) {
              case "status":
                signed.url = urls.computerStatus({ params });
                break;
              case "attach":
                signed.url = urls.computerAttach({ params });
                break;
              case "takeover":
                signed.url = urls.computerTakeover({ params });
                break;
              case "handback":
                signed.url = urls.computerHandback({ params });
                break;
              case "cancel-takeover":
                signed.url = urls.computerCancelTakeover({ params });
                break;
              case "viewer-ticket":
                signed.url = urls.computerViewerTicket({ params });
                break;
            }
            break;
        }
        return signed.url;
      },
      timeoutMs: call.timeoutMs ?? 8_000,
      request: ({ headers }) =>
        Effect.promise(async (): Promise<BotHttpResult> => {
          try {
            const requestHeaders = new Headers();
            if (headers.authorization !== undefined) {
              requestHeaders.set("authorization", headers.authorization);
            }
            if (headers.dpop !== undefined) requestHeaders.set("dpop", headers.dpop);
            if (call.body !== undefined) requestHeaders.set("content-type", "application/json");
            // @effect-diagnostics-next-line globalFetchInEffect:off - Browser fetch inside Effect.promise for DPoP/cookie bot API calls.
            const response = await fetch(signed.url, {
              method: call.method,
              headers: requestHeaders,
              // @effect-diagnostics-next-line globalJsonInEffect:off - JSON payload serialized inside Effect.promise.
              ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
              credentials: headers.authorization === undefined ? "include" : "omit",
            });
            const json = (await response.json().catch(() => null)) as unknown;
            if (!response.ok) {
              const message =
                typeof json === "object" &&
                json !== null &&
                "error" in json &&
                typeof json.error === "string"
                  ? json.error
                  : `${response.status} ${response.statusText}`;
              return { ok: false, json, error: message };
            }
            return { ok: true, json, error: null };
          } catch (cause) {
            return {
              ok: false,
              json: null,
              error: cause instanceof Error ? cause.message : String(cause),
            };
          }
        }),
    });
  },
});

export async function connectedBotHttp(call: BotHttpCall): Promise<BotHttpResult> {
  try {
    const result = await runAtomCommand(
      appAtomRegistry,
      botHttpCommand,
      { environmentId: call.environmentId, input: call },
      { reportFailure: false, reportDefect: false },
    );
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      return {
        ok: false,
        json: null,
        error: failure instanceof Error ? failure.message : String(failure),
      };
    }
    return result.value;
  } catch (cause) {
    return {
      ok: false,
      json: null,
      error: cause instanceof Error ? cause.message : String(cause),
    };
  }
}

let cards: readonly BotCard[] = [];
const cardsByEnvironment = new Map<string, readonly BotCard[]>();
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;
let generation = 0;
let lastModelDefaults: string | undefined;
const botModelDefaultsAtom = Atom.map(primaryServerConfigAtom, (config) =>
  botModelDefaultsKey(config?.settings),
);

function emit() {
  for (const listener of listeners) listener();
}

function publish(ids: readonly string[]) {
  cards = ids.flatMap((id) => cardsByEnvironment.get(id) ?? []);
  emit();
}

/** Connected machines the user can read. This Mac is included once it is known. */
function loadTargets(): readonly EnvironmentId[] {
  const connected = appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom);
  const primaryId = readPrimaryEnvironmentId();
  const pool = connected.length > 0 ? connected : primaryId === null ? [] : [primaryId];
  const readable = pool.filter(
    (id) => id === primaryId || readEnvironmentScope(id, AuthOrchestrationReadScope),
  );
  if (readable.length > 0) return readable;
  return primaryId === null ? [] : [primaryId];
}

function remember(bot: BotCard) {
  const existing = cardsByEnvironment.get(bot.environmentId) ?? [];
  cardsByEnvironment.set(bot.environmentId, [
    ...existing.filter((item) => item.handle !== bot.handle),
    bot,
  ]);
}

async function fetchBotList(environmentId: EnvironmentId): Promise<readonly BotCard[] | null> {
  const result = await connectedBotHttp({
    environmentId,
    method: "GET",
    endpoint: { kind: "collection" },
  });
  if (!result.ok) return null;
  const bots = (result.json as { readonly bots?: unknown } | null)?.bots;
  if (!Array.isArray(bots)) return null;
  return bots.flatMap((bot) => {
    const card = readBotCard(bot, environmentId);
    return card === null ? [] : [card];
  });
}

/** Reloads bots from every connected machine the user can read. */
export function loadBotRegistry(options?: { readonly refresh?: boolean }): Promise<void> {
  void options;
  if (loading !== null) return loading.then(() => loadBotRegistry());
  const ticket = ++generation;
  loading = (async () => {
    try {
      const ids = loadTargets();
      const next = await Promise.all(
        ids.map(async (environmentId) => {
          const bots = await fetchBotList(environmentId);
          return [environmentId, bots] as const;
        }),
      );
      if (ticket !== generation) return;
      const alive = new Set<string>(ids);
      for (const id of cardsByEnvironment.keys()) {
        if (!alive.has(id)) cardsByEnvironment.delete(id);
      }
      for (const [environmentId, bots] of next) {
        if (bots !== null) cardsByEnvironment.set(environmentId, bots);
      }
      publish(ids);
    } finally {
      loading = null;
    }
  })();
  return loading;
}

export interface BotSettingsInput {
  readonly preferredModel?: BotModelRef | null;
  readonly dailyTokenCap?: number | null;
  readonly modelPath?: string | null;
  readonly main?: true;
  readonly voice?: string | null;
  readonly shape?: string | null;
  readonly color?: string | null;
  readonly characterMode?: boolean | null;
  readonly pet?: boolean | null;
}

function resolveEnvironment(handle: string, environmentId?: EnvironmentId): EnvironmentId | null {
  if (environmentId !== undefined) return environmentId;
  const matches = cards.filter((bot) => bot.handle === handle);
  if (matches.length === 1) return matches[0]?.environmentId ?? null;
  return readPrimaryEnvironmentId();
}

/** `PATCH /api/bots/<handle>` on the bot's machine. Resolves to an error message, or null when saved. */
export async function saveBotSettings(
  handle: string,
  settings: BotSettingsInput,
  environmentId?: EnvironmentId,
): Promise<string | null> {
  const target = resolveEnvironment(handle, environmentId);
  if (target === null) return m(msg`No machine is connected.`);
  try {
    const result = await connectedBotHttp({
      environmentId: target,
      method: "PATCH",
      endpoint: { kind: "bot", handle },
      body: settings,
    });
    if (!result.ok) return result.error ?? m(msg`The bot was not saved.`);
    await loadBotRegistry();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export async function archiveBot(handle: string, environmentId?: EnvironmentId): Promise<boolean> {
  const target = resolveEnvironment(handle, environmentId);
  if (target === null) return false;
  const result = await connectedBotHttp({
    environmentId: target,
    method: "DELETE",
    endpoint: { kind: "bot", handle },
  });
  if (!result.ok) return false;
  cardsByEnvironment.set(
    target,
    (cardsByEnvironment.get(target) ?? []).filter((bot) => bot.handle !== handle),
  );
  publish(loadTargets());
  await loadBotRegistry();
  return true;
}

/** `GET /api/bots/<handle>/connectors` on the bot's machine. Null when the list could not be loaded. */
export async function loadBotConnectors(
  handle: string,
  environmentId?: EnvironmentId,
): Promise<readonly BotConnector[] | null> {
  const target = resolveEnvironment(handle, environmentId);
  if (target === null) return null;
  const result = await connectedBotHttp({
    environmentId: target,
    method: "GET",
    endpoint: { kind: "connectors", handle },
  });
  if (!result.ok) return null;
  const connectors = (result.json as { readonly connectors?: BotConnector[] } | null)?.connectors;
  return presentServerConnectors(connectors ?? []);
}

/** `POST /api/bots/<handle>/connectors` on the bot's machine. The same row the settings page reads back. */
export async function writeBotConnector(
  handle: string,
  write: BotConnectorWrite,
  environmentId?: EnvironmentId,
): Promise<{ readonly connectors: readonly BotConnector[] } | { readonly error: string }> {
  const target = resolveEnvironment(handle, environmentId);
  if (target === null) return { error: m(msg`No machine is connected.`) };
  const result = await connectedBotHttp({
    environmentId: target,
    method: "POST",
    endpoint: { kind: "connectors", handle },
    body: write,
  });
  if (!result.ok) return { error: result.error ?? m(msg`The connectors were not saved.`) };
  const connectors = (result.json as { readonly connectors?: BotConnector[] } | null)?.connectors;
  if (connectors === undefined) return { error: m(msg`The connectors were not saved.`) };
  return { connectors: presentServerConnectors(connectors) };
}

function emailConnectFallback(): EmailConnectResponse {
  return {
    ok: false,
    connected: false,
    error: m(
      msg`This connection needs a Google OAuth Desktop app. The mailbox stays disconnected.`,
    ),
  };
}

/** `POST /api/bots/<handle>/connectors/email` on the bot's machine. Never marks the mailbox connected. */
export async function startBotEmailConnect(
  handle: string,
  provider: EmailProviderId,
  environmentId?: EnvironmentId,
  loopback: "desktop" | "server" = "desktop",
): Promise<EmailConnectResponse> {
  const target = resolveEnvironment(handle, environmentId);
  if (target === null) return emailConnectFallback();
  try {
    const result = await connectedBotHttp({
      environmentId: target,
      method: "POST",
      endpoint: { kind: "email", handle },
      body: { provider, loopback },
    });
    const body = result.json as Partial<EmailConnectResponse> | null;
    if (
      body?.ok === true &&
      body.connected === false &&
      typeof body.authorizationUrl === "string"
    ) {
      return {
        ok: true,
        connected: false,
        authorizationUrl: body.authorizationUrl,
        ...(body.loopbackMode !== undefined ? { loopbackMode: body.loopbackMode } : {}),
      };
    }
    if (body?.ok === false && body.connected === false && typeof body.error === "string") {
      return { ok: false, connected: false, error: body.error };
    }
    return emailConnectFallback();
  } catch {
    return emailConnectFallback();
  }
}

/**
 * Sends Google's redirect URL, which the desktop received on 127.0.0.1, to the bot's machine.
 * That machine exchanges the code and stores the refresh token; only `connected` (plus email/scopes) comes back.
 */
export async function finishBotEmailConnect(
  handle: string,
  provider: EmailProviderId,
  callbackUrl: string,
  environmentId?: EnvironmentId,
): Promise<EmailCallbackResponse> {
  const failed: EmailCallbackResponse = {
    ok: false,
    connected: false,
    error: m(
      msg`The bot's machine did not finish the Gmail sign-in. The mailbox stays disconnected.`,
    ),
  };
  const target = resolveEnvironment(handle, environmentId);
  if (target === null) return failed;
  try {
    const result = await connectedBotHttp({
      environmentId: target,
      method: "POST",
      endpoint: { kind: "email", handle },
      body: { provider, callbackUrl },
    });
    const body = result.json as Partial<{
      ok: boolean;
      connected: boolean;
      email: string | null;
      scopes: string[];
      error: string;
    }> | null;
    if (body?.ok === true && body.connected === true) {
      return {
        ok: true,
        connected: true,
        ...(body.email !== undefined ? { email: body.email } : {}),
        ...(Array.isArray(body.scopes) ? { scopes: body.scopes } : {}),
      };
    }
    if (body?.ok === false && typeof body.error === "string") {
      return { ok: false, connected: false, error: body.error };
    }
    return failed;
  } catch {
    return failed;
  }
}

/** Validates credentials against the connector's real API and stores secrets in ServerSecretStore. */
export async function connectBotConnector(
  handle: string,
  connectorId: string,
  payload: Record<string, unknown>,
  environmentId?: EnvironmentId,
): Promise<
  | {
      readonly ok: true;
      readonly account: string | null;
      readonly connectors: readonly BotConnector[];
    }
  | { readonly ok: false; readonly error: string }
> {
  const target = resolveEnvironment(handle, environmentId);
  if (target === null) return { ok: false, error: m(msg`No machine is connected.`) };
  const result = await connectedBotHttp({
    environmentId: target,
    method: "POST",
    endpoint: { kind: "connector-connect", handle, connectorId },
    body: payload,
    timeoutMs: 20_000,
  });
  const body = result.json as Partial<{
    ok: boolean;
    account: string | null;
    connectors: BotConnector[];
    error: string;
  }> | null;
  if (!result.ok || body?.ok !== true || !Array.isArray(body.connectors)) {
    return {
      ok: false,
      error: body?.error ?? result.error ?? m(msg`Could not verify and connect.`),
    };
  }
  return {
    ok: true,
    account: typeof body.account === "string" ? body.account : null,
    connectors: presentServerConnectors(body.connectors),
  };
}

/** Removes credentials for a built-in connector or deletes a custom connector. */
export async function disconnectBotConnector(
  handle: string,
  connectorId: string,
  environmentId?: EnvironmentId,
): Promise<
  | { readonly ok: true; readonly connectors: readonly BotConnector[] }
  | { readonly ok: false; readonly error: string }
> {
  const target = resolveEnvironment(handle, environmentId);
  if (target === null) return { ok: false, error: m(msg`No machine is connected.`) };
  const result = await connectedBotHttp({
    environmentId: target,
    method: "POST",
    endpoint: { kind: "connector-disconnect", handle, connectorId },
  });
  const body = result.json as Partial<{
    ok: boolean;
    connectors: BotConnector[];
    error: string;
  }> | null;
  if (!result.ok || body?.ok !== true || !Array.isArray(body.connectors)) {
    return {
      ok: false,
      error: body?.error ?? result.error ?? m(msg`Could not disconnect connector.`),
    };
  }
  return {
    ok: true,
    connectors: presentServerConnectors(body.connectors),
  };
}

/** `POST /api/bots` on the chosen machine. Resolves to the new bot, or an error message. */
export async function createBot(
  input: NewBotInput,
  environmentId: EnvironmentId,
  transport: (call: BotHttpCall) => Promise<BotHttpResult> = connectedBotHttp,
): Promise<{ readonly bot: BotCard } | { readonly error: string }> {
  try {
    const result = await transport(botCreateCall(environmentId, input));
    if (!result.ok) return { error: result.error ?? m(msg`The bot was not created.`) };
    const bot = readBotCard((result.json as { readonly bot?: unknown } | null)?.bot, environmentId);
    if (bot === null) return { error: m(msg`The bot was not created.`) };
    if (transport === connectedBotHttp) {
      remember(bot);
      const ids = loadTargets();
      publish(ids.includes(environmentId) ? ids : [...ids, environmentId]);
      await loadBotRegistry();
    }
    return { bot };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** The current bot list, for code outside React. */
export function currentBotRegistry(): readonly BotCard[] {
  return cards;
}

/** Hears every reload of the bot list. */
export function subscribeBotRegistry(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Connected machines, and the ones this user may create a bot on. */
export function useBotMachines(): {
  readonly connected: readonly BotMachineChoice[];
  readonly writable: readonly BotMachineChoice[];
} {
  const { environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const connectedSet = new Set<EnvironmentId>(connectedIds);
  const listed = environments.filter((environment) => connectedSet.has(environment.environmentId));
  const writableIds = useEnvironmentsWithScope(listed, AuthSettingsWriteScope);
  const connected = listed.map((environment) => ({
    environmentId: environment.environmentId,
    label: environment.label,
  }));
  return {
    connected,
    writable: connected.filter((environment) => writableIds.has(environment.environmentId)),
  };
}

export function useBotRegistry(): readonly BotCard[] {
  const primaryId = usePrimaryEnvironmentId();
  const connectedIds = useConnectedEnvironmentIds();
  const readable = useEnvironmentsWithScope(
    connectedIds.map((environmentId) => ({ environmentId })),
    AuthOrchestrationReadScope,
  );
  const modelDefaults = useAtomValue(botModelDefaultsAtom);
  const loadKey = connectedIds.filter((id) => id === primaryId || readable.has(id)).join("\n");
  const snapshot = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => cards,
    () => cards,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads bots from every connected machine
  useEffect(() => {
    // loadKey changes when a machine connects or its read scope arrives.
    if (loadKey.length >= 0) void loadBotRegistry();
  }, [loadKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- live server settings invalidate the shared HTTP bot registry
  useEffect(() => {
    if (modelDefaults === "" || lastModelDefaults === modelDefaults) return;
    const refresh = lastModelDefaults !== undefined || cards.length > 0;
    lastModelDefaults = modelDefaults;
    void loadBotRegistry({ refresh });
  }, [modelDefaults]);
  return snapshot;
}

export function botForThread(
  bots: readonly BotCard[],
  thread: Pick<
    OrchestrationV2ThreadShell,
    "id" | "managedByBotId" | "lineage" | "delegatedFrom"
  > & {
    readonly environmentId?: EnvironmentId;
  },
): BotCard | null {
  if (isBotHelperThread(thread)) return null;
  const scoped =
    thread.environmentId === undefined
      ? bots
      : bots.filter((bot) => bot.environmentId === thread.environmentId);
  return (
    scoped.find((bot) =>
      thread.managedByBotId === undefined
        ? bot.threadId === thread.id
        : bot.id === thread.managedByBotId,
    ) ?? null
  );
}
