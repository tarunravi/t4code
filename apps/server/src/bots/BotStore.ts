import type {
  ConnectorActionView,
  EmailDraft,
  StripeRefundDraft,
} from "@t3tools/bots/connectorActions";
import { parseEmailDraft, parseEmailReply } from "@t3tools/bots/connectorActions";
import type { BotConnector } from "@t3tools/bots/connectors";
import { admitTokens } from "@t3tools/bots/policy";
import { BOT_CHARACTER_IDS } from "@t3tools/bots/settings";
import type { BotComputerControlState, BotComputerPendingTakeover } from "@t3tools/bots/computer";
import { BotId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as BotDatabase from "./BotDatabase.ts";

export class BotStoreError extends Schema.TaggedError<BotStoreError>()("BotStoreError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `The bot store could not ${this.operation}.`;
  }
}

/** Another active bot holds the handle; the unique index caught a race the check missed. */
export class BotHandleTakenError extends Schema.TaggedError<BotHandleTakenError>()(
  "BotHandleTakenError",
  { handle: Schema.String },
) {
  override get message(): string {
    return `Another bot already has the handle ${this.handle}.`;
  }
}

export const StoredBot = Schema.Struct({
  id: BotId,
  handle: Schema.String,
  name: Schema.String,
  rolePrompt: Schema.String,
  main: Schema.Boolean,
  character: Schema.Literals(BOT_CHARACTER_IDS),
  preferredModel: Schema.NullOr(
    Schema.Struct({
      instanceId: Schema.String,
      model: Schema.String,
      options: Schema.optional(
        Schema.Array(Schema.Struct({ id: Schema.Literal("fastMode"), value: Schema.Boolean })),
      ),
    }),
  ),
  mainThreadId: Schema.NullOr(Schema.String),
  projectId: Schema.NullOr(Schema.String),
  memoryRoot: Schema.String,
  sealed: Schema.Boolean,
  toolAllowlist: Schema.NullOr(Schema.Array(Schema.String)),
  dailyTokenCap: Schema.NullOr(Schema.Int),
  modelPath: Schema.NullOr(Schema.String),
  /** xAI voice id; absent or null speaks with the bot's default voice. */
  voice: Schema.optional(Schema.NullOr(Schema.String)),
  /** Mascot shape and palette colour ids; absent or null uses the bot's seeded fallback. */
  shape: Schema.optional(Schema.NullOr(Schema.String)),
  color: Schema.optional(Schema.NullOr(Schema.String)),
  /** Character Mode; absent or null is off. */
  characterMode: Schema.optional(Schema.NullOr(Schema.Boolean)),
  /** Desktop pet; absent or null follows Character Mode, false opts out. */
  pet: Schema.optional(Schema.NullOr(Schema.Boolean)),
  coreScriptUrl: Schema.NullOr(Schema.String),
  characterState: Schema.Literals(["idle", "thinking", "speaking", "error"]),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  archivedAt: Schema.NullOr(Schema.String),
});
export type StoredBot = typeof StoredBot.Type;

const decodeBot = Schema.decodeEffect(Schema.fromJsonString(StoredBot));
const encodeBot = Schema.encodeEffect(Schema.fromJsonString(StoredBot));
const decodeCount = Schema.decodeEffect(Schema.fromJsonString(Schema.Number));
const encodeCount = Schema.encodeEffect(Schema.fromJsonString(Schema.Number));
const decodeUnknown = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
const encodeUnknown = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
/** How many bots may wait on one another in a chain of messages. */
export const HANDOFF_DEPTH_LIMIT = 3;

export type HandoffStatus = "pending" | "replied" | "failed" | "timed_out" | "abandoned";

/** One bot's message to another, and how it ended. */
export interface StoredHandoff {
  readonly id: string;
  readonly fromBotId: BotId;
  readonly toBotId: BotId;
  readonly sourceThreadId: string;
  readonly targetThreadId: string | null;
  readonly runId: string | null;
  readonly prompt: string;
  readonly reply: string | null;
  readonly error: string | null;
  readonly status: HandoffStatus;
  readonly depth: number;
  readonly createdAt: string;
  readonly completedAt: string | null;
}

interface HandoffRow {
  readonly id: string;
  readonly from_bot_id: string;
  readonly to_bot_id: string;
  readonly source_thread_id: string;
  readonly target_thread_id: string | null;
  readonly run_id: string | null;
  readonly prompt: string;
  readonly reply: string | null;
  readonly error: string | null;
  readonly status: string;
  readonly depth: number;
  readonly created_at: string;
  readonly completed_at: string | null;
}

/** A `bot_computers` row: the durable bot↔Space binding and takeover state. */
export interface StoredBotComputer {
  readonly botId: BotId;
  readonly spaceId: string;
  readonly spaceName: string;
  readonly hostTarget: string;
  readonly image: string | null;
  /** The Space's own network preset, so `reset` recreates what attach created. */
  readonly network: string | null;
  readonly controlState: Exclude<BotComputerControlState, "detached">;
  readonly pendingTakeover: BotComputerPendingTakeover | null;
  /** Thread the human drove from; recorded so a handback continuation can quote it. */
  readonly takeoverThreadId: string | null;
  /** The one bot chat allowed to act or run a shell. Null when nobody is driving. */
  readonly driverThreadId: string | null;
  readonly continuationQueued: boolean;
  readonly updatedAt: string;
}

interface BotComputerRow {
  readonly bot_id: string;
  readonly space_id: string;
  readonly space_name: string;
  readonly host_target: string;
  readonly image: string | null;
  readonly network?: string | null;
  readonly control_state: string;
  readonly takeover_request_id: string | null;
  readonly takeover_reason: string | null;
  readonly takeover_kind: string | null;
  readonly takeover_url: string | null;
  readonly takeover_requested_at: string | null;
  readonly takeover_thread_id: string | null;
  readonly driver_thread_id?: string | null;
  readonly continuation_queued: number;
  readonly updated_at: string;
}

