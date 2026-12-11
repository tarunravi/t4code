import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { LocalInferenceSettings } from "./LocalInferenceSettings";

const loadSparkFleet = vi.hoisted(() => vi.fn());

vi.mock("./localInference", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./localInference")>();
  return {
    ...actual,
    loadSparkFleet,
  };
});

const fleet = {
  ok: true as const,
  snapshot: {
    ok: true as const,
    generatedAt: 1,
    nodes: [
      {
        id: "t1",
        name: "T1",
        stale: false,
        error: null,
        gpuPercent: 11,
        tempC: 42,
        powerW: 30,
        vramPercent: 8,
      },
      {
        id: "t2",
        name: "T2",
        stale: false,
        error: null,
        gpuPercent: 4,
        tempC: 38,
        powerW: 20,
        vramPercent: 3,
      },
    ],
    groups: [],
    tokens: [],
    energy: { watts: 167, kwh24h: 1.2, outputTokens24h: 10 },
  },
};

it("reads the Spark machines on the local inference page", async () => {
  loadSparkFleet.mockResolvedValue(fleet);
  await using _screen = await render(<LocalInferenceSettings />);
  await expect.element(page.getByRole("heading", { name: "Local inference" })).toBeVisible();
  await expect.element(page.getByText("T1", { exact: true })).toBeVisible();
  await expect.element(page.getByText("T2", { exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("meter", { name: "T1 GPU" }))
    .toHaveAttribute("aria-valuenow", "11");
  await expect
    .element(page.getByRole("meter", { name: "T2 VRAM" }))
    .toHaveAttribute("aria-valuenow", "3");
  await expect.element(page.getByText("42°C")).toBeVisible();
  await expect.element(page.getByRole("region", { name: "Fleet" })).toBeVisible();
  expect(page.getByText("The Spark dashboard could not be read.").query()).toBeNull();
  expect(page.getByText("Show on the composer").query()).not.toBeNull();
  expect(page.getByLabelText("Spark collector").query()).not.toBeNull();
  expect(page.getByLabelText("Collector URL").query()).toBeNull();
});

it("says the collector is not set up when none is configured", async () => {
  loadSparkFleet.mockResolvedValue({
    ok: false,
    notConfigured: true,
    error: "The collector is not set up.",
  });
  await using _screen = await render(<LocalInferenceSettings />);
  await expect.element(page.getByText("The collector is not set up.")).toBeVisible();
  await expect.element(page.getByLabelText("Spark collector")).toBeVisible();
  expect(page.getByText("T1", { exact: true }).query()).toBeNull();
});
