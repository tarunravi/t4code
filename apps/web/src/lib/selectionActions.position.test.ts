import { describe, expect, it } from "vite-plus/test";

import { resolveSelectionToolbarPosition } from "./selectionActions";

const bounds = { left: 100, top: 80, right: 700, bottom: 600 };
const viewport = { width: 800, height: 700 };
const size = { width: 140, height: 36 };

describe("resolveSelectionToolbarPosition", () => {
  it("centers the toolbar on the highlight", () => {
    const position = resolveSelectionToolbarPosition({
      bounds,
      viewport,
      size,
      selection: { left: 360, right: 560, top: 200, bottom: 224 },
    });
    expect(position.x + size.width / 2).toBe(460);
    expect(position.y).toBe(200 - 6 - size.height);
  });

  it("stays inside the message when the highlight is against the right edge", () => {
    const position = resolveSelectionToolbarPosition({
      bounds,
      viewport,
      size,
      selection: { left: 620, right: 690, top: 200, bottom: 224 },
    });
    expect(position.x + size.width).toBeLessThanOrEqual(bounds.right - 8);
    expect(position.x).toBeGreaterThan(bounds.left);
  });
});
