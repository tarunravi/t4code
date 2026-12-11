import * as Schema from "effect/Schema";
import { codexAuthorizationRequest, codexCallbackUrl } from "@t3tools/shared/codexAuthHandoff";
import { cancelLoopbackAuthCallback, receiveLoopbackAuthCallback } from "./loopbackAuthCallback.ts";

export class CodexAuthCallbackError extends Schema.TaggedError<CodexAuthCallbackError>()(
  "CodexAuthCallbackError",
  { detail: Schema.String },
) {
  override get message() {
    return this.detail;
  }
}

export function cancelCodexAuthCallback(authorizationUrl: string) {
  cancelLoopbackAuthCallback(codexAuthorizationRequest(authorizationUrl).state);
}

/** Receive an authorization code locally. Credentials and PKCE stay on the target environment. */
export async function receiveCodexAuthCallback(
  authorizationUrl: string,
  openBrowser: (url: string) => Promise<boolean>,
  destination?: (callbackUrl: string) => string,
  signal?: AbortSignal,
) {
  const request = codexAuthorizationRequest(authorizationUrl);
  return receiveLoopbackAuthCallback(
    {
      ...request,
      port: Number(new URL(request.redirectUri).port),
      callbackUrl: (value) => codexCallbackUrl(value, request.redirectUri, request.state),
      bindError: () =>
        "The ChatGPT callback port is in use on this computer. Close the other sign-in and try again, or paste the redirect URL in T3 Code.",
    },
    openBrowser,
    destination,
    signal,
  );
}
