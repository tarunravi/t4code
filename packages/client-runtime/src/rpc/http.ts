import { MarkedText, markedTextEnglish, translatableMessage } from "../errors/translatable.ts";
import { msg } from "gt-i18n";
import { ConnectorActionView } from "@t3tools/bots/connectorActions";
import {
  BotConnector,
  BotConnectorWrite,
  BUILTIN_CONNECTOR_IDS,
  EMAIL_PROVIDER_IDS,
  EmailConnectFailure,
  EmailConnectSuccess,
} from "@t3tools/bots/connectors";
import {
  BotComputerAttachInput,
  BotComputerCancelTakeoverInput,
  BotComputerHandbackInput,
  BotComputerPowerInput,
  BotComputerResetInput,
  BotComputerSnapshot,
  BotComputerSpaceSummary,
  BotComputerSummary,
  BotComputerTakeoverInput,
  BotComputerViewerTicket,
  BotComputerViewerTicketInput,
} from "@t3tools/bots/computer";
import {
  BotDelivery,
  BotId,
  EnvironmentHttpApi,
  EnvironmentHttpCommonError,
  type EnvironmentAuthInvalidError,
  type EnvironmentConnectApprovalPendingError,
  type EnvironmentInternalError,
  type EnvironmentOperationForbiddenError,
  type EnvironmentRequestInvalidError,
  type EnvironmentResourceNotFoundError,
  type EnvironmentScopeRequiredError,
  ProviderInstanceId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as HttpObservability from "@t3tools/shared/httpObservability";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientError } from "effect/http";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";

const isEnvironmentHttpCommonError = Schema.is(EnvironmentHttpCommonError);

export class RemoteEnvironmentAuthFetchError extends Schema.TaggedError<RemoteEnvironmentAuthFetchError>()(
  "RemoteEnvironmentAuthFetchError",
  {
    message: Schema.String,
    i18nMessage: Schema.optionalKey(MarkedText),
    cause: Schema.Defect(),
  },
) {}

class RemoteEnvironmentAuthInvalidJsonError extends Schema.TaggedError<RemoteEnvironmentAuthInvalidJsonError>()(
  "RemoteEnvironmentAuthInvalidJsonError",
  {
    message: Schema.String,
    i18nMessage: Schema.optionalKey(MarkedText),
    cause: Schema.Defect(),
  },
) {}

export class RemoteEnvironmentAuthUndeclaredStatusError extends Schema.TaggedError<RemoteEnvironmentAuthUndeclaredStatusError>()(
  "RemoteEnvironmentAuthUndeclaredStatusError",
  {
    status: Schema.Number,
    requestUrl: Schema.String,
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [
      msg`Remote environment endpoint ${{ url: this.requestUrl }} returned undeclared status ${{ status: String(this.status) }}.`,
    ];
  }
}

export class RemoteEnvironmentAuthTimeoutError extends Schema.TaggedError<RemoteEnvironmentAuthTimeoutError>()(
  "RemoteEnvironmentAuthTimeoutError",
  {
    requestUrl: Schema.String,
    timeoutMs: Schema.Number,
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [
      msg`Remote environment endpoint ${{ url: this.requestUrl }} timed out after ${{ timeoutMs: String(this.timeoutMs) }}ms.`,
    ];
  }
}

const isRemoteEnvironmentAuthTimeoutError = Schema.is(RemoteEnvironmentAuthTimeoutError);

export type RemoteEnvironmentRequestError =
  | EnvironmentRequestInvalidError
  | EnvironmentAuthInvalidError
  | EnvironmentScopeRequiredError
  | EnvironmentOperationForbiddenError
  | EnvironmentResourceNotFoundError
  | EnvironmentInternalError
  | EnvironmentConnectApprovalPendingError
  | RemoteEnvironmentAuthFetchError
  | RemoteEnvironmentAuthInvalidJsonError
  | RemoteEnvironmentAuthUndeclaredStatusError
  | RemoteEnvironmentAuthTimeoutError;

export const layerRemoteHttpClient = (
  fetchFn: typeof globalThis.fetch,
): Layer.Layer<HttpClient.HttpClient> =>
  Layer.merge(
    FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetchFn))),
    HttpObservability.layer,
  );

const remoteApiBaseUrl = (httpBaseUrl: string): string => {
  const url = new URL(httpBaseUrl);
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.toString();
};

