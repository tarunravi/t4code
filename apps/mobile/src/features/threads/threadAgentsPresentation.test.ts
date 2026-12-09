import { describe, expect, it } from "vite-plus/test";
import {
  deriveWorkflowGroups,
  projectedSubagentsToRuntime,
} from "@t3tools/client-runtime/state/subagentRuntime";
import {
  NodeId,
  ProviderDriverKind,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
  type OrchestrationV2SubagentWorkflow,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  resolveSubagentRowPresentation,
  subagentForPendingTask,
  workflowRail,
} from "./threadAgentsPresentation";

const base = {
  title: null,
  prompt: "Audit the timestamps",
  status: "running" as const,
  result: null,
  childThreadId: "thread-child" as never,
};

describe("resolveSubagentRowPresentation", () => {
  it("leads with the result once the agent has settled", () => {
    const row = resolveSubagentRowPresentation({
      ...base,
      status: "completed",
      progress: "Reading files",
      result: "Found two\n  problems",
    });

    expect(row.detail).toBe("Found two problems");
    expect(row.tone).toBe("completed");
    expect(row.statusLabel).toBe("Completed");
  });
});

type WorkflowAgent = OrchestrationV2SubagentWorkflow["agents"][number];

const workflowRailOf = (
  agents: ReadonlyArray<WorkflowAgent>,
  status: "running" | "completed" = "running",
) =>
  workflowRail(
    deriveWorkflowGroups(
      projectedSubagentsToRuntime([
        {
          id: "workflow",
          title: "Mobile Stop review",
          prompt: "",
          model: null,
          status,
          result: null,
          startedAt: DateTime.makeUnsafe("2026-08-01T10:00:00.000Z"),
          completedAt: null,
          updatedAt: DateTime.makeUnsafe("2026-08-01T10:00:05.000Z"),
          workflow: {
            phases: [
              { index: 0, title: "Inspect" },
              { index: 1, title: "Verify" },
              { index: 2, title: "Report" },
            ],
            agents,
          },
        },
      ]),
    )[0]!,
  );

const agent = (
  index: number,
  phaseIndex: number | undefined,
  state: WorkflowAgent["state"],
  overrides: Partial<WorkflowAgent> = {},
): WorkflowAgent => ({
  index,
  label: `agent ${index}`,
  state,
  ...(phaseIndex === undefined ? {} : { phaseIndex }),
  ...overrides,
});

describe("workflowRail", () => {
  it("keeps declared phases without agents and gives unphased agents a stop", () => {
    const rail = workflowRailOf([
      agent(1, 0, "completed"),
      agent(2, 1, "running"),
      agent(3, undefined, "queued"),
    ]);

    expect(rail.map((item) => [item.title, item.tone, item.members.length])).toEqual([
      ["Inspect", "completed", 1],
      ["Verify", "working", 1],
      ["Report", "queued", 0],
      ["Other", "queued", 1],
    ]);
  });
});

describe("subagentForPendingTask", () => {
  const agent = {
    id: NodeId.make("node-agent"),
    childThreadId: ThreadId.make("thread-child"),
    nativeTaskRef: null,
  };
  const nativeAgent = {
    id: NodeId.make("node-native"),
    childThreadId: null,
    nativeTaskRef: {
      driver: ProviderDriverKind.make("claudeAgent"),
      strength: "strong" as const,
      nativeId: "native-task",
    },
  };
  const items = [
    { id: TurnItemId.make("item-agent"), nativeItemRef: null, subagentId: agent.id },
    {
      id: TurnItemId.make("item-native"),
      nativeItemRef: { nativeId: "native-task" },
      subagentId: nativeAgent.id,
    },
  ];
  const task = (taskId: string, overrides: object = {}) => ({
    kind: "subagent" as const,
    taskId: TrimmedNonEmptyString.make(taskId),
    ...overrides,
  });

  it("joins an app-owned task through its turn item", () => {
    expect(subagentForPendingTask(items, [agent], task("item-agent"))?.id).toBe(agent.id);
  });

  it("joins a provider-native task through the turn item's native id", () => {
    expect(subagentForPendingTask(items, [nativeAgent], task("native-task"))?.id).toBe(
      nativeAgent.id,
    );
  });

  it("uses the task's item id when the task names it", () => {
    expect(
      subagentForPendingTask(
        items,
        [agent],
        task("unrelated", { itemId: TurnItemId.make("item-agent") }),
      )?.id,
    ).toBe(agent.id);
  });

  it("falls back to the task's own ids when no turn item matches", () => {
    expect(subagentForPendingTask([], [nativeAgent], task("native-task"))?.id).toBe(nativeAgent.id);
    expect(
      subagentForPendingTask([], [agent], task("anything", { childThreadId: agent.childThreadId }))
        ?.id,
    ).toBe(agent.id);
  });

  it("leaves non-helper work and unknown helpers unmatched", () => {
    expect(
      subagentForPendingTask(items, [agent], { kind: "command", taskId: task("x").taskId }),
    ).toBeUndefined();
    expect(subagentForPendingTask(items, [agent], task("missing"))).toBeUndefined();
  });
});

describe("subagentForPendingTask", () => {
  const agent = {
    id: NodeId.make("node-agent"),
    childThreadId: ThreadId.make("thread-child"),
    nativeTaskRef: null,
  };
  const nativeAgent = {
    id: NodeId.make("node-native"),
    childThreadId: null,
    nativeTaskRef: {
      driver: ProviderDriverKind.make("claudeAgent"),
      strength: "strong" as const,
      nativeId: "native-task",
    },
  };
  const items = [
    { id: TurnItemId.make("item-agent"), nativeItemRef: null, subagentId: agent.id },
    {
      id: TurnItemId.make("item-native"),
      nativeItemRef: { nativeId: "native-task" },
      subagentId: nativeAgent.id,
    },
  ];
  const task = (taskId: string, overrides: object = {}) => ({
    kind: "subagent" as const,
    taskId: TrimmedNonEmptyString.make(taskId),
    ...overrides,
  });

  it("joins an app-owned task through its turn item", () => {
    expect(subagentForPendingTask(items, [agent], task("item-agent"))?.id).toBe(agent.id);
  });

  it("joins a provider-native task through the turn item's native id", () => {
    expect(subagentForPendingTask(items, [nativeAgent], task("native-task"))?.id).toBe(
      nativeAgent.id,
    );
  });

  it("uses the task's item id when the task names it", () => {
    expect(
      subagentForPendingTask(
        items,
        [agent],
        task("unrelated", { itemId: TurnItemId.make("item-agent") }),
      )?.id,
    ).toBe(agent.id);
  });

  it("falls back to the task's own ids when no turn item matches", () => {
    expect(subagentForPendingTask([], [nativeAgent], task("native-task"))?.id).toBe(nativeAgent.id);
    expect(
      subagentForPendingTask([], [agent], task("anything", { childThreadId: agent.childThreadId }))
        ?.id,
    ).toBe(agent.id);
  });

  it("leaves non-helper work and unknown helpers unmatched", () => {
    expect(
      subagentForPendingTask(items, [agent], { kind: "command", taskId: task("x").taskId }),
    ).toBeUndefined();
    expect(subagentForPendingTask(items, [agent], task("missing"))).toBeUndefined();
  });
});
