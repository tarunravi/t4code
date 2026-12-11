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

  it("lifts a still image out of the message so it is not inside the text", () => {
    const source =
      "Rowan, from that reference.\n\n![Rowan](clips/rowan.png)\n\nThe earlier one was softer.";
    expect(partitionBotMessageMedia(source)).toEqual([
      { kind: "text", text: "Rowan, from that reference." },
      { kind: "image", text: "![Rowan](clips/rowan.png)" },
      { kind: "text", text: "The earlier one was softer." },
    ]);
  });
});
