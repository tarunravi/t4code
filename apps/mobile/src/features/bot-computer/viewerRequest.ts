/** Ticketed mount (`url#hash`). Its document cookie authorizes sockets after the page is inlined. */
export function botComputerViewerSource(input: {
  readonly httpBaseUrl: string;
  readonly url: string;
  readonly hash: string;
  /** Bearer environments authenticate the initial HTML document with this header. */
  readonly bearerToken: string | null;
  /** A single-use media ticket for the initial document when no bearer header is available. */
  readonly documentTicket: string | null;
}) {
  const url = new URL(input.url, input.httpBaseUrl);
  const hash = input.hash.replace(/^#/u, "");
  if (hash !== "") url.hash = hash;
  // A DPoP media ticket on this URL is not "no credential". The server requires a
  // DPoP proof the WebView cannot send, returns 401, and the phone shows
  // "This session can't open the computer." The sid in the path is the capability.
  const dpop = input.bearerToken === null && input.documentTicket !== null;
  return {
    uri: url.toString(),
    headers:
      input.bearerToken === null ? undefined : { Authorization: `Bearer ${input.bearerToken}` },
    shareCookies: !dpop,
  };
}

export interface BotComputerViewerAsset {
  readonly kind: "script" | "style";
  readonly url: string;
}

function scriptSourcePattern() {
  return /<script\b([^>]*)\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')([^>]*)>\s*<\/script>/giu;
}

function stylesheetHref(tag: string) {
  if (!/\brel\s*=\s*["']?stylesheet["']?/iu.test(tag)) return null;
  const href = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/iu.exec(tag);
  return href?.[1] ?? href?.[2] ?? null;
}

/** Stylesheets and external scripts the viewer would otherwise request without the WebView's credential. */
export function listBotComputerViewerAssets(
  html: string,
  documentUrl: string,
): ReadonlyArray<BotComputerViewerAsset> {
  const assets: Array<BotComputerViewerAsset> = [];
  for (const match of html.matchAll(scriptSourcePattern())) {
    const href = match[2] ?? match[3];
    if (href === undefined) continue;
    assets.push({ kind: "script", url: new URL(href, documentUrl).href });
  }
  for (const match of html.matchAll(/<link\b[^>]*>/giu)) {
    const href = stylesheetHref(match[0]);
    if (href === null) continue;
    assets.push({ kind: "style", url: new URL(href, documentUrl).href });
  }
  return assets;
}

/**
 * The WebView can send Authorization on the main document only. A follow-up
 * `viewer.js` request leaves the phone on a black page, so the script and
 * stylesheet are inlined after the app fetches them with that credential.
 */
export function inlineBotComputerViewer(input: {
  readonly html: string;
  readonly documentUrl: string;
  readonly assets: ReadonlyMap<string, string>;
}): string {
  const html = input.html.replace(
    scriptSourcePattern(),
    (
      full,
      before: string,
      doubleQuoted: string | undefined,
      singleQuoted: string | undefined,
      after: string,
    ) => {
      const href = doubleQuoted ?? singleQuoted;
      if (href === undefined) return full;
      const url = new URL(href, input.documentUrl).href;
      const body = input.assets.get(url);
      if (body === undefined) return full;
      const moduleScript = /\btype\s*=\s*(?:"module"|'module')/iu.test(`${before}${after}`);
      const script = body
        .split("import.meta.url")
        .join(JSON.stringify(url))
        .split("</")
        .join("<\\/");
      return `<script${moduleScript ? ' type="module"' : ""}>${script}</script>`;
    },
  );
  return html.replace(/<link\b[^>]*>/giu, (full) => {
    const href = stylesheetHref(full);
    if (href === null) return full;
    const body = input.assets.get(new URL(href, input.documentUrl).href);
    if (body === undefined) return full;
    return `<style>${body.split("</").join("<\\/")}</style>`;
  });
}
