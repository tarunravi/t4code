import { describe, expect, it } from "vite-plus/test";

import { computerPill } from "./computerPill";

describe("computer ownership pill", () => {
  it("offers Take control while watching, and hides Paste", () => {
    expect(computerPill("watching")).toEqual({
      status: "Watching",
      action: "Take control",
      paste: false,
    });
  });

  it("offers Stop and Paste once the person has control", () => {
    expect(computerPill("control")).toEqual({
      status: "You're in control",
      action: "Stop",
      paste: true,
    });
  });
});