export const makeEnvironmentHttpApiClient = (httpBaseUrl: string) =>
  HttpApiClient.make(EnvironmentHttpApi, {
    baseUrl: remoteApiBaseUrl(httpBaseUrl),
  });

const BotModelRef = Schema.Struct({ instanceId: ProviderInstanceId, model: TrimmedNonEmptyString });
const BotHandleParams = Schema.Struct({ handle: TrimmedNonEmptyString });

export const EnvironmentBotSummary = Schema.Struct({
  id: BotId,
  handle: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  main: Schema.Boolean,
  threadId: Schema.NullOr(ThreadId),
  shape: Schema.optional(Schema.NullOr(Schema.String)),
  color: Schema.optional(Schema.NullOr(Schema.String)),
  preferredModel: Schema.optionalKey(Schema.NullOr(BotModelRef)),
  effectiveModel: Schema.optionalKey(BotModelRef),
  defaultModel: Schema.optionalKey(BotModelRef),
  /** Compact computer status from the bot list. Absent on older servers. */
  computer: Schema.optionalKey(Schema.NullOr(BotComputerSummary)),
});
export type EnvironmentBotSummary = typeof EnvironmentBotSummary.Type;

const botAuthHeaders = Schema.Struct({
  authorization: Schema.optionalKey(Schema.String),
  dpop: Schema.optionalKey(Schema.String),
});