const computerFromRow = (row: BotComputerRow): StoredBotComputer => ({
  botId: BotId.make(row.bot_id),
  spaceId: row.space_id,
  spaceName: row.space_name,
  hostTarget: row.host_target,
  image: row.image,
  network: row.network ?? null,
  controlState: (row.control_state === "awaiting_help" || row.control_state === "human_control"
    ? row.control_state
    : "ready") as Exclude<BotComputerControlState, "detached">,
  pendingTakeover:
    row.takeover_request_id === null || row.takeover_reason === null
      ? null
      : {
          requestId: row.takeover_request_id,
          kind: (["login", "2fa", "captcha", "payment", "other"] as const).includes(
            row.takeover_kind as "login",
          )
            ? (row.takeover_kind as BotComputerPendingTakeover["kind"])
            : "other",
          reason: row.takeover_reason,
          ...(row.takeover_url === null ? {} : { url: row.takeover_url }),
          requestedAt: row.takeover_requested_at ?? row.updated_at,
        },
  takeoverThreadId: row.takeover_thread_id,
  driverThreadId: row.driver_thread_id ?? null,
  continuationQueued: row.continuation_queued !== 0,
  updatedAt: row.updated_at,
});

const HANDOFF_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "replied",
  "failed",
  "timed_out",
  "abandoned",
]);

const handoffFromRow = (row: HandoffRow): StoredHandoff => ({
  id: row.id,
  fromBotId: BotId.make(row.from_bot_id),
  toBotId: BotId.make(row.to_bot_id),
  sourceThreadId: row.source_thread_id,
  targetThreadId: row.target_thread_id,
  runId: row.run_id,
  prompt: row.prompt,
  reply: row.reply,
  error: row.error,
  status: HANDOFF_STATUSES.has(row.status) ? (row.status as HandoffStatus) : "abandoned",
  depth: Number(row.depth),
  createdAt: row.created_at,
  completedAt: row.completed_at,
});

export interface NewBot {
  readonly handle: string;
  readonly name: string;
  readonly rolePrompt: string;
  readonly main: boolean;
  readonly character: StoredBot["character"];
  readonly memoryRoot: string;
  readonly preferredModel?: StoredBot["preferredModel"];
  readonly sealed?: boolean;
  readonly toolAllowlist?: readonly string[] | null;
  readonly dailyTokenCap?: number | null;
  readonly modelPath?: string | null;
  readonly coreScriptUrl?: string | null;
  readonly shape?: string | null;
  readonly color?: string | null;
  readonly characterMode?: boolean | null;
}

const fail = (operation: string) => (cause: unknown) => new BotStoreError({ operation, cause });

