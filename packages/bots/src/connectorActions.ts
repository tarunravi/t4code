import * as Schema from "effect/Schema";

/**
 * A connector side effect. An agent tool may only propose one. The server
 * performs it when the user clicks the button, and no tool parameter can skip that.
 */
export const GATED_CONNECTOR_ACTIONS = [
  { connector: "email", action: "send" },
  { connector: "stripe", action: "refund" },
] as const;

export interface StripeRefundDraft {
  readonly chargeId: string;
  readonly amountCents: number | null;
  readonly reason: "duplicate" | "fraudulent" | "requested_by_customer" | null;
}

export type StripeRefundDraftResult =
  | { readonly ok: true; readonly draft: StripeRefundDraft }
  | { readonly ok: false; readonly error: string };

const STRIPE_REFUND_REASONS = new Set(["duplicate", "fraudulent", "requested_by_customer"]);

/** A Stripe refund a bot may propose. The server executes it only on explicit human approval. */
export function parseStripeRefundDraft(value: unknown): StripeRefundDraftResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "The Stripe refund request is missing." };
  }
  const record = value as Record<string, unknown>;
  const chargeId = typeof record.chargeId === "string" ? record.chargeId.trim() : "";
  if (!/^(?:ch|py)_[A-Za-z0-9]+$/u.test(chargeId)) {
    return { ok: false, error: "chargeId must be a valid Stripe charge id (ch_... or py_...)." };
  }
  let amountCents: number | null = null;
  if (record.amountCents !== undefined && record.amountCents !== null) {
    if (
      typeof record.amountCents !== "number" ||
      !Number.isInteger(record.amountCents) ||
      record.amountCents <= 0 ||
      record.amountCents > 100_000_000
    ) {
      return { ok: false, error: "amountCents must be a positive integer." };
    }
    amountCents = record.amountCents;
  }
  let reason: StripeRefundDraft["reason"] = null;
  if (record.reason !== undefined && record.reason !== null && record.reason !== "") {
    if (typeof record.reason !== "string" || !STRIPE_REFUND_REASONS.has(record.reason)) {
      return {
        ok: false,
        error: "reason must be duplicate, fraudulent, or requested_by_customer.",
      };
    }
    reason = record.reason as StripeRefundDraft["reason"];
  }
  return { ok: true, draft: { chargeId, amountCents, reason } };
}

const ADDRESS =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/iu;

/** One earlier message in the Gmail thread a reply will join. */
export interface EmailReplyMessage {
  readonly from: string;
  readonly date: string;
  readonly snippet: string;
}

/**
 * Snapshot taken when the draft is a reply. Send uses `gmailThreadId`,
 * `inReplyTo`, and `references`. The card shows `messages`.
 */
export interface EmailReplySnapshot {
  readonly gmailThreadId: string;
  readonly inReplyTo: string;
  readonly references: string;
  readonly messages: readonly EmailReplyMessage[];
}

export interface EmailDraft {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly subject: string;
  readonly body: string;
  /** Absent on a new email. Set only from a Gmail message the server read. */
  readonly reply?: EmailReplySnapshot | null;
}

export type EmailDraftResult =
  | { readonly ok: true; readonly draft: EmailDraft }
  | { readonly ok: false; readonly error: string };

const cleanAddress = (value: string) => value.trim();

const oneAddress = (value: string): string | null => {
  const address = cleanAddress(value);
  if (address.length > 320 || /[\r\n]/u.test(address) || !ADDRESS.test(address)) return null;
  return address;
};

const addressList = (
  value: unknown,
  label: string,
  minimum: number,
): readonly string[] | string => {
  if (!Array.isArray(value) || value.length < minimum || value.length > 5) {
    return `${label} needs ${minimum === 0 ? "at most" : "1 to"} 5 addresses.`;
  }
  const addresses: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return `${label} has an address that is not text.`;
    const address = oneAddress(entry);
    if (address === null) return `${label} has an address that is not usable.`;
    addresses.push(address);
  }
  return addresses;
};

/** The draft an agent is allowed to save. Header fields cannot carry a second line. */
export function parseEmailDraft(value: unknown): EmailDraftResult {
  if (typeof value !== "object" || value === null) {
    return { ok: false, error: "The email draft is missing." };
  }
  const record = value as Record<string, unknown>;
  const to = addressList(record.to, "To", 1);
  if (typeof to === "string") return { ok: false, error: to };
  const cc = addressList(record.cc ?? [], "Cc", 0);
  if (typeof cc === "string") return { ok: false, error: cc };
  if (typeof record.subject !== "string" || typeof record.body !== "string") {
    return { ok: false, error: "The email needs a subject and a body." };
  }
  const subject = record.subject.trim();
  const body = record.body.trim();
  if (subject.length === 0 || subject.length > 200 || /[\r\n]/u.test(record.subject)) {
    return { ok: false, error: "The subject has to be one line, up to 200 characters." };
  }
  if (body.length === 0 || body.length > 20_000) {
    return { ok: false, error: "The body has to be 1 to 20,000 characters." };
  }
  return { ok: true, draft: { to, cc, subject, body, reply: null } };
}

const headerLine = (value: string, max: number): string | null => {
  const line = value
    .replace(/[\r\n]+/gu, " ")
    .replace(/[ \t]+/gu, " ")
    .trim();
  if (line.length === 0 || line.length > max) return null;
  return line;
};

