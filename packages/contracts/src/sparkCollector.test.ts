import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { DEFAULT_SERVER_SETTINGS, ServerSettingsPatch } from "./settings.ts";
import { parseSparkCollectorTarget, sparkCollectorSshTarget } from "./sparkCollector.ts";

const decodeServerSettingsPatch = Schema.decodeSync(ServerSettingsPatch);

describe("spark collector target", () => {
  it("starts empty and accepts only user@host", () => {
    expect(DEFAULT_SERVER_SETTINGS.sparkCollector).toBe("");
    expect(DEFAULT_SERVER_SETTINGS.sparkCollectorPrompted).toBe(false);
    expect(sparkCollectorSshTarget("")).toBeNull();
    expect(sparkCollectorSshTarget("   ")).toBeNull();
    expect(sparkCollectorSshTarget("ops@collector.example")).toBe("ops@collector.example");
    expect(parseSparkCollectorTarget("ops@collector.example")).toEqual({
      ok: true,
      target: "ops@collector.example",
    });
    expect(sparkCollectorSshTarget("not a host")).toBeNull();
    expect(sparkCollectorSshTarget("ops@collector.example extra")).toBeNull();
    expect(sparkCollectorSshTarget("ops@")).toBeNull();
    expect(parseSparkCollectorTarget("ops@").ok).toBe(false);

    const decode = Schema.decodeUnknownExit(ServerSettingsPatch);
    expect(Exit.isSuccess(decode({ sparkCollector: "ops@collector.example" }))).toBe(true);
    expect(Exit.isSuccess(decode({ sparkCollector: "" }))).toBe(true);
    expect(Exit.isFailure(decode({ sparkCollector: "ops@collector.example;id" }))).toBe(true);
    expect(decodeServerSettingsPatch({ sparkCollector: "  ops@host  " })).toMatchObject({
      sparkCollector: "ops@host",
    });
  });
});
