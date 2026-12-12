import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { builtinConnectorRow, presentConnectors } from "@t3tools/bots/connectors";
import { hatchRoutineId } from "@t3tools/bots/hatch";
import { mentionedHandles } from "@t3tools/bots/mentions";
import { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as BotDatabase from "./BotDatabase.ts";
import * as BotMemory from "./BotMemory.ts";
import { noteSignal } from "./BotRouter.ts";
import * as BotStore from "./BotStore.ts";
import * as BotTurnContext from "./BotTurnContext.ts";
import { lumiRolePrompt } from "./mainBot.ts";

const storeLayer = BotStore.layer.pipe(Layer.provideMerge(BotDatabase.layerAt(":memory:")));
const layerTest = Layer.mergeAll(
  storeLayer,
  BotMemory.layer,
  BotTurnContext.layer.pipe(Layer.provide(Layer.mergeAll(storeLayer, BotMemory.layer))),
).pipe(Layer.provideMerge(NodeServices.layer));

describe("bot store", () => {
  it.layer(layerTest)("store", (it) => {
    it.effect("adds concise work guidance once to existing and newly created bot threads", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-context-" });
        const store = yield* BotStore.BotStore;
        const context = yield* BotTurnContext.BotTurnContext;
        const existingThreadId = ThreadId.make("existing-bot-thread");
        const existingBot = yield* store.create({
          handle: "existing",
          name: "Existing",
          rolePrompt: "Use a calm tone.",
          main: false,
          character: "lumi",
          memoryRoot: path.join(root, "existing"),
        });
        yield* store.update(existingBot.id, { mainThreadId: existingThreadId });
        const newBot = yield* store.create({
          handle: "new-bot",
          name: "New Bot",
          rolePrompt: "Use a direct tone.",
          main: false,
          character: "kai",
          memoryRoot: path.join(root, "new-bot"),
        });

        const existing = yield* context.entriesFor({ id: existingThreadId });
        const created = yield* context.entriesFor({
          id: ThreadId.make("new-bot-thread"),
          managedByBotId: newBot.id,
        });
        const ordinary = yield* context.entriesFor({ id: ThreadId.make("ordinary-v2-thread") });

        for (const [entries, rolePrompt] of [
          [existing, existingBot.rolePrompt],
          [created, newBot.rolePrompt],
        ] as const) {
          const prompt = entries.map((entry) => entry.text).join("\n\n");
          assert.include(prompt, rolePrompt);
          assert.lengthOf(prompt.match(/Do routine work silently\./gu) ?? [], 1);
          assert.include(
            prompt,
            "End requested work with the outcome and any action I need to take.",
          );
          assert.include(prompt, "You cannot send it.");
        }
        assert.deepEqual(ordinary, []);
      }),
    );

    it.effect("keeps bots, memory, hatch links, handoff depth, rooms, caps, and the cursor", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bots-" });
        const store = yield* BotStore.BotStore;
        const memory = yield* BotMemory.BotMemory;
        const lumi = yield* store.create({
          handle: "lumi",
          name: "Lumi",
          rolePrompt: lumiRolePrompt,
          main: true,
          character: "lumi",
          memoryRoot: path.join(root, "lumi"),
          dailyTokenCap: 20,
        });
        const kai = yield* store.create({
          handle: "kai",
          name: "Kai",
          rolePrompt: "Calm senior.",
          main: false,
          character: "kai",
          memoryRoot: path.join(root, "kai"),
          sealed: true,
          toolAllowlist: ["memory_read"],
        });
        yield* memory.write(lumi, "IDENTITY.md", lumiRolePrompt);
        yield* memory.write(lumi, "MEMORY.md", "- one\n");
        const invalid = yield* memory.read(lumi, "../secret").pipe(Effect.flip);
        assert.strictEqual(invalid.reason, "invalid");
        const context = yield* BotTurnContext.BotTurnContext;
        const entries = yield* context.entriesFor({
          id: "thread-1" as never,
          managedByBotId: lumi.id,
        });
        assert.strictEqual(entries.length, 1);
        assert.isTrue(entries[0]?.text.includes("Lumi"));
        // Bots delegate through T3 and reach each other with message_bot.
        assert.include(entries[0]?.text, "use T3's `delegate_task`");
        assert.include(entries[0]?.text, "use `message_bot`");
        assert.include(entries[0]?.text, "Kai (@kai)");
        yield* store.linkRoutine(lumi.id, hatchRoutineId(lumi.id, "morning"));
        assert.strictEqual((yield* store.addTokens(lumi.id, "2026-11-29", 15)).ok, true);
        assert.strictEqual((yield* store.addTokens(lumi.id, "2026-11-29", 10)).ok, false);
        assert.strictEqual(
          yield* store
            .handoff({
              fromBotId: lumi.id,
              toBotId: kai.id,
              sourceThreadId: "thread-1",
              prompt: "Look at the failing test.",
              depth: 1,
            })
            .pipe(Effect.map((result) => result.id.length > 0)),
          true,
        );
        const deep = yield* store
          .handoff({
            fromBotId: lumi.id,
            toBotId: kai.id,
            sourceThreadId: "thread-1",
            prompt: "Again.",
            depth: 4,
          })
          .pipe(Effect.flip);
        assert.strictEqual(deep._tag, "BotStoreError");
        yield* store.joinRoom("room-1", lumi.id);
        yield* store.joinRoom("room-1", kai.id);
        assert.strictEqual((yield* store.roomBots("room-1")).length, 2);
        assert.deepStrictEqual(mentionedHandles("ping @kai about @lumi"), ["kai", "lumi"]);
        assert.strictEqual(
          yield* noteSignal({ botId: lumi.id, sequence: 2, signal: "turn" }),
          "applied",
        );
        assert.strictEqual(
          yield* noteSignal({ botId: lumi.id, sequence: 2, signal: "idle" }),
          "stale",
        );
        assert.strictEqual((yield* store.get(lumi.id))?.characterState, "thinking");
        const overflow = Array.from(
          { length: 80 },
          (_, index) => `- note ${index} ${"x".repeat(80)}`,
        ).join("\n");
        yield* memory.write(lumi, "MEMORY.md", `${overflow}\n`);
        const tidy = yield* memory.tidy(lumi);
        assert.isTrue(tidy.moved > 0);
        const threadId = ThreadId.make("lumi-chat");
        yield* store.update(lumi.id, { mainThreadId: threadId });
        assert.isTrue(yield* store.archive(lumi.handle));
        const archived = yield* store.get(lumi.id);
        assert.ok(archived?.archivedAt);
        assert.strictEqual(archived?.mainThreadId, threadId);
        assert.strictEqual(yield* store.update(lumi.id, { characterState: "idle" }), null);
        assert.isTrue((yield* memory.read(lumi, "topics/memory-archive.md"))?.includes("- note"));
      }),
    );

    it.effect("stores a connector flag without a token and drops it when the bot is archived", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const store = yield* BotStore.BotStore;
        const bot = yield* store.create({
          handle: "nova",
          name: "Nova",
          rolePrompt: "Be brief.",
          main: false,
          character: "custom",
          memoryRoot: path.join("/tmp", "nova"),
        });
        assert.deepStrictEqual(
          presentConnectors(yield* store.listConnectors(bot.id))
            .filter((connector) => connector.connected)
            .map((connector) => connector.id),
          [],
        );
        yield* store.saveConnector(bot.id, builtinConnectorRow("stripe", true));
        yield* store.saveConnector(bot.id, {
          id: "notion",
          name: "Notion",
          description: "Notes",
          kind: "custom",
          connected: true,
        });
        const listed = presentConnectors(yield* store.listConnectors(bot.id));
        // Built-in connectors never show connected from a stored boolean row; only verified secret-store status connects them.
        assert.strictEqual(listed.find((connector) => connector.id === "stripe")?.connected, false);
        assert.strictEqual(listed.find((connector) => connector.id === "email")?.connected, false);
        const verified = presentConnectors(yield* store.listConnectors(bot.id), {
          stripe: { connected: true, account: "Test" },
        });
        assert.strictEqual(
          verified.find((connector) => connector.id === "stripe")?.connected,
          true,
        );
        assert.deepStrictEqual(
          listed.find((connector) => connector.id === "notion"),
          {
            id: "notion",
            name: "Notion",
            description: "Notes",
            kind: "custom",
            connected: true,
          },
        );
        assert.isTrue(yield* store.archive(bot.handle));
        assert.deepStrictEqual(yield* store.listConnectors(bot.id), []);
      }),
    );

    it.effect(
      "shows an old pending draft and a new one when declined and sent history exceed the list",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sql = yield* BotDatabase.BotDatabase;
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-action-list-" });
          const store = yield* BotStore.BotStore;
          const bot = yield* store.create({
            handle: "action-list",
            name: "Action List",
            rolePrompt: "Be brief.",
            main: false,
            character: "custom",
            memoryRoot: path.join(root, "action-list"),
          });
          const other = yield* store.create({
            handle: "action-other",
            name: "Action Other",
            rolePrompt: "Be brief.",
            main: false,
            character: "custom",
            memoryRoot: path.join(root, "action-other"),
          });
          const thread = "thread-mail";
          const draft = {
            to: ["ada@example.com"],
            cc: [] as Array<string>,
            subject: "Hello",
            body: "Body",
          };
          const propose = (subject: string, threadId: string, owner: typeof bot = bot) =>
            store.proposeEmailSend(owner.id, threadId, { ...draft, subject });
          const declined = [];
          for (let index = 0; index < 20; index += 1) {
            declined.push(yield* propose(`declined-${index}`, thread));
          }
          const oldPending = yield* propose("old-pending", thread);
          const sent = [];
          for (let index = 0; index < 20; index += 1) {
            sent.push(yield* propose(`sent-${index}`, thread));
          }
          const fresh = yield* propose("new-draft", thread);
          const otherThread = yield* propose("other-thread", "thread-elsewhere");
          const otherBot = yield* propose("other-bot", thread, other);
          const stamp = (id: string, status: string, createdAt: string) =>
            sql`
              UPDATE bot_connector_actions
              SET status = ${status}, created_at = ${createdAt}
              WHERE id = ${id}
            `;
          for (let index = 0; index < declined.length; index += 1) {
            const row = declined[index];
            assert.ok(row);
            yield* stamp(
              row.id,
              "declined",
              `2020-01-01T00:00:${String(index).padStart(2, "0")}.000Z`,
            );
          }
          yield* stamp(oldPending.id, "pending", "2020-06-01T00:00:00.000Z");
          for (let index = 0; index < sent.length; index += 1) {
            const row = sent[index];
            assert.ok(row);
            yield* stamp(row.id, "sent", `2024-01-01T00:00:${String(index).padStart(2, "0")}.000Z`);
          }
          const tiedEarly = sent[18];
          const tiedLate = sent[19];
          assert.ok(tiedEarly);
          assert.ok(tiedLate);
          yield* stamp(tiedEarly.id, "sent", "2024-02-01T00:00:00.000Z");
          yield* stamp(tiedLate.id, "sent", "2024-02-01T00:00:00.000Z");
          yield* stamp(fresh.id, "pending", "2026-12-11T00:00:00.000Z");
          yield* stamp(otherThread.id, "pending", "2026-12-11T00:00:01.000Z");
          yield* stamp(otherBot.id, "pending", "2026-12-11T00:00:02.000Z");

          const listed = yield* store.listEmailActions(bot.id, thread);
          assert.strictEqual(listed.length, 20);
          assert.strictEqual(
            listed.some((action) => action.status === "declined"),
            false,
          );
          assert.strictEqual(listed[0]?.id, oldPending.id);
          assert.strictEqual(listed[0]?.status, "pending");
          assert.strictEqual(listed.at(-1)?.id, fresh.id);
          assert.strictEqual(listed.at(-1)?.subject, "new-draft");
          const dropped = sent.slice(0, 2);
          for (const row of dropped) {
            assert.strictEqual(
              listed.some((action) => action.id === row.id),
              false,
            );
          }
          const tied = listed.filter(
            (action) => action.id === tiedEarly.id || action.id === tiedLate.id,
          );
          assert.deepStrictEqual(
            tied.map((action) => action.id),
            [tiedEarly.id, tiedLate.id].sort((left, right) => (left < right ? -1 : 1)),
          );
          for (let index = 1; index < listed.length; index += 1) {
            const previous = listed[index - 1];
            const next = listed[index];
            if (previous === undefined || next === undefined) continue;
            assert.ok(
              previous.createdAt < next.createdAt ||
                (previous.createdAt === next.createdAt && previous.id <= next.id),
            );
          }
          assert.deepStrictEqual(
            (yield* store.listEmailActions(bot.id, "thread-elsewhere")).map((action) => action.id),
            [otherThread.id],
          );
          assert.deepStrictEqual(
            (yield* store.listEmailActions(other.id, thread)).map((action) => action.id),
            [otherBot.id],
          );
        }),
    );
  });

  it.effect("creates the bots directory before opening sqlite", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bots-db-" });
      const filename = path.join(root, "nested", "bots.sqlite");
      const created = yield* Effect.gen(function* () {
        const store = yield* BotStore.BotStore;
        return yield* store.create({
          handle: "lumi",
          name: "Lumi",
          rolePrompt: lumiRolePrompt,
          main: true,
          character: "lumi",
          memoryRoot: path.join(root, "lumi"),
        });
      }).pipe(Effect.provide(BotStore.layer.pipe(Layer.provide(BotDatabase.layerAt(filename)))));
      assert.strictEqual(created.handle, "lumi");
      assert.strictEqual(yield* fs.exists(filename), true);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
