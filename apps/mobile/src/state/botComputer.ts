import { mintMediaTicket } from "@t3tools/client-runtime/state/deviceHubAccess";
import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import { createEnvironmentCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";
import { environmentSession, usePreparedConnection } from "./session";

type HandleTarget = { readonly handle: string };
type ComputerViewerMode = "watch" | "control";

/** Takeover and viewer-ticket wait on the server's 60 s `cua sb view`. */
const VIEWER_REQUEST_TIMEOUT_MS = 90_000;

const handleConcurrency = {
  mode: "singleFlight",
  key: ({ environmentId, input }: { environmentId: EnvironmentId; input: HandleTarget }) =>
    JSON.stringify([environmentId, input.handle]),
} as const;

export const mintBotComputerViewer = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:bots:computer-viewer",
  concurrency: handleConcurrency,
  execute: ({ handle, mode }: HandleTarget & { readonly mode: ComputerViewerMode }) => {
    const params = { handle };
    return executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "POST",
      url: (urls) => urls.computerViewerTicket({ params }),
      timeoutMs: VIEWER_REQUEST_TIMEOUT_MS,
      request: ({ client, headers }) =>
        client.computerViewerTicket({ headers, params, payload: { mode } }),
    });
  },
});

export const takeBotComputerControl = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:bots:computer-takeover",
  concurrency: handleConcurrency,
  execute: ({ handle, threadId }: HandleTarget & { readonly threadId?: string }) => {
    const params = { handle };
    return executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "POST",
      url: (urls) => urls.computerTakeover({ params }),
      timeoutMs: VIEWER_REQUEST_TIMEOUT_MS,
      request: ({ client, headers }) =>
        client.computerTakeover({
          headers,
          params,
          payload: threadId === undefined ? {} : { threadId },
        }),
    });
  },
});

export const stopBotComputerControl = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:bots:computer-handback",
  concurrency: handleConcurrency,
  execute: ({ handle }: HandleTarget) => {
    const params = { handle };
    return executeConnectedEnvironmentHttpRequest({
      group: "bots",
      method: "POST",
      url: (urls) => urls.computerHandback({ params }),
      timeoutMs: 8_000,
      request: ({ client, headers }) => client.computerHandback({ headers, params, payload: {} }),
    });
  },
});

const botComputerMediaTicketAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((viewer: string) =>
    connectionAtomRuntime
      .atom((get) => {
        const prepared = Option.getOrNull(
          get(environmentSession.preparedConnectionValueAtom(environmentId)),
        );
        if (prepared?.httpAuthorization == null) return Effect.succeed(null);
        return Effect.map(mintMediaTicket(prepared), (ticket) => Redacted.value(ticket.ticket));
      })
      .pipe(Atom.withLabel(`mobile-bot-computer-media:${environmentId}:${viewer}`)),
  ),
);

/** The environment origin plus the media credential a WebView can actually send. */
export function useBotComputerMediaAccess(environmentId: EnvironmentId, viewer: string) {
  const prepared = usePreparedConnection(environmentId);
  const authorization = prepared._tag === "Some" ? prepared.value.httpAuthorization : null;
  const query = useEnvironmentQuery(
    authorization === null ? null : botComputerMediaTicketAtom(environmentId)(viewer),
  );
  return {
    httpBaseUrl: prepared._tag === "Some" ? prepared.value.httpBaseUrl : null,
    bearerToken: authorization?._tag === "Bearer" ? authorization.token : null,
    documentTicket: authorization?._tag === "Dpop" ? query.data : null,
    socketTicket: authorization?._tag === "Bearer" ? query.data : null,
    pending:
      prepared._tag === "None" ||
      (authorization !== null && query.data === null && query.error === null),
    error: authorization === null ? null : query.error,
    refresh: query.refresh,
  };
}