// The fork's bot router owns these endpoints separately from the upstream environment API.
const EnvironmentBotsHttpApi = HttpApiGroup.make("bots")
  .add(
    HttpApiEndpoint.get("list", "/api/bots", {
      headers: botAuthHeaders,
      success: Schema.Struct({ bots: Schema.Array(EnvironmentBotSummary) }),
    }),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/bots", {
      headers: botAuthHeaders,
      payload: Schema.Struct({
        name: TrimmedNonEmptyString,
        connectors: Schema.optional(Schema.Array(Schema.Literals(BUILTIN_CONNECTOR_IDS))),
        shape: Schema.optional(Schema.String),
        color: Schema.optional(Schema.String),
        workDirectory: Schema.optional(Schema.String),
      }),
      success: Schema.Struct({ bot: EnvironmentBotSummary }).pipe(HttpApiSchema.status(201)),
    }),
  )
  .add(
    HttpApiEndpoint.post("createThread", "/api/bots/:handle/threads", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      success: Schema.Struct({ threadId: ThreadId }).pipe(HttpApiSchema.status(201)),
    }),
  )
  .add(
    HttpApiEndpoint.patch("updateSettings", "/api/bots/:handle", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      payload: Schema.Struct({
        preferredModel: Schema.optional(Schema.NullOr(BotModelRef)),
        shape: Schema.optional(Schema.String),
        color: Schema.optional(Schema.String),
      }),
      success: Schema.Struct({ bot: EnvironmentBotSummary }),
    }),
  )
  .add(
    HttpApiEndpoint.delete("archive", "/api/bots/:handle", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      success: HttpApiSchema.NoContent,
    }),
    HttpApiEndpoint.get("connectors", "/api/bots/:handle/connectors", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      success: Schema.Struct({ connectors: Schema.Array(BotConnector) }),
    }),
    HttpApiEndpoint.post("writeConnector", "/api/bots/:handle/connectors", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      payload: BotConnectorWrite,
      success: Schema.Struct({ connectors: Schema.Array(BotConnector) }),
    }),
    HttpApiEndpoint.post("connectEmail", "/api/bots/:handle/connectors/email", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      payload: Schema.Struct({ provider: Schema.Literals(EMAIL_PROVIDER_IDS) }),
      success: EmailConnectSuccess,
      error: EmailConnectFailure.pipe(HttpApiSchema.status(400)),
    }),
    HttpApiEndpoint.post("connectConnector", "/api/bots/:handle/connectors/:connectorId/connect", {
      headers: botAuthHeaders,
      params: Schema.Struct({
        handle: TrimmedNonEmptyString,
        connectorId: TrimmedNonEmptyString,
      }),
      payload: Schema.Unknown,
      success: Schema.Struct({
        ok: Schema.Literal(true),
        connected: Schema.Literal(true),
        account: Schema.optional(Schema.NullOr(Schema.String)),
        connectors: Schema.Array(BotConnector),
      }),
    }),
    HttpApiEndpoint.post(
      "disconnectConnector",
      "/api/bots/:handle/connectors/:connectorId/disconnect",
      {
        headers: botAuthHeaders,
        params: Schema.Struct({
          handle: TrimmedNonEmptyString,
          connectorId: TrimmedNonEmptyString,
        }),
        success: Schema.Struct({
          ok: Schema.Literal(true),
          connectors: Schema.Array(BotConnector),
        }),
      },
    ),
    HttpApiEndpoint.get("exchanges", "/api/bots/:handle/exchanges", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      query: Schema.Struct({ threadId: Schema.String, messageId: Schema.String }),
      success: Schema.Struct({ exchanges: Schema.Array(BotDelivery) }),
    }),
    HttpApiEndpoint.get("connectorActions", "/api/bots/:handle/actions", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      query: Schema.Struct({ threadId: Schema.String }),
      success: Schema.Struct({ actions: Schema.Array(ConnectorActionView) }),
    }),
    HttpApiEndpoint.post("sendConnectorAction", "/api/bots/:handle/actions/:actionId/send", {
      headers: botAuthHeaders,
      params: Schema.Struct({
        handle: TrimmedNonEmptyString,
        actionId: TrimmedNonEmptyString,
      }),
      success: Schema.Struct({ action: ConnectorActionView }),
    }),
    HttpApiEndpoint.post("declineConnectorAction", "/api/bots/:handle/actions/:actionId/decline", {
      headers: botAuthHeaders,
      params: Schema.Struct({
        handle: TrimmedNonEmptyString,
        actionId: TrimmedNonEmptyString,
      }),
      success: HttpApiSchema.NoContent,
    }),
    HttpApiEndpoint.post("updateConnectorAction", "/api/bots/:handle/actions/:actionId/update", {
      headers: botAuthHeaders,
      params: Schema.Struct({
        handle: TrimmedNonEmptyString,
        actionId: TrimmedNonEmptyString,
      }),
      payload: Schema.Struct({
        to: Schema.Array(Schema.String),
        cc: Schema.Array(Schema.String),
        subject: Schema.String,
        body: Schema.String,
      }),
      success: Schema.Struct({ action: ConnectorActionView }),
    }),
  )
  // Bot computers: the viewer session's `url#hash` is an opaque proxy mount;
  // the cua ticket never leaves the server.
  .add(
    HttpApiEndpoint.get("computerSpaces", "/api/bots/spaces", {
      headers: botAuthHeaders,
      success: Schema.Struct({ spaces: Schema.Array(BotComputerSpaceSummary) }),
    }),
  )
  .add(
    HttpApiEndpoint.get("computerStatus", "/api/bots/:handle/computer", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      success: Schema.Struct({ snapshot: BotComputerSnapshot }),
    }),
  )
  .add(
    HttpApiEndpoint.post("computerAttach", "/api/bots/:handle/computer/attach", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      payload: BotComputerAttachInput,
      success: Schema.Struct({ snapshot: BotComputerSnapshot }),
    }),
  )
  .add(
    HttpApiEndpoint.delete("computerDetach", "/api/bots/:handle/computer", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      success: HttpApiSchema.NoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("computerPower", "/api/bots/:handle/computer/power", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      payload: BotComputerPowerInput,
      success: Schema.Struct({ snapshot: BotComputerSnapshot }),
    }),
  )
  .add(
    HttpApiEndpoint.post("computerReset", "/api/bots/:handle/computer/reset", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      payload: BotComputerResetInput,
      success: Schema.Struct({ snapshot: BotComputerSnapshot }),
    }),
  )
  .add(
    HttpApiEndpoint.post("computerTakeover", "/api/bots/:handle/computer/takeover", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      payload: BotComputerTakeoverInput,
      success: Schema.Struct({
        snapshot: BotComputerSnapshot,
        viewer: BotComputerViewerTicket,
      }),
    }),
  )
  .add(
    HttpApiEndpoint.post("computerHandback", "/api/bots/:handle/computer/handback", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      payload: BotComputerHandbackInput,
      success: Schema.Struct({ snapshot: BotComputerSnapshot }),
    }),
  )
  .add(
    HttpApiEndpoint.post("computerCancelTakeover", "/api/bots/:handle/computer/cancel-takeover", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      payload: BotComputerCancelTakeoverInput,
      success: Schema.Struct({ snapshot: BotComputerSnapshot }),
    }),
  )
  .add(
    HttpApiEndpoint.post("computerViewerTicket", "/api/bots/:handle/computer/viewer-ticket", {
      headers: botAuthHeaders,
      params: BotHandleParams,
      payload: BotComputerViewerTicketInput,
      success: Schema.Struct({ viewer: BotComputerViewerTicket }),
    }),
  );

