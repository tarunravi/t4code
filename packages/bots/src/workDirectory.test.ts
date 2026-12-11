import { assert, describe, it } from "@effect/vitest";

import { brainProjectDirectory } from "./workDirectory.ts";

describe("brainProjectDirectory", () => {
  it("uses the project folder, not the parent bot's bot directory", () => {
    assert.strictEqual(
      brainProjectDirectory("/srv/brain/personal/projects/forge/bot"),
      "/srv/brain/personal/projects/forge",
    );
  });

  it("keeps a project that is already the workspace", () => {
    assert.strictEqual(
      brainProjectDirectory("/Users/dev/Documents/brain/personal/projects/forge"),
      "/Users/dev/Documents/brain/personal/projects/forge",
    );
  });

  it("uses a configured projects folder", () => {
    assert.strictEqual(
      brainProjectDirectory("/vault/work/projects/forge/bot", "work/projects/"),
      "/vault/work/projects/forge",
    );
    assert.strictEqual(
      brainProjectDirectory("/vault/personal/projects/forge", "work/projects"),
      null,
    );
    assert.strictEqual(brainProjectDirectory("/vault/personal/projects/forge", " "), null);
  });

  it("returns null outside a Second Brain project", () => {
    assert.strictEqual(brainProjectDirectory("/tmp/scratch"), null);
    assert.strictEqual(brainProjectDirectory("/srv/brain/personal/projects/"), null);
  });
});
