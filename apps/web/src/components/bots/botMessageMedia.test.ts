import { describe, expect, it } from "vite-plus/test";

import { partitionBotMessageMedia } from "./botMessageMedia.tsx";

describe("partitionBotMessageMedia", () => {
  it("leaves a text message in one piece", () => {
    expect(partitionBotMessageMedia("Hello there")).toEqual([
      { kind: "text", text: "Hello there" },
    ]);
  });

  it("lifts a video embed out of the message and keeps the words after it", () => {
    const source = "![Malik](clips/malik.mp4)\n\nThe 1:28 clip is silent.";
    expect(partitionBotMessageMedia(source)).toEqual([
      { kind: "video", text: "![Malik](clips/malik.mp4)" },
      { kind: "text", text: "The 1:28 clip is silent." },
    ]);
  });

  it("keeps a still image inside the text", () => {
    const source = "![still](clips/malik.png)\n\nLook.";
    expect(partitionBotMessageMedia(source)).toEqual([{ kind: "text", text: source }]);
  });
});