const EnvironmentGroupClientApi = EnvironmentHttpApi.add(EnvironmentBotsHttpApi);

type EnvironmentHttpApiGroup = keyof typeof EnvironmentGroupClientApi.groups;

const buildGroupClient = <Group extends EnvironmentHttpApiGroup>(
  httpClient: HttpClient.HttpClient,
  group: Group,
  baseUrl: string,
) => HttpApiClient.group(EnvironmentGroupClientApi, { httpClient, group, baseUrl });

// Building either compiles a codec per endpoint, which on a phone costs more than the request.
// Both are reused per origin: the API registers no client middleware, so the context a group
// client captures when built is never read.
const groupClients = new WeakMap<HttpClient.HttpClient, Map<string, unknown>>();
const urlBuilders = new Map<string, HttpApiClient.UrlBuilder<typeof EnvironmentGroupClientApi>>();

export const makeEnvironmentHttpApiGroupClient = <Group extends EnvironmentHttpApiGroup>(
  httpBaseUrl: string,
  group: Group,
) =>
  Effect.flatMap(HttpClient.HttpClient, (httpClient) => {
    const baseUrl = remoteApiBaseUrl(httpBaseUrl);
    const key = `${group} ${baseUrl}`;
    let clients = groupClients.get(httpClient);
    if (clients === undefined) {
      clients = new Map();
      groupClients.set(httpClient, clients);
    }
    const cached = clients.get(key) as
      | Effect.Success<ReturnType<typeof buildGroupClient<Group>>>
      | undefined;
    if (cached !== undefined) return Effect.succeed(cached);
    return buildGroupClient(httpClient, group, baseUrl).pipe(
      Effect.map((client) => {
        clients.set(key, client);
        return client;
      }),
    );
  });

export const makeEnvironmentHttpApiUrlBuilder = (httpBaseUrl: string) => {
  const baseUrl = remoteApiBaseUrl(httpBaseUrl);
  let builder = urlBuilders.get(baseUrl);
  if (builder === undefined) {
    builder = HttpApiClient.urlBuilder(EnvironmentGroupClientApi, { baseUrl });
    urlBuilders.set(baseUrl, builder);
  }
  return builder;
};

const failRemoteRequest = (
  requestUrl: string,
  cause: unknown,
): Effect.Effect<never, RemoteEnvironmentRequestError> => {
  if (isRemoteEnvironmentAuthTimeoutError(cause)) {
    return Effect.fail(cause);
  }
  if (isEnvironmentHttpCommonError(cause)) {
    return Effect.fail(cause);
  }
  if (Schema.isSchemaError(cause)) {
    return Effect.fail(
      new RemoteEnvironmentAuthInvalidJsonError({
        ...translatableMessage(
          msg`Remote environment endpoint returned an invalid response from ${{ url: requestUrl }}.`,
        ),
        cause,
      }),
    );
  }
  if (HttpClientError.isHttpClientError(cause) && cause.response !== undefined) {
    const response = cause.response;
    if (response.status < 200 || response.status >= 300) {
      return Effect.fail(
        new RemoteEnvironmentAuthUndeclaredStatusError({ requestUrl, status: response.status }),
      );
    }
    return Effect.fail(
      new RemoteEnvironmentAuthInvalidJsonError({
        ...translatableMessage(
          msg`Remote environment endpoint returned an invalid response from ${{ url: requestUrl }}.`,
        ),
        cause,
      }),
    );
  }
  return Effect.fail(
    new RemoteEnvironmentAuthFetchError({
      ...translatableMessage(
        msg`Failed to fetch remote environment endpoint ${{ url: requestUrl }} (${{ cause: String(cause) }}).`,
      ),
      cause,
    }),
  );
};

export const executeEnvironmentHttpRequest = <A, E, R>(
  requestUrl: string,
  timeoutMs: number,
  request: Effect.Effect<A, E, R>,
): Effect.Effect<A, RemoteEnvironmentRequestError, R> =>
  request.pipe(
    Effect.timeoutOption(Duration.millis(timeoutMs)),
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.fail(new RemoteEnvironmentAuthTimeoutError({ requestUrl, timeoutMs })),
        onSome: Effect.succeed,
      }),
    ),
    Effect.catch((cause) => failRemoteRequest(requestUrl, cause)),
  );
