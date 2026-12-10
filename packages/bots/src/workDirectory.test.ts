import { assert, describe, it } from "@effect/vitest";

import { brainProjectDirectory } from "./workDirectory.ts";

describe("brainProjectDirectory", () => {
  it("uses the project folder, not the parent bot's bot directory", () => {
    assert.strictEqual(
      brainProjectDirectory("/home/tarun/Documents/brain/personal/projects/forge/bot"),
      "/home/tarun/Documents/brain/personal/projects/forge",
    );
  });

  it("keeps a project that is already the workspace", () => {
    assert.strictEqual(
      brainProjectDirectory("/Users/tarun/Documents/brain/personal/projects/forge"),
      "/Users/tarun/Documents/brain/personal/projects/forge",
    );
  });

  it("returns null outside a Second Brain project", () => {
    assert.strictEqual(brainProjectDirectory("/tmp/scratch"), null);
    assert.strictEqual(
      brainProjectDirectory("/home/tarun/Documents/brain/personal/projects/"),
      null,
    );
  });
});