const replyMessage = (value: unknown): EmailReplyMessage | null => {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const from = typeof record.from === "string" ? headerLine(record.from, 320) : null;
  const date = typeof record.date === "string" ? headerLine(record.date, 80) : null;
  const snippet =
    typeof record.snippet === "string"
      ? record.snippet.replace(/\s+/gu, " ").trim().slice(0, 180)
      : null;
  if (from === null || date === null || snippet === null) return null;
  return { from, date, snippet };
};

/** The reply snapshot stored on a draft. Null when the payload is a new email. */
export function parseEmailReply(value: unknown): EmailReplySnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  const reply = (value as Record<string, unknown>).reply;
  if (typeof reply !== "object" || reply === null) return null;
  const record = reply as Record<string, unknown>;
  const gmailThreadId =
    typeof record.gmailThreadId === "string" ? headerLine(record.gmailThreadId, 128) : null;
  const inReplyTo = typeof record.inReplyTo === "string" ? headerLine(record.inReplyTo, 998) : null;
  const references =
    typeof record.references === "string" ? headerLine(record.references, 2000) : null;
  if (gmailThreadId === null || inReplyTo === null || references === null) return null;
  const messages = Array.isArray(record.messages)
    ? record.messages.flatMap((entry) => {
        const message = replyMessage(entry);
        return message === null ? [] : [message];
      })
    : [];
  return { gmailThreadId, inReplyTo, references, messages: messages.slice(-12) };
}

/**
 * References for a reply: the message's own References, then its Message-Id
 * when that id is not already last.
 */
export function replyReferences(existing: string, messageId: string): string {
  const id = headerLine(messageId, 998);
  if (id === null) return headerLine(existing, 2000) ?? "";
  const parts = (headerLine(existing, 2000) ?? "").split(" ").filter((part) => part.length > 0);
  if (parts.at(-1) !== id) parts.push(id);
  return parts.join(" ").slice(-2000);
}

/** The RFC 5322 message Gmail sends. A reply adds In-Reply-To and References. */
export function gmailMime(draft: EmailDraft): string {
  const reply = draft.reply ?? null;
  const headers = [
    `To: ${draft.to.join(", ")}`,
    ...(draft.cc.length === 0 ? [] : [`Cc: ${draft.cc.join(", ")}`]),
    `Subject: ${draft.subject}`,
    ...(reply === null
      ? []
      : [`In-Reply-To: ${reply.inReplyTo}`, `References: ${reply.references}`]),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
  ];
  return `${headers.join("\r\n")}\r\n\r\n${draft.body}`;
}

/** JSON body for Gmail's send method. A reply names the thread; a new email does not. */
export function gmailSendRequestBody(
  draft: EmailDraft,
  raw: string,
): { readonly raw: string; readonly threadId?: string } {
  const threadId = draft.reply?.gmailThreadId;
  if (threadId === undefined || threadId === "") return { raw };
  return { raw, threadId };
}

export interface TranscriptMark {
  readonly atMs: number;
}

export type EmailPlacement<M> =
  | { readonly kind: "message"; readonly message: M }
  | {
      readonly kind: "email";
      readonly action: ConnectorActionView;
      readonly place: "transcript" | "composer";
    };

const actionAt = (action: ConnectorActionView) => {
  const parsed = Date.parse(action.createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
};

/**
 * Sent receipts sit in the transcript at `createdAt`, so a later message comes
 * after them. Pending and sending drafts stay at the end, above the composer.
 * A declined draft is left out.
 */
export function placeEmailCards<M extends TranscriptMark>(
  messages: readonly M[],
  actions: readonly ConnectorActionView[],
): readonly EmailPlacement<M>[] {
  const visible = actions.filter((action) => action.status !== "declined");
  const sent = visible
    .filter((action) => action.status === "sent")
    .slice()
    .sort((a, b) => actionAt(a) - actionAt(b));
  const drafts = visible
    .filter((action) => action.status === "pending" || action.status === "sending")
    .slice()
    .sort((a, b) => actionAt(a) - actionAt(b));
  const placed: EmailPlacement<M>[] = [];
  let index = 0;
  for (const message of messages) {
    while (index < sent.length && actionAt(sent[index]!) < message.atMs) {
      placed.push({ kind: "email", action: sent[index]!, place: "transcript" });
      index += 1;
    }
    placed.push({ kind: "message", message });
  }
  while (index < sent.length) {
    placed.push({ kind: "email", action: sent[index]!, place: "transcript" });
    index += 1;
  }
  for (const action of drafts) {
    placed.push({ kind: "email", action, place: "composer" });
  }
  return placed;
}

export const ConnectorActionStatus = Schema.Literals(["pending", "sending", "sent", "declined"]);
export type ConnectorActionStatus = typeof ConnectorActionStatus.Type;

/** What the chat card shows. It has the draft, never a token or a send grant. */
export const ConnectorActionView = Schema.Struct({
  id: Schema.String,
  status: ConnectorActionStatus,
  connector: Schema.Literal("email"),
  action: Schema.Literal("send"),
  to: Schema.Array(Schema.String),
  cc: Schema.Array(Schema.String),
  subject: Schema.String,
  body: Schema.String,
  error: Schema.NullOr(Schema.String),
  from: Schema.NullOr(Schema.String),
  sentAt: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  reply: Schema.NullOr(
    Schema.Struct({
      gmailThreadId: Schema.String,
      inReplyTo: Schema.String,
      references: Schema.String,
      messages: Schema.Array(
        Schema.Struct({
          from: Schema.String,
          date: Schema.String,
          snippet: Schema.String,
        }),
      ),
    }),
  ),
});
export type ConnectorActionView = typeof ConnectorActionView.Type;
