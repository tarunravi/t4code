/** Ticketed mount (`url#hash`). Its document cookie authorizes the assets and sockets. */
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
  if (input.bearerToken === null && input.documentTicket !== null) {
    url.searchParams.set("wsTicket", input.documentTicket);
  }
  const hash = input.hash.replace(/^#/u, "");
  if (hash !== "") url.hash = hash;
  return {
    uri: url.toString(),
    headers:
      input.bearerToken === null ? undefined : { Authorization: `Bearer ${input.bearerToken}` },
    shareCookies: true,
  };
}
