// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - Server-side ephemeral loopback OAuth callback listener for browser-initiated Gmail Connect.
import * as NodeHttp from "node:http";

export interface EphemeralGmailLoopback {
  readonly port: number;
  readonly redirectUri: string;
  readonly close: () => void;
}

const activeListeners = new Map<string, () => void>();

function htmlPage(title: string, heading: string, detail: string) {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${title}</title><style>body{font-family:system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0}main{max-width:400px;padding:32px}h1{font-size:22px;margin:0 0 12px}p{line-height:1.6;opacity:.75;margin:0}</style></head><body><main><h1>${heading}</h1><p>${detail}</p></main></body></html>`;
}

/**
 * Binds an OS-assigned free port (`0`) on `127.0.0.1` for one Gmail OAuth sign-in when started
 * from a regular browser tab (outside Electron's `desktopBridge`). Closes automatically after
 * one callback or 5 minutes.
 */
export async function startEphemeralGmailLoopback(input: {
  readonly state: string;
  readonly onCallback: (
    callbackUrl: string,
  ) => Promise<{ readonly ok: boolean; readonly message: string }>;
}): Promise<EphemeralGmailLoopback> {
  // Replace any stale listener for the same state.
  activeListeners.get(input.state)?.();

  let settled = false;
  let redirectUri = "http://127.0.0.1/";

  const server = NodeHttp.createServer((req, res) => {
    void (async () => {
      res.setHeader("cache-control", "no-store");
      res.setHeader("referrer-policy", "no-referrer");
      res.setHeader("x-content-type-options", "nosniff");
      res.setHeader(
        "content-security-policy",
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      );
      if (req.method !== "GET") {
        res
          .writeHead(405, { "content-type": "text/plain; charset=utf-8" })
          .end("Method Not Allowed");
        return;
      }
      let fullUrl: URL;
      try {
        fullUrl = new URL(req.url ?? "/", redirectUri);
      } catch {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("Bad Request");
        return;
      }
      if (fullUrl.searchParams.get("state") !== input.state) {
        res
          .writeHead(400, { "content-type": "text/plain; charset=utf-8" })
          .end("This response does not belong to the active Gmail sign-in.");
        return;
      }
      if (settled) {
        res
          .writeHead(200, { "content-type": "text/html; charset=utf-8" })
          .end(
            htmlPage(
              "T3 Code",
              "Already received",
              "You can close this tab and return to T3 Code.",
            ),
          );
        return;
      }
      settled = true;
      res.once("finish", () => {
        setTimeout(() => close(), 25).unref();
      });
      try {
        const result = await input.onCallback(fullUrl.toString());
        res
          .writeHead(result.ok ? 200 : 400, { "content-type": "text/html; charset=utf-8" })
          .end(
            htmlPage(
              "T3 Code: Gmail",
              result.ok ? "Gmail connected" : "Gmail could not connect",
              result.ok
                ? "Your Gmail account is now connected to T3 Code. You can close this tab."
                : result.message,
            ),
          );
      } catch {
        res
          .writeHead(500, { "content-type": "text/html; charset=utf-8" })
          .end(
            htmlPage(
              "T3 Code: Gmail",
              "Gmail could not connect",
              "An unexpected error occurred finishing Gmail sign-in. Return to T3 Code and try again.",
            ),
          );
      }
    })();
  });

  const timer = setTimeout(() => close(), 300_000);
  timer.unref();

  const close = () => {
    clearTimeout(timer);
    activeListeners.delete(input.state);
    server.closeAllConnections();
    server.close();
  };

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    close();
    throw new Error("Could not determine bound ephemeral port on 127.0.0.1.");
  }
  redirectUri = `http://127.0.0.1:${address.port}/`;
  activeListeners.set(input.state, close);
  return { port: address.port, redirectUri, close };
}
