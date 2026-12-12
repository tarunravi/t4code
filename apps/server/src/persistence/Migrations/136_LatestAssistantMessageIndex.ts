import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { BOT_REPLY_CANDIDATE } from "../../orchestration-v2/botReply.ts";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE INDEX orchestration_v2_projection_messages_latest_assistant_idx
    ON orchestration_v2_projection_messages(thread_id, updated_at DESC, message_id DESC)
    WHERE ${sql.literal(BOT_REPLY_CANDIDATE)}
  `;
});
