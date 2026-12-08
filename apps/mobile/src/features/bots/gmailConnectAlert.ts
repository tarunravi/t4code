/** The server's own reason a Gmail Connect failed, such as the secret it is missing. */
export function gmailConnectFailureText(failure: unknown, fallback: string): string {
  if (typeof failure === "object" && failure !== null) {
    const error = (failure as { readonly error?: unknown }).error;
    if (typeof error === "string" && error.trim().length > 0) return error;
    const message = (failure as { readonly message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) return message;
  }
  return fallback;
}
