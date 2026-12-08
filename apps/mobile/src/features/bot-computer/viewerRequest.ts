/** What the computer WebView loads. The cua ticket stays in the fragment the server minted. */
export function botComputerViewerSource(input: {
  readonly httpBaseUrl: string;
  readonly url: string;
  readonly hash: string;
  /** Bearer environments send this on the document. DPoP cannot: each request needs its own proof. */
  readonly bearerToken: string | null;
  /** A single-use media ticket for the document when the WebView cannot send a bearer header. */
  readonly documentTicket: string | null;
}) {
  const url = new URL(input.url, input.httpBaseUrl);
  if (input.documentTicket !== null) url.searchParams.set("wsTicket", input.documentTicket);
  const hash = input.hash.replace(/^#/u, "");
  if (hash !== "") url.hash = hash;
  const shareCookies = input.bearerToken === null && input.documentTicket === null;
  return {
    uri: url.toString(),
    headers:
      input.bearerToken === null ? undefined : { Authorization: `Bearer ${input.bearerToken}` },
    shareCookies,
  };
}

/**
 * The viewer page opens its own WebSocket. A bearer document already authenticated the HTML,
 * so this one ticket is spent on that socket instead of the document.
 */
export function botComputerSocketShim(ticket: string) {
  const payload = JSON.stringify(ticket);
  // oxlint-disable-next-line t3code/no-untranslated-copy -- JavaScript for the viewer page, not UI copy
  return `(() => {
    const ticket = ${payload};
    const NativeWebSocket = window.WebSocket;
    function TicketedWebSocket(url, protocols) {
      try {
        const next = new URL(String(url), window.location.href);
        if (!next.searchParams.has("wsTicket")) next.searchParams.set("wsTicket", ticket);
        url = next.toString();
      } catch {}
      return protocols === undefined ? new NativeWebSocket(url) : new NativeWebSocket(url, protocols);
    }
    TicketedWebSocket.prototype = NativeWebSocket.prototype;
    TicketedWebSocket.CONNECTING = NativeWebSocket.CONNECTING;
    TicketedWebSocket.OPEN = NativeWebSocket.OPEN;
    TicketedWebSocket.CLOSING = NativeWebSocket.CLOSING;
    TicketedWebSocket.CLOSED = NativeWebSocket.CLOSED;
    window.WebSocket = TicketedWebSocket;
  })(); true;`;
}
