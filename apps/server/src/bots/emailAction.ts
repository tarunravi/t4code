import type { EmailDraft } from "@t3tools/bots/connectorActions";
import type { BotId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { GmailDelivery } from "./gmailSend.ts";
import * as BotStore from "./BotStore.ts";

/**
 * The only way a draft becomes a sent email. `deliver` runs after the row is
 * claimed, so a second click finds nothing pending and does not send again.
 */
export const commitEmailAction = Effect.fn("commitEmailAction")(function* <R>(
  botId: BotId,
  actionId: string,
  deliver: (draft: EmailDraft) => Effect.Effect<GmailDelivery, string, R>,
) {
  const store = yield* BotStore.BotStore;
  const draft = yield* store.claimEmailAction(botId, actionId);
  if (draft === null) {
    return {
      ok: false as const,
      status: 409,
      error: "This email was already sent or dismissed.",
    };
  }
  const sent = yield* Effect.result(deliver(draft));
  if (sent._tag === "Failure") {
    yield* store.releaseEmailAction(botId, actionId, sent.failure);
    return { ok: false as const, status: 502, error: sent.failure };
  }
  const action = yield* store.finishEmailAction(botId, actionId, sent.success.from);
  if (action === null || action.status !== "sent") {
    return {
      ok: false as const,
      status: 500,
      error: "The email was sent, and the receipt was not saved. Don't click Send again.",
    };
  }
  return { ok: true as const, action };
});
