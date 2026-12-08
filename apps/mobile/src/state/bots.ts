import { useAtomValue } from "@effect/atom-react";
import type {
  BotConnectorWrite,
  BuiltinConnectorId,
  EmailProviderId,
} from "@t3tools/bots/connectors";
import {
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ModelSelection,
} from "@t3tools/contracts";
import { botModelDefaultsKey } from "@t3tools/client-runtime/state/models";
import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import {
  createEnvironmentCommand,
  createEnvironmentQueryAtomFamily,
  selectEnvironmentQueryData,
} from "@t3tools/client-runtime/state/runtime";
import { Atom } from "effect/reactivity";
import { useMemo } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentsWithScope } from "./session";
import { serverEnvironment } from "./server";

const botsList = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "mobile:bots:list",
  refreshTrigger: ({ environmentId }) =>
    Atom.map(serverEnvironment.settingsValueAtom(environmentId), botModelDefaultsKey),
  execute: (_input: null) =>
    executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "GET",
      url: (urls) => urls.list(),
      timeoutMs: 8_000,
      request: ({ client, headers }) => client.list({ headers }),
    }),
});

/** `POST /api/bots` on one paired machine. The phone stays a client of that server. */
export const createBot = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:bots:create",
  concurrency: {
    mode: "singleFlight",
    key: ({ environmentId, input }) => JSON.stringify([environmentId, input.name]),
  },
  execute: (params: {
    readonly name: string;
    readonly connectors?: readonly BuiltinConnectorId[];
  }) =>
    executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "POST",
      url: (urls) => urls.create(),
      timeoutMs: 8_000,
      request: ({ client, headers }) =>
        client.create({
          headers,
          payload:
            params.connectors !== undefined && params.connectors.length > 0
              ? { name: params.name, connectors: params.connectors }
              : { name: params.name },
        }),
    }),
});

export const createBotThread = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:bots:create-thread",
  concurrency: {
    mode: "singleFlight",
    key: ({ environmentId, input }) => JSON.stringify([environmentId, input.handle]),
  },
  execute: (params: { readonly handle: string }) =>
    executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "POST",
      url: (urls) => urls.createThread({ params }),
      timeoutMs: 8_000,
      request: ({ client, headers }) => client.createThread({ headers, params }),
    }),
});

type BotSettingsTarget = { readonly handle: string };
const botSettingsConcurrency = {
  mode: "singleFlight",
  key: ({ environmentId, input }: { environmentId: EnvironmentId; input: BotSettingsTarget }) =>
    JSON.stringify([environmentId, input.handle]),
} as const;

/** `PATCH /api/bots/:handle` with the shape and color the profile's Edit control picks. */
export const updateBotLook = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:bots:update-look",
  concurrency: botSettingsConcurrency,
  execute: ({
    handle,
    shape,
    color,
  }: BotSettingsTarget & { readonly shape?: string; readonly color?: string }) => {
    const params = { handle };
    return executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "PATCH",
      url: (urls) => urls.updateSettings({ params }),
      timeoutMs: 8_000,
      request: ({ client, headers }) =>
        client.updateSettings({
          headers,
          params,
          payload: {
            ...(shape === undefined ? {} : { shape }),
            ...(color === undefined ? {} : { color }),
          },
        }),
    });
  },
});

export const updateBotModel = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:bots:update-model",
  concurrency: botSettingsConcurrency,
  execute: ({
    handle,
    preferredModel,
  }: BotSettingsTarget & {
    readonly preferredModel: Pick<ModelSelection, "instanceId" | "model"> | null;
  }) => {
    const params = { handle };
    return executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "PATCH",
      url: (urls) => urls.updateSettings({ params }),
      timeoutMs: 8_000,
      request: ({ client, headers }) =>
        client.updateSettings({ headers, params, payload: { preferredModel } }),
    });
  },
});

const botConnectorsQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "mobile:bots:connectors",
  execute: ({ handle }: { readonly handle: string }) =>
    executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "GET",
      url: (urls) => urls.connectors({ params: { handle } }),
      timeoutMs: 8_000,
      request: ({ client, headers }) => client.connectors({ headers, params: { handle } }),
    }),
});

export function botConnectorsAtom(environmentId: EnvironmentId, handle: string) {
  return botConnectorsQuery({ environmentId, input: { handle } });
}

/** `POST /api/bots/:handle/connectors/email`. A missing client comes back as an error, not a connection. */
export const startBotEmailConnect = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:bots:email-connect",
  concurrency: botSettingsConcurrency,
  execute: ({ handle, provider }: BotSettingsTarget & { readonly provider: EmailProviderId }) => {
    const params = { handle };
    return executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "POST",
      url: (urls) => urls.connectEmail({ params }),
      timeoutMs: 8_000,
      request: ({ client, headers }) =>
        client.connectEmail({ headers, params, payload: { provider } }),
    });
  },
});

/** `POST /api/bots/:handle/connectors`. Same rows the settings list reads. */
export const writeBotConnector = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:bots:write-connector",
  concurrency: botSettingsConcurrency,
  execute: ({ handle, write }: BotSettingsTarget & { readonly write: BotConnectorWrite }) => {
    const params = { handle };
    return executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "POST",
      url: (urls) => urls.writeConnector({ params }),
      timeoutMs: 8_000,
      request: ({ client, headers }) => client.writeConnector({ headers, params, payload: write }),
    });
  },
});

export const archiveBot = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:bots:archive",
  concurrency: botSettingsConcurrency,
  execute: (params: BotSettingsTarget) =>
    executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "DELETE",
      url: (urls) => urls.archive({ params }),
      timeoutMs: 8_000,
      request: ({ client, headers }) => client.archive({ headers, params }),
    }),
});

export function botListAtom(environmentId: EnvironmentId) {
  return botsList({ environmentId, input: null });
}

export function useBotRoster(
  environments: ReadonlyArray<{ readonly environmentId: EnvironmentId }>,
) {
  const allowed = useEnvironmentsWithScope(environments, AuthOrchestrationReadScope);
  const rosterAtom = useMemo(
    () =>
      Atom.make((get) =>
        environments.flatMap((environment) => {
          const { environmentId } = environment;
          if (!allowed.has(environmentId)) return [];
          return (selectEnvironmentQueryData(get(botListAtom(environmentId)))?.bots ?? []).map(
            (bot) => ({ ...bot, environmentId }),
          );
        }),
      ),
    [allowed, environments],
  );
  return useAtomValue(rosterAtom);
}
