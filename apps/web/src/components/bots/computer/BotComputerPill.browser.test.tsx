import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../../test/render";
import { BotComputerPill } from "./BotComputerPill";

it("switches the computer pill between watching and control", async () => {
  const take = vi.fn();
  const stop = vi.fn();
  await using screen = await render(
    <BotComputerPill controlling={false} onTakeControl={take} onStop={stop} />,
    { router: false },
  );

  await expect.element(screen.getByText("Watching")).toBeVisible();
  await screen.getByRole("button", { name: "Take control" }).click();
  expect(take).toHaveBeenCalledOnce();

  await screen.rerender(<BotComputerPill controlling onTakeControl={take} onStop={stop} />);
  await expect.element(screen.getByText("You're in control")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Take control" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "I'm done" }).click();
  expect(stop).toHaveBeenCalledOnce();
});
