import type { BotDelivery } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as BotStore from "./BotStore.ts";

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/**
 * All three sends persist the recipient's message, even when the sender was a
 * delegated child whose shell has dropped out of sync. Walk only subagent edges.
 * A fork or side chat does not inherit the identity of the bot it forked from.
 */
export const readBotExchanges = Effect.fn("BotExchanges.read")(function* (
  bot: BotStore.StoredBot,
  threadId: string,
  messageId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* BotStore.BotStore;
  const bots = yield* store.list();
  const botIds = encodeIds(bots.map((entry) => entry.id));
  const mainIds = encodeIds([threadId, ...bots.flatMap((entry) => entry.mainThreadId ?? [])]);
  // Seek the latest user index per chat. Only a tap reads message bodies.
  // A steer, or a turn with a second prompt, has no exclusive answer.
  const rows = yield* sql<BotDelivery>`
    WITH RECURSIVE roster AS (SELECT value AS id FROM json_each(${botIds})),
    main AS (SELECT value AS id FROM json_each(${mainIds})),
    targets(id) AS (
      SELECT id FROM main
      UNION
      SELECT sibling.thread_id
      FROM orchestration_v2_projection_threads sibling
      WHERE sibling.project_id IN (
        SELECT project_id FROM orchestration_v2_projection_threads WHERE thread_id IN main
      ) AND json_extract(sibling.payload_json, '$.managedByBotId') IN roster
    ), requests AS MATERIALIZED (
      SELECT m.message_id, m.thread_id, m.created_at, r.run_id, r.status,
        json_extract(t.payload_json, '$.managedByBotId') AS recipient,
        json_extract(m.payload_json, '$.senderThreadId') AS sender,
        json_extract(r.payload_json, '$.userMessageId') AS initial
      FROM targets AS target
      CROSS JOIN orchestration_v2_projection_threads t ON t.thread_id = target.id
      CROSS JOIN orchestration_v2_projection_messages m ON ${
        messageId
          ? sql`m.message_id = ${messageId} AND m.thread_id = t.thread_id AND m.role = 'user'`
          : sql`m.message_id IN (
          SELECT message_id FROM orchestration_v2_projection_messages
          WHERE thread_id = t.thread_id AND role = 'user'
          ORDER BY updated_at DESC, message_id DESC LIMIT 256
        )`
      }
      CROSS JOIN orchestration_v2_projection_runs r ON r.run_id = m.run_id AND r.thread_id = t.thread_id
      WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
        AND json_extract(t.payload_json, '$.lineage.relationshipToParent') IS NULL
        AND json_extract(t.payload_json, '$.delegatedFrom') IS NULL
        AND r.status NOT IN ('rolled_back', 'cancelled')
        AND json_extract(m.payload_json, '$.createdBy') = 'agent'
        AND json_extract(m.payload_json, '$.creationSource') = 'mcp'
        AND json_extract(m.payload_json, '$.senderThreadId') IS NOT NULL
        AND json_extract(m.payload_json, '$.linkedSender') IS NULL
        AND json_extract(m.payload_json, '$.notification') IS NULL
        AND json_extract(m.payload_json, '$.delegatedCompletion') IS NULL
        AND json_extract(m.payload_json, '$.scheduledTaskId') IS NULL
        AND json_extract(m.payload_json, '$.workflowScript') IS NOT 1
        AND json_extract(m.payload_json, '$.idleCompaction') IS NULL
    ), ancestry(sender, id) AS (
      SELECT sender, sender FROM requests
      UNION
      SELECT a.sender, json_extract(child.payload_json, '$.lineage.parentThreadId')
      FROM ancestry a JOIN orchestration_v2_projection_threads child ON child.thread_id = a.id
      WHERE json_extract(child.payload_json, '$.lineage.relationshipToParent') = 'subagent'
        AND json_extract(child.payload_json, '$.lineage.sideChat') IS NOT 1
        AND json_extract(child.payload_json, '$.lineage.workflowStep') IS NOT 1
    ), scoped AS MATERIALIZED (
      SELECT q.*, s.thread_id AS source,
        q.initial IS q.message_id AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_messages other
          WHERE other.run_id = q.run_id AND other.role = 'user' AND other.message_id <> q.message_id
        ) AS exclusive,
        json_extract(s.payload_json, '$.managedByBotId') AS owner
      FROM requests q JOIN ancestry a ON a.sender = q.sender
      JOIN orchestration_v2_projection_threads s ON s.thread_id = a.id
      WHERE s.deleted_at IS NULL AND s.archived_at IS NULL
        AND json_extract(s.payload_json, '$.lineage.relationshipToParent') IS NULL
        AND json_extract(s.payload_json, '$.delegatedFrom') IS NULL
        AND owner <> q.recipient
        AND owner IN roster AND q.recipient IN roster
        AND ((s.thread_id = ${threadId} AND owner = ${bot.id})
          OR (q.thread_id = ${threadId} AND q.recipient = ${bot.id}))
      ORDER BY q.created_at DESC, q.message_id DESC LIMIT 100
    ), answers AS MATERIALIZED (
      SELECT q.*, CASE WHEN q.status = 'completed' AND q.exclusive THEN (
          SELECT i.turn_item_id FROM orchestration_v2_projection_turn_items i
          WHERE i.run_id = q.run_id AND i.thread_id = q.thread_id AND i.type = 'assistant_message'
            AND i.parent_item_id IS NULL AND i.status = 'completed'
            AND json_extract(i.payload_json, '$.streaming') = 0
            AND json_extract(i.payload_json, '$.delivery') IS NULL
            AND coalesce(json_extract(i.payload_json, '$.phase'), 'final_answer') = 'final_answer'
            AND trim(json_extract(i.payload_json, '$.text')) <> ''
          ORDER BY (json_extract(i.payload_json, '$.phase') = 'final_answer') DESC, i.ordinal DESC LIMIT 1
        ) END AS answer
      FROM scoped q
    )
    SELECT message_id AS messageId, sender AS senderThreadId, source AS sourceThreadId,
      thread_id AS targetThreadId, owner AS fromBotId, recipient AS toBotId, run_id AS runId,
      created_at AS createdAt, answer AS replyItemId,
      CASE WHEN NOT exclusive THEN 'shared'
        WHEN status IN ('failed', 'interrupted') THEN 'failed'
        WHEN status = 'completed' THEN 'done' ELSE 'running' END AS state,
      CASE WHEN ${messageId} <> '' THEN (
        SELECT json_extract(payload_json, '$.text') FROM orchestration_v2_projection_messages
        WHERE message_id = answers.message_id
      ) END AS message,
      CASE WHEN ${messageId} <> '' THEN (
        SELECT json_extract(payload_json, '$.text') FROM orchestration_v2_projection_turn_items
        WHERE turn_item_id = answers.answer
      ) END AS reply
    FROM answers ORDER BY created_at, message_id
  `;
  // A canonical handoff can finish on a continuation run. Its recorded answer
  // is authoritative only for that exact source, target and original run.
  const row = rows[0];
  if (!row || row.state === "shared" || !messageId.startsWith("bot-message:")) return rows;
  const handoff = yield* store.getHandoff(messageId.slice("bot-message:".length));
  if (
    handoff?.fromBotId === row.fromBotId &&
    handoff.toBotId === row.toBotId &&
    handoff.sourceThreadId === row.senderThreadId &&
    handoff.targetThreadId === row.targetThreadId &&
    handoff.runId === row.runId &&
    handoff.status === "replied" &&
    handoff.reply
  ) {
    return [{ ...row, reply: handoff.reply, state: "done" as const }];
  }
  return rows;
});
