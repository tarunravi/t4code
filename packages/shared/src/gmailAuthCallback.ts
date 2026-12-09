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
 * Google consent for a Desktop client (RFC 8252 §7.3). Google accepts any ephemeral loopback
 * port on `http://127.0.0.1:<port>`, so we bind port `0` (OS-assigned free port) and rewrite
 * `redirect_uri` to that bound port before opening the browser. The server keeps the client
 * secret and the PKCE verifier.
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
  const parsedPort = redirect.port === "" ? 0 : Number(redirect.port);
  if (
    redirect.protocol !== "http:" ||
    redirect.hostname !== "127.0.0.1" ||
    redirect.username ||
    redirect.password ||
    redirect.search ||
    redirect.hash ||
    !Number.isInteger(parsedPort) ||
    parsedPort < 0 ||
    parsedPort > 65_535
  )
    throw new Error(
      "Gmail Connect listens on http://127.0.0.1 on this computer. Set bot-gmail-oauth-redirect-uri to http://127.0.0.1 (or omit it for automatic loopback).",
    );
  return {
    authorizationUrl: url.toString(),
    redirectUri,
    redirectPath: redirect.pathname,
    state,
    // Always bind ephemeral port 0 on 127.0.0.1 so occupied ports (e.g. 8765) never cause EADDRINUSE.
    port: 0,
  };
}

export function cancelGmailAuthCallback(authorizationUrl: string) {
  cancelLoopbackAuthCallback(gmailAuthorizationRequest(authorizationUrl).state);
}

/** Listens on an OS-assigned free 127.0.0.1 port on this computer, opens Google, and returns Google's redirect URL. */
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
      onBound: (boundPort) => {
        const boundRedirectUri = `http://127.0.0.1:${boundPort}${request.redirectPath}`;
        const boundAuthUrl = new URL(request.authorizationUrl);
        boundAuthUrl.searchParams.set("redirect_uri", boundRedirectUri);
        return {
          authorizationUrl: boundAuthUrl.toString(),
          redirectUri: boundRedirectUri,
          callbackUrl: (value) => oauthCallbackUrl(value, boundRedirectUri, request.state),
        };
      },
      bindError: (code) =>
        `Could not listen on a local 127.0.0.1 port on this computer (${code ?? "unknown error"}).`,
    },
    openBrowser,
    undefined,
    signal,
  );
}