export class BotStore extends Context.Service<
  BotStore,
  {
    readonly create: (
      input: NewBot,
    ) => Effect.Effect<StoredBot, BotStoreError | BotHandleTakenError>;
    readonly get: (id: BotId) => Effect.Effect<StoredBot | null, BotStoreError>;
    readonly getByHandle: (handle: string) => Effect.Effect<StoredBot | null, BotStoreError>;
    readonly list: () => Effect.Effect<ReadonlyArray<StoredBot>, BotStoreError>;
    readonly findByThread: (threadId: string) => Effect.Effect<StoredBot | null, BotStoreError>;
    readonly archive: (handle: string) => Effect.Effect<boolean, BotStoreError>;
    /** Connector rows for one bot. Built-in defaults with no row are added when listing. */
    readonly listConnectors: (
      botId: BotId,
    ) => Effect.Effect<ReadonlyArray<BotConnector>, BotStoreError>;
    /** Insert or replace one connector. The row has no token column. */
    readonly saveConnector: (botId: BotId, row: BotConnector) => Effect.Effect<void, BotStoreError>;
    readonly deleteConnector: (botId: BotId, id: string) => Effect.Effect<void, BotStoreError>;
    /** Saves a Stripe refund proposal. Stays `pending`; never executes without human approval. */
    readonly proposeStripeRefund: (
      botId: BotId,
      threadId: string,
      draft: StripeRefundDraft,
    ) => Effect.Effect<{ readonly id: string; readonly status: "pending" }, BotStoreError>;
    /** Saves a draft. The row stays `pending`; this does not send. */
    readonly proposeEmailSend: (
      botId: BotId,
      threadId: string,
      draft: EmailDraft,
    ) => Effect.Effect<ConnectorActionView, BotStoreError>;
    /** Rewrites a pending draft. Does not send, and keeps a reply snapshot already stored. */
    readonly updateEmailDraft: (
      botId: BotId,
      actionId: string,
      draft: EmailDraft,
    ) => Effect.Effect<ConnectorActionView | null, BotStoreError>;
    readonly listEmailActions: (
      botId: BotId,
      threadId: string,
    ) => Effect.Effect<ReadonlyArray<ConnectorActionView>, BotStoreError>;
    /** Moves `pending` to `sending`. Null when the click lost the race or the draft is gone. */
    readonly claimEmailAction: (
      botId: BotId,
      actionId: string,
    ) => Effect.Effect<EmailDraft | null, BotStoreError>;
    /** A failed send goes back to `pending`, with the reason the card shows. */
    readonly releaseEmailAction: (
      botId: BotId,
      actionId: string,
      error: string,
    ) => Effect.Effect<void, BotStoreError>;
    readonly finishEmailAction: (
      botId: BotId,
      actionId: string,
      from: string | null,
    ) => Effect.Effect<ConnectorActionView | null, BotStoreError>;
    readonly declineEmailAction: (
      botId: BotId,
      actionId: string,
    ) => Effect.Effect<boolean, BotStoreError>;
    readonly update: (
      id: BotId,
      patch: Partial<
        Pick<
          StoredBot,
          | "mainThreadId"
          | "projectId"
          | "characterState"
          | "preferredModel"
          | "dailyTokenCap"
          | "modelPath"
          | "main"
          | "voice"
          | "shape"
          | "color"
          | "characterMode"
          | "pet"
        >
      >,
    ) => Effect.Effect<StoredBot | null, BotStoreError>;
    /** Whether any bot, archived ones included, already has `handle`. */
    readonly handleTaken: (handle: string) => Effect.Effect<boolean, BotStoreError>;
    readonly readCursor: (key: string) => Effect.Effect<number, BotStoreError>;
    readonly advanceCursor: (
      key: string,
      sequence: number,
    ) => Effect.Effect<"applied" | "stale", BotStoreError>;
    readonly linkRoutine: (botId: BotId, taskId: string) => Effect.Effect<void, BotStoreError>;
    readonly handoff: (input: {
      readonly fromBotId: BotId;
      readonly toBotId: BotId;
      readonly sourceThreadId: string;
      readonly targetThreadId?: string;
      readonly prompt: string;
      readonly depth: number;
    }) => Effect.Effect<{ readonly id: string }, BotStoreError>;
    /** Records the run the message started, or how the exchange ended. */
    readonly updateHandoff: (
      id: string,
      patch: {
        readonly status?: HandoffStatus;
        readonly runId?: string;
        readonly reply?: string;
        readonly error?: string;
      },
    ) => Effect.Effect<void, BotStoreError>;
    readonly getHandoff: (id: string) => Effect.Effect<StoredHandoff | null, BotStoreError>;
    /** The newest message still waiting on a reply from this thread. */
    readonly pendingHandoffInto: (
      threadId: string,
    ) => Effect.Effect<StoredHandoff | null, BotStoreError>;
    /** Messages a restart cut off can never be answered to their sender. */
    readonly abandonPendingHandoffs: () => Effect.Effect<number, BotStoreError>;
    readonly joinRoom: (roomThreadId: string, botId: BotId) => Effect.Effect<void, BotStoreError>;
    readonly roomBots: (roomThreadId: string) => Effect.Effect<ReadonlyArray<BotId>, BotStoreError>;
    readonly tokensUsedToday: (botId: BotId, day: string) => Effect.Effect<number, BotStoreError>;
    readonly readJsonSetting: (key: string) => Effect.Effect<unknown | null, BotStoreError>;
    readonly writeJsonSetting: (key: string, value: unknown) => Effect.Effect<void, BotStoreError>;
    readonly addTokens: (
      botId: BotId,
      day: string,
      adding: number,
    ) => Effect.Effect<{ readonly ok: boolean; readonly used: number }, BotStoreError>;
    /** The bot's bound computer, if any. */
    readonly computer: (botId: BotId) => Effect.Effect<StoredBotComputer | null, BotStoreError>;
    /** Reverse lookup: which bot a Space is bound to (one Space serves one bot). */
    readonly computerForSpace: (
      spaceId: string,
    ) => Effect.Effect<StoredBotComputer | null, BotStoreError>;
    /** Every binding; startup recovery rebuilds in-memory locks from it. */
    readonly listComputers: () => Effect.Effect<ReadonlyArray<StoredBotComputer>, BotStoreError>;
    /** Create or replace the binding. `pendingTakeover`/`continuationQueued` reset on rebind. */
    readonly bindComputer: (input: {
      readonly botId: BotId;
      readonly spaceId: string;
      readonly spaceName: string;
      readonly hostTarget: string;
      readonly image?: string | null;
      readonly network?: string | null;
    }) => Effect.Effect<void, BotStoreError>;
    /** Detach: removes the binding only; the Space keeps running. */
    readonly unbindComputer: (botId: BotId) => Effect.Effect<void, BotStoreError>;
    readonly setComputerControlState: (
      botId: BotId,
      controlState: Exclude<BotComputerControlState, "detached">,
    ) => Effect.Effect<void, BotStoreError>;
    /**
     * Claims `threadId` as the driver when nobody else holds it. False when
     * another thread already does; the caller reads that thread and refuses.
     */
    readonly claimComputerDriver: (
      botId: BotId,
      threadId: string,
    ) => Effect.Effect<boolean, BotStoreError>;
    /** Sets or clears the driving thread. A rebind also clears it. */
    readonly setComputerDriver: (
      botId: BotId,
      threadId: string | null,
    ) => Effect.Effect<void, BotStoreError>;
    /** Set or clear the pending help request (`null` clears every takeover_* column). */
    readonly setComputerTakeover: (
      botId: BotId,
      pending: BotComputerPendingTakeover | null,
      threadId?: string | null,
    ) => Effect.Effect<void, BotStoreError>;
    /**
     * Atomic CAS `continuation_queued` 0→1. Exactly one caller wins, so a
     * handback can enqueue the resume message once no matter how often retried.
     */
    readonly claimComputerContinuation: (botId: BotId) => Effect.Effect<boolean, BotStoreError>;
    /** A new control episode re-arms the one-shot continuation. */
    readonly resetComputerContinuation: (botId: BotId) => Effect.Effect<void, BotStoreError>;
  }
>()("t3/bots/BotStore") {}

