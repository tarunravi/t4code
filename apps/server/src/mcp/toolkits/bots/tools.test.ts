import { assert, describe, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { McpSchema, type Tool } from "effect/ai";

import { advertisedJsonSchema } from "../../advertisedJsonSchema.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { OrchestratorToolkit } from "../orchestrator/tools.ts";
import { BotsToolkit } from "./tools.ts";

const scope = (thread: "bot" | "normal" | "outside"): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment"),
  capabilities: new Set<McpInvocationContext.McpCapability>([
    "orchestration",
    ...(thread === "bot" ? (["bot"] as const) : []),
  ]),
  issuedAt: 0,
  requestNamespace: "test",
  thread:
    thread === "outside"
      ? undefined
      : {
          threadId: ThreadId.make(`${thread}-thread`),
          providerSessionId: "session",
          providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        },
  client: undefined,
});

/** Whether a tool is listed to the caller `scope` describes, as `/mcp` decides per request. */
const listed = (tool: Tool.Any, caller: McpInvocationContext.McpInvocationScope) =>
  Effect.sync(() => {
    const enabledWhen = Context.getOrUndefined(tool.annotations, McpSchema.EnabledWhen);
    return enabledWhen === undefined || enabledWhen({} as never);
  }).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, caller));

describe("bot thread tools", () => {
  it("validates create-bot parameters at the MCP boundary", () => {
    const create = BotsToolkit.tools.t3_bot_create;
    const connectorsField = JSON.stringify(advertisedJsonSchema(create));
    assert.strictEqual(connectorsField.includes("connectors to enable"), false);
    assert.match(connectorsField, /does not connect or enable/);
    const decode = Schema.decodeUnknownExit(create.parametersSchema);
    assert.isTrue(Exit.isSuccess(decode({ name: "Scout", character: "kai", characterMode: true })));
    assert.isTrue(Exit.isFailure(decode({ name: "Scout", character: "unknown" })));
    assert.isTrue(Exit.isFailure(decode({ name: "Scout", characterMode: "true" })));
    assert.isTrue(Exit.isFailure(decode({ name: "" })));
    const add = Schema.decodeUnknownExit(BotsToolkit.tools.t3_bot_add_connector.parametersSchema);
    assert.isTrue(Exit.isSuccess(add({ bot: "kai", name: "Notion", description: "Notes" })));
    assert.isTrue(Exit.isFailure(add({ bot: "kai", name: "" })));
    const withToken = add({ bot: "kai", name: "Notion", token: "sk_live_x" });
    assert.isTrue(Exit.isSuccess(withToken));
    if (Exit.isSuccess(withToken)) assert.strictEqual("token" in withToken.value, false);
    const connect = Schema.decodeUnknownExit(BotsToolkit.tools.email_connect.parametersSchema);
    assert.isTrue(Exit.isSuccess(connect({ bot: "wren" })));
    assert.isTrue(Exit.isSuccess(connect({})));
    const withFrom = connect({ bot: "wren", from: "ada@example.com" });
    assert.isTrue(Exit.isSuccess(withFrom));
    if (Exit.isSuccess(withFrom)) assert.strictEqual("from" in withFrom.value, false);
  });

  it.effect(
    "a bot's thread lists message_bot and delegate_task; others never see message_bot",
    () =>
      Effect.gen(function* () {
        const messageBot = BotsToolkit.tools.message_bot;
        const createBot = BotsToolkit.tools.t3_bot_create;
        const delegateTask = OrchestratorToolkit.tools.delegate_task;
        assert.isTrue(yield* listed(messageBot, scope("bot")));
        assert.isTrue(yield* listed(createBot, scope("bot")));
        assert.isTrue(yield* listed(delegateTask, scope("bot")));
        assert.isFalse(yield* listed(messageBot, scope("normal")));
        assert.isTrue(yield* listed(delegateTask, scope("normal")));
        assert.isFalse(yield* listed(messageBot, scope("outside")));
      }),
  );
});
