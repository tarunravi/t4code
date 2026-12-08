import { expect, it } from "vite-plus/test";

import { routinesForBot } from "./botInspector.logic.ts";

it("keeps only scheduled tasks already bound to this bot", () => {
  const tasks = [
    { id: "nightly", threadId: "thread-wren" },
    { id: "other", threadId: "thread-dot" },
    { id: "unbound", threadId: null },
  ];
  expect(routinesForBot(tasks, "thread-wren").map((task) => task.id)).toEqual(["nightly"]);
  expect(routinesForBot(tasks, null)).toEqual([]);
  expect(routinesForBot([], "thread-wren")).toEqual([]);
});
