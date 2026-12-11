import { gmailMime, gmailSendRequestBody, type EmailDraft } from "@t3tools/bots/connectorActions";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import { HttpClient, HttpClientRequest } from "effect/http";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const PROFILE_URL = "https://gmail.googleapis.com/gmail/v1/users/me/profile";

export interface GmailDelivery {
  readonly from: string | null;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;

const googleError = (status: number, json: unknown): string => {
  const error = asRecord(json)?.error;
  const code =
    typeof error === "string"
      ? error
      : typeof asRecord(error)?.status === "string"
        ? (asRecord(error)?.status as string)
        : "";
  if (status === 403 || code === "PERMISSION_DENIED" || code === "insufficient_permissions") {
    return "Gmail was connected for reading. Connect Gmail again, then click Send email.";
  }
  if (status === 401 || code === "invalid_grant") {
    return "Gmail needs to be connected again. Then click Send email.";
  }
  return "Gmail did not send it. The draft is still here.";
};

const executeJson = Effect.fn("gmailSend.executeJson")(function* (
  request: HttpClientRequest.HttpClientRequest,
) {
  const http = yield* HttpClient.HttpClient;
  const response = yield* http.execute(request);
  const json = yield* response.json.pipe(Effect.orElseSucceed(() => null));
  return { status: response.status, json };
});

/** Sends one claimed draft. The refresh token stays in this call and is not returned. */
export const deliverGmailDraft = Effect.fn("deliverGmailDraft")(function* (input: {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly refreshToken: string;
  readonly draft: EmailDraft;
}) {
  const token = yield* executeJson(
    HttpClientRequest.post(TOKEN_URL).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyUrlParams({
        client_id: input.clientId,
        client_secret: input.clientSecret,
        refresh_token: input.refreshToken,
        grant_type: "refresh_token",
      }),
    ),
  ).pipe(Effect.orElseSucceed(() => null));
  const accessToken = asRecord(token?.json)?.access_token;
  if (token === null || token.status !== 200 || typeof accessToken !== "string") {
    return yield* Effect.fail(googleError(token?.status ?? 0, token?.json));
  }
  const bearer = { authorization: `Bearer ${accessToken}` };
  const profile = yield* executeJson(
    HttpClientRequest.get(PROFILE_URL).pipe(HttpClientRequest.setHeaders(bearer)),
  ).pipe(Effect.orElseSucceed(() => null));
  const fromAddress = asRecord(profile?.json)?.emailAddress;
  const from = typeof fromAddress === "string" ? fromAddress : null;
  const raw = Base64Url.encode(new TextEncoder().encode(gmailMime(input.draft)));
  const sent = yield* executeJson(
    HttpClientRequest.post(SEND_URL).pipe(
      HttpClientRequest.setHeaders(bearer),
      HttpClientRequest.bodyJsonUnsafe(gmailSendRequestBody(input.draft, raw)),
    ),
  ).pipe(Effect.orElseSucceed(() => null));
  if (sent === null || sent.status < 200 || sent.status >= 300) {
    return yield* Effect.fail(googleError(sent?.status ?? 0, sent?.json));
  }
  return { from } satisfies GmailDelivery;
});
