import { describe, expect, it } from "vite-plus/test";

import {
  botComputerStepImage,
  botComputerSteps,
  botComputerTool,
  extractToolActivityPresentation,
} from "./toolPresentation.ts";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("botComputerTool", () => {
  it("reads a bot computer tool from a raw or prefixed name", () => {
    expect(botComputerTool("bot_computer_screenshot")).toBe("screenshot");
    expect(botComputerTool("mcp__t3__bot_computer_request_takeover")).toBe("request_takeover");
    expect(botComputerTool("t3 bot computer act")).toBe("act");
    expect(botComputerTool("read_file")).toBeNull();
  });
});

describe("botComputerSteps", () => {
  it("keeps a running step to one line and a finished screenshot the tool returned", () => {
    const steps = botComputerSteps([
      {
        id: "run",
        type: "dynamic_tool",
        toolName: "bot_computer_act",
        status: "running",
      },
      {
        id: "shot",
        type: "dynamic_tool",
        toolName: "bot_computer_screenshot",
        status: "completed",
        output: {
          screenshot: { mimeType: "image/png", data: PNG, width: 1, height: 1 },
        },
      },
      { id: "note", type: "assistant_message" },
    ]);
    expect(steps).toEqual([
      { id: "run", tool: "act", running: true, imageUrl: null },
      {
        id: "shot",
        tool: "screenshot",
        running: false,
        imageUrl: `data:image/png;base64,${PNG}`,
      },
    ]);
  });

  it("reads an image content part and ignores a result with no pixels", () => {
    expect(
      botComputerStepImage({
        content: [{ type: "image", mimeType: "image/jpeg", data: PNG }],
      }),
    ).toBe(`data:image/jpeg;base64,${PNG}`);
    expect(botComputerStepImage({ controlState: "ready" })).toBeNull();
    expect(botComputerStepImage({ mimeType: "image/png", data: "not base64!!" })).toBeNull();
  });
});

describe("extractToolActivityPresentation", () => {
  it("marks a bot computer tool as computer use", () => {
    expect(
      extractToolActivityPresentation({
        type: "dynamic_tool",
        toolName: "bot_computer_shell",
        input: { command: "ls" },
      }).toolSurface,
    ).toBe("computer");
  });
});
