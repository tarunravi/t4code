import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { BotModelSpeed } from "./BotModelSpeed";

it("offers Standard and Fast on the model row", async () => {
  const onChange = vi.fn();
  await using screen = await render(<BotModelSpeed fast={false} onChange={onChange} />, {
    router: false,
  });

  const standard = screen.getByRole("radio", { name: "Standard" });
  const fast = screen.getByRole("radio", { name: "Fast" });
  expect(standard.element().getAttribute("aria-checked")).toBe("true");
  expect(fast.element().getAttribute("aria-checked")).toBe("false");

  await fast.click();
  expect(onChange).toHaveBeenCalledWith(true);
  expect(onChange).not.toHaveBeenCalledWith(false);
});
