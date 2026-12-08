import { oauthCallbackUrl } from "./oauthCallback.ts";
import { cancelLoopbackAuthCallback, receiveLoopbackAuthCallback } from "./loopbackAuthCallback.ts";

const GOOGLE_AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";

export function isGmailAuthorizationUrl(value: string) {
  try {
    const url = new URL(value);
    return url.origin + url.pathname === GOOGLE_AUTHORIZE;
  } catch {
    return false;
  }
}

/**
 * Google consent for a Desktop client. Its redirect is http://127.0.0.1, at the port it
 * names or 80. The server keeps the client secret and the PKCE verifier.
 */
export function gmailAuthorizationRequest(value: string) {
  const url = new URL(value);
  if (
    value.length > 16_384 ||
    url.origin + url.pathname !== GOOGLE_AUTHORIZE ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new Error("Invalid Gmail sign-in request.");
  const single = (key: string) => {
    const values = url.searchParams.getAll(key);
    if (values.length !== 1 || !values[0]) throw new Error("Invalid Gmail sign-in request.");
    return values[0];
  };
  const redirectUri = single("redirect_uri");
  const state = single("state");
  if (
    !/^[\w-]{16,128}$/u.test(state) ||
    single("response_type") !== "code" ||
    single("code_challenge_method") !== "S256" ||
    !/^[\w-]{43}$/u.test(single("code_challenge"))
  )
    throw new Error("Invalid Gmail sign-in request.");
  single("client_id");
  const redirect = new URL(redirectUri);
  const port = Number(redirect.port || 80);
  if (
    redirect.protocol !== "http:" ||
    redirect.hostname !== "127.0.0.1" ||
    redirect.username ||
    redirect.password ||
    redirect.search ||
    redirect.hash ||
    port > 65_535
  )
    throw new Error(
      "Gmail Connect listens on http://127.0.0.1 on this computer. Set bot-gmail-oauth-redirect-uri to an http://127.0.0.1 address.",
    );
  return { authorizationUrl: url.toString(), redirectUri, state, port };
}

export function cancelGmailAuthCallback(authorizationUrl: string) {
  cancelLoopbackAuthCallback(gmailAuthorizationRequest(authorizationUrl).state);
}

/** Listens on this computer, where the browser is, and returns Google's redirect URL. */
export async function receiveGmailAuthCallback(
  authorizationUrl: string,
  openBrowser: (url: string) => Promise<boolean>,
  signal?: AbortSignal,
) {
  const request = gmailAuthorizationRequest(authorizationUrl);
  return receiveLoopbackAuthCallback(
    {
      ...request,
      callbackUrl: (value) => oauthCallbackUrl(value, request.redirectUri, request.state),
      bindError: (code) =>
        `Could not listen on 127.0.0.1:${request.port} on this computer (${code ?? "unknown error"}). Put a free port in bot-gmail-oauth-redirect-uri, like http://127.0.0.1:8765.`,
    },
    openBrowser,
    undefined,
    signal,
  );
}
