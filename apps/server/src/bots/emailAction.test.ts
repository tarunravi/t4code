import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";

import * as BotDatabase from "./BotDatabase.ts";
import { commitEmailAction } from "./emailAction.ts";
import * as BotStore from "./BotStore.ts";

const layerTest = BotStore.layer.pipe(
  Layer.provide(BotDatabase.layerAt(":memory:")),
  Layer.provideMerge(NodeServices.layer),
);

const draft = {
  to: ["vanessa.ortiz@sedgwick.com"],
  cc: [],
  subject: "Re: claim",
  body: "Following up.",
};

describe("email send gate", () => {
  it.layer(layerTest)("commit", (it) => {
    it.effect("sends only the claimed draft, and a second click does not send again", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-email-gate-" });
        const store = yield* BotStore.BotStore;
        const sends = yield* Ref.make(0);
        const bot = yield* store.create({
          handle: "grok",
          name: "Grok",
          rolePrompt: "Help.",
          main: false,
          character: "custom",
          memoryRoot: path.join(root, "grok"),
        });
        const proposed = yield* store.proposeEmailSend(bot.id, "thread-1", draft);
        assert.strictEqual(proposed.status, "pending");

        const deliver = () =>
          Ref.update(sends, (count) => count + 1).pipe(Effect.as({ from: "tarunvravi@gmail.com" }));
        const first = yield* commitEmailAction(bot.id, proposed.id, deliver);
        assert.strictEqual(first.ok, true);
        if (!first.ok) return;
        assert.strictEqual(first.action.status, "sent");
        assert.strictEqual(first.action.from, "tarunvravi@gmail.com");

        const second = yield* commitEmailAction(bot.id, proposed.id, deliver);
        assert.strictEqual(second.ok, false);
        assert.strictEqual(yield* Ref.get(sends), 1);

        const failed = yield* store.proposeEmailSend(bot.id, "thread-1", draft);
        const refused = yield* commitEmailAction(bot.id, failed.id, () =>
          Effect.fail("Gmail isn't connected. Connect it, then click Send email."),
        );
        assert.strictEqual(refused.ok, false);
        const still = yield* store.listEmailActions(bot.id, "thread-1");
        assert.strictEqual(still.find((action) => action.id === failed.id)?.status, "pending");
        assert.include(
          still.find((action) => action.id === failed.id)?.error ?? "",
          "isn't connected",
        );
      }),
    );
  });
});
