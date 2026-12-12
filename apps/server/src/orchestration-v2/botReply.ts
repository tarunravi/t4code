import { JAVASCRIPT_TRIM_WHITESPACE } from "./deferredCommandMessage.ts";

// The partial index and shell read must spell this condition alike. SQLite indexes cannot
// use json_each, so the read checks the attachment types for captionless candidates.
export const BOT_REPLY_CANDIDATE = `role = 'assistant' AND json_valid(payload_json)
  AND json_extract(payload_json, '$.createdBy') = 'agent'
  AND json_extract(payload_json, '$.senderThreadId') IS NULL
  AND json_extract(payload_json, '$.notification') IS NULL
  AND json_extract(payload_json, '$.delegatedCompletion') IS NULL
  AND json_extract(payload_json, '$.idleCompaction') IS NULL
  AND json_extract(payload_json, '$.workflowScript') IS NOT 1
  AND (trim(json_extract(payload_json, '$.text'), '${JAVASCRIPT_TRIM_WHITESPACE}') <> ''
    OR json_array_length(payload_json, '$.attachments') > 0)`;