const make = Effect.gen(function* () {
  const sql = yield* BotDatabase.BotDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const nowIso = Effect.fnUntraced(function* () {
    return DateTime.formatIso(yield* DateTime.now);
  });

  const readPayload = (payload: string) =>
    decodeBot(payload).pipe(Effect.mapError(fail("read a bot")));

  const row = Effect.fn("BotStore.row")(function* (
    where: Effect.Effect<ReadonlyArray<{ readonly payload_json?: string }>, BotStoreError>,
  ) {
    const rows = yield* where;
    const payload = rows[0]?.payload_json;
    if (payload === undefined) return null;
    return yield* readPayload(payload);
  });

  const create = Effect.fn("BotStore.create")(function* (input: NewBot) {
    const now = yield* nowIso();
    const id = BotId.make(yield* random.uuidV4());
    const bot: StoredBot = {
      id,
      handle: input.handle,
      name: input.name,
      rolePrompt: input.rolePrompt,
      main: input.main,
      character: input.character,
      preferredModel: input.preferredModel ?? null,
      mainThreadId: null,
      projectId: null,
      memoryRoot: input.memoryRoot,
      sealed: input.sealed ?? false,
      toolAllowlist: input.toolAllowlist ?? null,
      dailyTokenCap: input.dailyTokenCap ?? null,
      modelPath: input.modelPath ?? null,
      coreScriptUrl: input.coreScriptUrl ?? null,
      ...(input.shape == null ? {} : { shape: input.shape }),
      ...(input.color == null ? {} : { color: input.color }),
      ...(input.characterMode == null ? {} : { characterMode: input.characterMode }),
      characterState: "idle",
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };
    yield* sql`
        INSERT INTO bots (id, handle, payload_json, archived_at, created_at, updated_at)
        VALUES (${bot.id}, ${bot.handle}, ${yield* encodeBot(bot).pipe(Effect.mapError(fail("create a bot")))}, NULL, ${now}, ${now})
      `.pipe(
      Effect.mapError((cause) =>
        cause.reason._tag === "UniqueViolation"
          ? new BotHandleTakenError({ handle: bot.handle })
          : fail("create a bot")(cause),
      ),
    );
    return bot;
  });

  const get = Effect.fn("BotStore.get")(function* (id: BotId) {
    return yield* row(
      sql`SELECT payload_json FROM bots WHERE id = ${id}`.pipe(Effect.mapError(fail("read a bot"))),
    );
  });

  const getByHandle = Effect.fn("BotStore.getByHandle")(function* (handle: string) {
    return yield* row(
      sql`SELECT payload_json FROM bots WHERE handle = ${handle} AND archived_at IS NULL`.pipe(
        Effect.mapError(fail("read a bot")),
      ),
    );
  });

  const list = Effect.fn("BotStore.list")(function* () {
    const rows = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM bots WHERE archived_at IS NULL ORDER BY handle
      `.pipe(Effect.mapError(fail("list bots")));
    return yield* Effect.forEach(rows, (entry) => readPayload(entry.payload_json));
  });

  const handleTaken = Effect.fn("BotStore.handleTaken")(function* (handle: string) {
    const rows = yield* sql<{ readonly id: string }>`
        SELECT id FROM bots WHERE handle = ${handle}
      `.pipe(Effect.mapError(fail("read a bot")));
    return rows.length > 0;
  });

  const findByThread = Effect.fn("BotStore.findByThread")(function* (threadId: string) {
    const bots = yield* list();
    return bots.find((bot) => bot.mainThreadId === threadId) ?? null;
  });

  const write = Effect.fn("BotStore.write")(
    function* (next: StoredBot) {
      yield* sql`
        UPDATE bots
        SET payload_json = ${yield* encodeBot(next)},
            updated_at = ${next.updatedAt},
            archived_at = ${next.archivedAt}
        WHERE id = ${next.id}
      `;
    },
    Effect.mapError(fail("update a bot")),
  );

  const update = Effect.fn("BotStore.update")(
    function* (id: BotId, patch: Parameters<BotStore["Service"]["update"]>[1]) {
      const current = yield* get(id);
      if (current === null || current.archivedAt !== null) return null;
      const now = yield* nowIso();
      if (patch.main === true) {
        for (const other of yield* list()) {
          if (other.id !== id && other.main) {
            yield* write({ ...other, main: false, updatedAt: now });
          }
        }
      }
      const next = { ...current, ...patch, updatedAt: now };
      yield* write(next);
      return next;
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(fail("update a bot")(cause)) }),
  );

  const archive = Effect.fn("BotStore.archive")(
    function* (handle: string) {
      const bot = yield* getByHandle(handle);
      if (bot === null) return false;
      const now = yield* nowIso();
      yield* write({ ...bot, main: false, archivedAt: now, updatedAt: now });
      // An archived bot must not hold a computer: its Space frees up for a
      // live bot to reattach instead of answering OwnedElsewhere forever.
      yield* unbindComputer(bot.id);
      yield* sql`DELETE FROM bot_connectors WHERE bot_id = ${bot.id}`;
      if (bot.main) {
        const remaining = yield* list();
        const next = remaining[0];
        if (next !== undefined && !remaining.some((entry) => entry.main)) {
          yield* write({ ...next, main: true, updatedAt: now });
        }
      }
      return true;
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(fail("archive a bot")(cause)) }),
  );

  const readCursor = Effect.fn("BotStore.readCursor")(function* (key: string) {
    const rows = yield* sql<{ readonly last_sequence: number }>`
        SELECT last_sequence FROM bot_router_cursor WHERE key = ${key}
      `.pipe(Effect.mapError(fail("read the router cursor")));
    return Number(rows[0]?.last_sequence ?? 0);
  });

  const advanceCursor = Effect.fn("BotStore.advanceCursor")(function* (
    key: string,
    sequence: number,
  ) {
    const current = yield* readCursor(key);
    if (sequence <= current) return "stale" as const;
    const now = yield* nowIso();
    yield* sql`
        INSERT INTO bot_router_cursor (key, last_sequence, updated_at)
        VALUES (${key}, ${sequence}, ${now})
        ON CONFLICT(key) DO UPDATE SET last_sequence = ${sequence}, updated_at = ${now}
      `.pipe(Effect.mapError(fail("advance the router cursor")));
    return "applied" as const;
  });

  const linkRoutine = Effect.fn("BotStore.linkRoutine")(function* (botId: BotId, taskId: string) {
    const now = yield* nowIso();
    yield* sql`
        INSERT INTO bot_schedule_links (scheduled_task_id, bot_id, updated_at)
        VALUES (${taskId}, ${botId}, ${now})
        ON CONFLICT(scheduled_task_id) DO UPDATE SET bot_id = ${botId}, updated_at = ${now}
      `.pipe(Effect.mapError(fail("link a routine")));
  });

  const handoff = Effect.fn("BotStore.handoff")(function* (input: {
    readonly fromBotId: BotId;
    readonly toBotId: BotId;
    readonly sourceThreadId: string;
    readonly targetThreadId?: string;
    readonly prompt: string;
    readonly depth: number;
  }) {
    if (input.depth > HANDOFF_DEPTH_LIMIT) {
      return yield* new BotStoreError({
        operation: "hand off",
        cause: `depth ${input.depth} is above ${HANDOFF_DEPTH_LIMIT}`,
      });
    }
    const id = yield* random.uuidV4();
    const now = yield* nowIso();
    yield* sql`
        INSERT INTO bot_handoffs (
          id, from_bot_id, to_bot_id, source_thread_id, target_thread_id, prompt, status, depth,
          created_at
        )
        VALUES (
          ${id}, ${input.fromBotId}, ${input.toBotId}, ${input.sourceThreadId},
          ${input.targetThreadId ?? null}, ${input.prompt}, 'pending', ${input.depth}, ${now}
        )
      `.pipe(Effect.mapError(fail("hand off")));
    return { id };
  });

  const getHandoff = Effect.fn("BotStore.getHandoff")(function* (id: string) {
    const rows = yield* sql<HandoffRow>`
        SELECT * FROM bot_handoffs WHERE id = ${id}
      `.pipe(Effect.mapError(fail("read a handoff")));
    const first = rows[0];
    return first === undefined ? null : handoffFromRow(first);
  });

  const updateHandoff = Effect.fn("BotStore.updateHandoff")(function* (
    id: string,
    patch: {
      readonly status?: HandoffStatus;
      readonly runId?: string;
      readonly reply?: string;
      readonly error?: string;
    },
  ) {
    const current = yield* getHandoff(id);
    if (current === null) return;
    const status = patch.status ?? current.status;
    const completedAt = status === "pending" ? null : (current.completedAt ?? (yield* nowIso()));
    yield* sql`
        UPDATE bot_handoffs
        SET status = ${status},
            run_id = ${patch.runId ?? current.runId},
            reply = ${patch.reply ?? current.reply},
            error = ${patch.error ?? current.error},
            completed_at = ${completedAt}
        WHERE id = ${id}
      `.pipe(Effect.mapError(fail("update a handoff")));
  });

  const pendingHandoffInto = Effect.fn("BotStore.pendingHandoffInto")(function* (threadId: string) {
    const rows = yield* sql<HandoffRow>`
        SELECT * FROM bot_handoffs
        WHERE target_thread_id = ${threadId} AND status = 'pending'
        ORDER BY created_at DESC
        LIMIT 1
      `.pipe(Effect.mapError(fail("read a handoff")));
    const first = rows[0];
    return first === undefined ? null : handoffFromRow(first);
  });

  const abandonPendingHandoffs = Effect.fn("BotStore.abandonPendingHandoffs")(function* () {
    const now = yield* nowIso();
    const rows = yield* sql<{ readonly id: string }>`
        UPDATE bot_handoffs
        SET status = 'abandoned', completed_at = ${now}
        WHERE status = 'pending'
        RETURNING id
      `.pipe(Effect.mapError(fail("abandon handoffs")));
    return rows.length;
  });

  const joinRoom = Effect.fn("BotStore.joinRoom")(function* (roomThreadId: string, botId: BotId) {
    yield* sql`
        INSERT OR IGNORE INTO bot_rooms (room_thread_id, bot_id) VALUES (${roomThreadId}, ${botId})
      `.pipe(Effect.mapError(fail("join a room")));
  });

  const roomBots = Effect.fn("BotStore.roomBots")(function* (roomThreadId: string) {
    const rows = yield* sql<{ readonly bot_id: string }>`
        SELECT bot_id FROM bot_rooms WHERE room_thread_id = ${roomThreadId}
      `.pipe(Effect.mapError(fail("list a room")));
    return rows.map((entry) => BotId.make(entry.bot_id));
  });

  const usageKey = (botId: BotId, day: string) => `usage:${botId}:${day}`;

  const tokensUsedToday = Effect.fn("BotStore.tokensUsedToday")(function* (
    botId: BotId,
    day: string,
  ) {
    const rows = yield* sql<{ readonly value_json: string }>`
        SELECT value_json FROM bot_settings WHERE key = ${usageKey(botId, day)}
      `.pipe(Effect.mapError(fail("read token use")));
    const raw = rows[0]?.value_json;
    if (raw === undefined) return 0;
    return yield* decodeCount(raw).pipe(Effect.mapError(fail("decode token use")));
  });

  const readJsonSetting = Effect.fn("BotStore.readJsonSetting")(
    function* (key: string) {
      const rows = yield* sql<{ readonly value_json: string }>`
        SELECT value_json FROM bot_settings WHERE key = ${key}
      `;
      const raw = rows[0]?.value_json;
      if (raw === undefined) return null;
      return yield* decodeUnknown(raw);
    },
    Effect.mapError(fail("read a setting")),
  );

  const writeJsonSetting = Effect.fn("BotStore.writeJsonSetting")(
    function* (key: string, value: unknown) {
      const now = yield* nowIso();
      const encoded = yield* encodeUnknown(value);
      yield* sql`
        INSERT INTO bot_settings (key, value_json, updated_at)
        VALUES (${key}, ${encoded}, ${now})
        ON CONFLICT(key) DO UPDATE SET value_json = ${encoded}, updated_at = ${now}
      `;
    },
    Effect.mapError(fail("write a setting")),
  );

  const addTokens = Effect.fn("BotStore.addTokens")(function* (
    botId: BotId,
    day: string,
    adding: number,
  ) {
    const bot = yield* get(botId);
    const used = yield* tokensUsedToday(botId, day);
    const decision = admitTokens({
      used,
      cap: bot?.dailyTokenCap ?? null,
      adding,
    });
    if (!decision.ok) return { ok: false, used };
    const next = used + adding;
    const now = yield* nowIso();
    const key = usageKey(botId, day);
    const encoded = yield* encodeCount(next).pipe(Effect.mapError(fail("record token use")));
    yield* sql`
        INSERT INTO bot_settings (key, value_json, updated_at)
        VALUES (${key}, ${encoded}, ${now})
        ON CONFLICT(key) DO UPDATE SET value_json = ${encoded}, updated_at = ${now}
      `.pipe(Effect.mapError(fail("record token use")));
    return { ok: true, used: next };
  });

  const computer = Effect.fn("BotStore.computer")(function* (botId: BotId) {
    const rows = yield* sql<BotComputerRow>`
        SELECT * FROM bot_computers WHERE bot_id = ${botId}
      `.pipe(Effect.mapError(fail("read a computer binding")));
    const first = rows[0];
    return first === undefined ? null : computerFromRow(first);
  });

  const computerForSpace = Effect.fn("BotStore.computerForSpace")(function* (spaceId: string) {
    const rows = yield* sql<BotComputerRow>`
        SELECT * FROM bot_computers WHERE space_id = ${spaceId}
      `.pipe(Effect.mapError(fail("read a computer binding")));
    const first = rows[0];
    return first === undefined ? null : computerFromRow(first);
  });

  const listComputers = Effect.fn("BotStore.listComputers")(function* () {
    const rows = yield* sql<BotComputerRow>`SELECT * FROM bot_computers`.pipe(
      Effect.mapError(fail("list computer bindings")),
    );
    return rows.map(computerFromRow);
  });

  const bindComputer = Effect.fn("BotStore.bindComputer")(function* (input: {
    readonly botId: BotId;
    readonly spaceId: string;
    readonly spaceName: string;
    readonly hostTarget: string;
    readonly image?: string | null;
    readonly network?: string | null;
  }) {
    const now = yield* nowIso();
    yield* sql`
        INSERT INTO bot_computers
          (bot_id, space_id, space_name, host_target, image, network, control_state,
           takeover_request_id, takeover_reason, takeover_kind, takeover_url,
           takeover_requested_at, takeover_thread_id, continuation_queued, updated_at)
        VALUES
          (${input.botId}, ${input.spaceId}, ${input.spaceName}, ${input.hostTarget},
           ${input.image ?? null}, ${input.network ?? null}, 'ready',
           NULL, NULL, NULL, NULL, NULL, NULL, 0, ${now})
        ON CONFLICT(bot_id) DO UPDATE SET
          space_id = ${input.spaceId},
          space_name = ${input.spaceName},
          host_target = ${input.hostTarget},
          image = ${input.image ?? null},
          network = ${input.network ?? null},
          control_state = 'ready',
          takeover_request_id = NULL,
          takeover_reason = NULL,
          takeover_kind = NULL,
          takeover_url = NULL,
          takeover_requested_at = NULL,
          takeover_thread_id = NULL,
          driver_thread_id = NULL,
          continuation_queued = 0,
          updated_at = ${now}
      `.pipe(Effect.mapError(fail("bind a computer")));
  });

  const unbindComputer = Effect.fn("BotStore.unbindComputer")(function* (botId: BotId) {
    yield* sql`DELETE FROM bot_computers WHERE bot_id = ${botId}`.pipe(
      Effect.mapError(fail("unbind a computer")),
    );
  });

  const setComputerControlState = Effect.fn("BotStore.setComputerControlState")(function* (
    botId: BotId,
    controlState: Exclude<BotComputerControlState, "detached">,
  ) {
    const now = yield* nowIso();
    yield* sql`
        UPDATE bot_computers SET control_state = ${controlState}, updated_at = ${now}
        WHERE bot_id = ${botId}
      `.pipe(Effect.mapError(fail("update computer state")));
  });

  const claimComputerDriver = Effect.fn("BotStore.claimComputerDriver")(function* (
    botId: BotId,
    threadId: string,
  ) {
    const now = yield* nowIso();
    const rows = yield* sql<{ readonly bot_id: string }>`
        UPDATE bot_computers SET driver_thread_id = ${threadId}, updated_at = ${now}
        WHERE bot_id = ${botId}
          AND (driver_thread_id IS NULL OR driver_thread_id = ${threadId})
        RETURNING bot_id
      `.pipe(Effect.mapError(fail("claim a computer driver")));
    return rows.length > 0;
  });

  const setComputerDriver = Effect.fn("BotStore.setComputerDriver")(function* (
    botId: BotId,
    threadId: string | null,
  ) {
    const now = yield* nowIso();
    yield* sql`
        UPDATE bot_computers SET driver_thread_id = ${threadId}, updated_at = ${now}
        WHERE bot_id = ${botId}
      `.pipe(Effect.mapError(fail("set a computer driver")));
  });

  const setComputerTakeover = Effect.fn("BotStore.setComputerTakeover")(function* (
    botId: BotId,
    pending: BotComputerPendingTakeover | null,
    threadId?: string | null,
  ) {
    const now = yield* nowIso();
    yield* sql`
        UPDATE bot_computers SET
          takeover_request_id = ${pending?.requestId ?? null},
          takeover_reason = ${pending?.reason ?? null},
          takeover_kind = ${pending?.kind ?? null},
          takeover_url = ${pending?.url ?? null},
          takeover_requested_at = ${pending?.requestedAt ?? null},
          takeover_thread_id = ${threadId ?? null},
          updated_at = ${now}
        WHERE bot_id = ${botId}
      `.pipe(Effect.mapError(fail("update a computer takeover")));
  });

  const claimComputerContinuation = Effect.fn("BotStore.claimComputerContinuation")(function* (
    botId: BotId,
  ) {
    const rows = yield* sql<{ readonly bot_id: string }>`
        UPDATE bot_computers SET continuation_queued = 1
        WHERE bot_id = ${botId} AND continuation_queued = 0
        RETURNING bot_id
      `.pipe(Effect.mapError(fail("queue a computer continuation")));
    return rows.length > 0;
  });

  const resetComputerContinuation = Effect.fn("BotStore.resetComputerContinuation")(function* (
    botId: BotId,
  ) {
    yield* sql`
        UPDATE bot_computers SET continuation_queued = 0 WHERE bot_id = ${botId}
      `.pipe(Effect.mapError(fail("rearm a computer continuation")));
  });

  const listConnectors = Effect.fn("BotStore.listConnectors")(function* (botId: BotId) {
    const rows = yield* sql<{
      readonly id: string;
      readonly name: string;
      readonly description: string;
      readonly kind: string;
      readonly connected: number;
      readonly config_json: string | null;
    }>`
        SELECT id, name, description, kind, connected, config_json
        FROM bot_connectors
        WHERE bot_id = ${botId}
        ORDER BY id
      `.pipe(Effect.mapError(fail("list connectors")));
    return rows.flatMap((row): BotConnector[] => {
      if (row.kind !== "builtin" && row.kind !== "custom") return [];
      let config: Record<string, unknown> | null = null;
      if (row.config_json !== null && row.config_json !== "") {
        try {
          const parsed = JSON.parse(row.config_json);
          if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
            config = parsed as Record<string, unknown>;
          }
        } catch {}
      }
      const transport =
        config?.transport === "mcp-http" ||
        config?.transport === "http-api" ||
        config?.transport === "stdio"
          ? config.transport
          : undefined;
      return [
        {
          id: row.id,
          name: row.name,
          description: row.description,
          kind: row.kind,
          connected: Number(row.connected) !== 0,
          ...(transport !== undefined ? { transport } : {}),
          ...(typeof config?.endpointUrl === "string" ? { endpointUrl: config.endpointUrl } : {}),
          ...(typeof config?.command === "string" ? { command: config.command } : {}),
          ...(typeof config?.headerName === "string" ? { headerName: config.headerName } : {}),
          ...(typeof config?.hasSecret === "boolean" ? { hasSecret: config.hasSecret } : {}),
        },
      ];
    });
  });

  const ACTION_STATUSES = new Set(["pending", "sending", "sent", "declined"]);

  interface ActionRow {
    readonly id: string;
    readonly thread_id: string;
    readonly connector: string;
    readonly action: string;
    readonly status: string;
    readonly payload_json: string;
    readonly error: string | null;
    readonly from_address: string | null;
    readonly sent_at: string | null;
    readonly created_at: string;
  }

  const presentAction = (row: ActionRow): ConnectorActionView | null => {
    if (row.connector !== "email" || row.action !== "send" || !ACTION_STATUSES.has(row.status)) {
      return null;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      return null;
    }
    const draft = parseEmailDraft(payload);
    if (!draft.ok) return null;
    return {
      id: row.id,
      status: row.status as ConnectorActionView["status"],
      connector: "email",
      action: "send",
      to: [...draft.draft.to],
      cc: [...draft.draft.cc],
      subject: draft.draft.subject,
      body: draft.draft.body,
      error: row.error,
      from: row.from_address,
      sentAt: row.sent_at,
      createdAt: row.created_at,
      reply: parseEmailReply(payload),
    };
  };

  const emailPayload = (draft: EmailDraft, reply: ConnectorActionView["reply"]) =>
    encodeUnknown({
      to: draft.to,
      cc: draft.cc,
      subject: draft.subject,
      body: draft.body,
      ...(reply === null ? {} : { reply }),
    });

  const readAction = Effect.fn("BotStore.readAction")(function* (botId: BotId, actionId: string) {
    const rows = yield* sql<ActionRow>`
        SELECT id, thread_id, connector, action, status, payload_json, error, from_address, sent_at, created_at
        FROM bot_connector_actions
        WHERE id = ${actionId} AND bot_id = ${botId}
      `.pipe(Effect.mapError(fail("read an email draft")));
    return rows[0] ?? null;
  });

  const proposeEmailSend = Effect.fn("BotStore.proposeEmailSend")(function* (
    botId: BotId,
    threadId: string,
    draft: EmailDraft,
  ) {
    const id = yield* random.uuidV4();
    const now = yield* nowIso();
    const payload = yield* emailPayload(draft, draft.reply ?? null).pipe(
      Effect.mapError((cause) => fail("save an email draft")(cause)),
    );
    yield* sql`
        INSERT INTO bot_connector_actions (
          id, bot_id, thread_id, connector, action, status, payload_json, error, from_address, sent_at, created_at
        )
        VALUES (
          ${id}, ${botId}, ${threadId}, 'email', 'send', 'pending', ${payload},
          NULL, NULL, NULL, ${now}
        )
      `.pipe(Effect.mapError(fail("save an email draft")));
    const row = yield* readAction(botId, id);
    const presented = row === null ? null : presentAction(row);
    if (presented === null) {
      return yield* fail("save an email draft")(new Error("The draft was not saved."));
    }
    return presented;
  });

  const listEmailActions = Effect.fn("BotStore.listEmailActions")(function* (
    botId: BotId,
    threadId: string,
  ) {
    // Twenty cards. Declined rows never take a slot. A draft still waiting
    // outranks sent history, or the oldest receipts would hide it. The query
    // keeps the newest winners; the chat reads them oldest-first, id breaking ties.
    const rows = yield* sql<ActionRow>`
        SELECT id, thread_id, connector, action, status, payload_json, error, from_address, sent_at, created_at
        FROM bot_connector_actions
        WHERE bot_id = ${botId}
          AND thread_id = ${threadId}
          AND connector = 'email'
          AND action = 'send'
          AND status IN ('pending', 'sending', 'sent')
        ORDER BY
          CASE WHEN status IN ('pending', 'sending') THEN 0 ELSE 1 END,
          created_at DESC,
          id DESC
        LIMIT 20
      `.pipe(Effect.mapError(fail("list email drafts")));
    const ordered = [...rows].sort((left, right) => {
      if (left.created_at !== right.created_at) {
        return left.created_at < right.created_at ? -1 : 1;
      }
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });
    return ordered.flatMap((row) => {
      const presented = presentAction(row);
      return presented === null || presented.status === "declined" ? [] : [presented];
    });
  });

  const claimEmailAction = Effect.fn("BotStore.claimEmailAction")(
    function* (botId: BotId, actionId: string) {
      const row = yield* readAction(botId, actionId);
      const draft = row === null ? null : presentAction(row);
      if (row === null || draft === null || row.status !== "pending") return null;
      yield* sql`
          UPDATE bot_connector_actions
          SET status = 'sending', error = NULL
          WHERE id = ${actionId} AND bot_id = ${botId} AND status = 'pending'
        `.pipe(Effect.mapError(fail("claim an email draft")));
      const claimed = yield* readAction(botId, actionId);
      if (claimed?.status !== "sending") return null;
      return {
        to: draft.to,
        cc: draft.cc,
        subject: draft.subject,
        body: draft.body,
        reply: draft.reply,
      };
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(fail("claim an email draft")(cause)) }),
  );

  const updateEmailDraft = Effect.fn("BotStore.updateEmailDraft")(function* (
    botId: BotId,
    actionId: string,
    draft: EmailDraft,
  ) {
    const row = yield* readAction(botId, actionId);
    const existing = row === null ? null : presentAction(row);
    if (row === null || existing === null || row.status !== "pending") return null;
    const payload = yield* emailPayload(draft, existing.reply).pipe(
      Effect.mapError((cause) => fail("update an email draft")(cause)),
    );
    yield* sql`
        UPDATE bot_connector_actions
        SET payload_json = ${payload}, error = NULL
        WHERE id = ${actionId} AND bot_id = ${botId} AND status = 'pending'
      `.pipe(Effect.mapError(fail("update an email draft")));
    const updated = yield* readAction(botId, actionId);
    const presented = updated === null ? null : presentAction(updated);
    return presented === null || presented.status !== "pending" ? null : presented;
  });

  const releaseEmailAction = Effect.fn("BotStore.releaseEmailAction")(function* (
    botId: BotId,
    actionId: string,
    error: string,
  ) {
    yield* sql`
        UPDATE bot_connector_actions
        SET status = 'pending', error = ${error.slice(0, 500)}
        WHERE id = ${actionId} AND bot_id = ${botId} AND status = 'sending'
      `.pipe(Effect.mapError(fail("return an email draft")));
  });

  const finishEmailAction = Effect.fn("BotStore.finishEmailAction")(function* (
    botId: BotId,
    actionId: string,
    from: string | null,
  ) {
    const now = yield* nowIso();
    yield* sql`
        UPDATE bot_connector_actions
        SET status = 'sent', error = NULL, from_address = ${from}, sent_at = ${now}
        WHERE id = ${actionId} AND bot_id = ${botId} AND status = 'sending'
      `.pipe(Effect.mapError(fail("record a sent email")));
    const row = yield* readAction(botId, actionId);
    return row === null ? null : presentAction(row);
  });

  const declineEmailAction = Effect.fn("BotStore.declineEmailAction")(function* (
    botId: BotId,
    actionId: string,
  ) {
    const row = yield* readAction(botId, actionId);
    if (row === null || row.status !== "pending") return false;
    yield* sql`
        UPDATE bot_connector_actions
        SET status = 'declined'
        WHERE id = ${actionId} AND bot_id = ${botId} AND status = 'pending'
      `.pipe(Effect.mapError(fail("decline an email draft")));
    return true;
  });

  const saveConnector = Effect.fn("BotStore.saveConnector")(function* (
    botId: BotId,
    row: BotConnector,
  ) {
    const connected = row.connected ? 1 : 0;
    const configPayload =
      row.kind === "custom"
        ? yield* encodeUnknown({
            ...(row.transport !== undefined && row.transport !== null
              ? { transport: row.transport }
              : {}),
            ...(row.endpointUrl !== undefined && row.endpointUrl !== null
              ? { endpointUrl: row.endpointUrl }
              : {}),
            ...(row.command !== undefined && row.command !== null ? { command: row.command } : {}),
            ...(row.headerName !== undefined && row.headerName !== null
              ? { headerName: row.headerName }
              : {}),
            ...(row.hasSecret !== undefined ? { hasSecret: row.hasSecret } : {}),
          }).pipe(Effect.mapError(fail("encode connector config")))
        : null;
    yield* sql`
        INSERT INTO bot_connectors (bot_id, id, name, description, kind, connected, config_json)
        VALUES (${botId}, ${row.id}, ${row.name}, ${row.description}, ${row.kind}, ${connected}, ${configPayload})
        ON CONFLICT(bot_id, id) DO UPDATE SET
          name = ${row.name},
          description = ${row.description},
          kind = ${row.kind},
          connected = ${connected},
          config_json = ${configPayload}
      `.pipe(Effect.mapError(fail("save a connector")));
  });

  const deleteConnector = Effect.fn("BotStore.deleteConnector")(function* (
    botId: BotId,
    id: string,
  ) {
    yield* sql`
        DELETE FROM bot_connectors WHERE bot_id = ${botId} AND id = ${id}
      `.pipe(Effect.mapError(fail("delete a connector")));
  });

  const proposeStripeRefund = Effect.fn("BotStore.proposeStripeRefund")(function* (
    botId: BotId,
    threadId: string,
    draft: StripeRefundDraft,
  ) {
    const id = yield* random.uuidV4();
    const now = yield* nowIso();
    const payload = yield* encodeUnknown({
      chargeId: draft.chargeId,
      amountCents: draft.amountCents,
      reason: draft.reason,
    }).pipe(Effect.mapError((cause) => fail("save a stripe refund proposal")(cause)));
    yield* sql`
        INSERT INTO bot_connector_actions (
          id, bot_id, thread_id, connector, action, status, payload_json, error, from_address, sent_at, created_at
        )
        VALUES (
          ${id}, ${botId}, ${threadId}, 'stripe', 'refund', 'pending', ${payload},
          NULL, NULL, NULL, ${now}
        )
      `.pipe(Effect.mapError(fail("save a stripe refund proposal")));
    return { id, status: "pending" as const };
  });

  return BotStore.of({
    create,
    get,
    getByHandle,
    list,
    findByThread,
    archive,
    update,
    handleTaken,
    readCursor,
    advanceCursor,
    linkRoutine,
    handoff,
    updateHandoff,
    getHandoff,
    pendingHandoffInto,
    abandonPendingHandoffs,
    joinRoom,
    roomBots,
    tokensUsedToday,
    readJsonSetting,
    writeJsonSetting,
    addTokens,
    computer,
    computerForSpace,
    listComputers,
    bindComputer,
    unbindComputer,
    setComputerControlState,
    claimComputerDriver,
    setComputerDriver,
    setComputerTakeover,
    claimComputerContinuation,
    resetComputerContinuation,
    listConnectors,
    saveConnector,
    deleteConnector,
    proposeStripeRefund,
    proposeEmailSend,
    updateEmailDraft,
    listEmailActions,
    claimEmailAction,
    releaseEmailAction,
    finishEmailAction,
    declineEmailAction,
  });
});

export const layer = Layer.effect(BotStore, make).pipe(Layer.provide(SecureRandom.layerWebCrypto));
