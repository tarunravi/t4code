import { useGT } from "gt-react";
import { useState } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { BotLookPicker } from "./BotLookPicker.tsx";
import { BotMascot } from "./BotMascot.tsx";
import { saveBotSettings, type BotCard } from "./botRegistry.ts";

/**
 * The inspector avatar. Clicking it opens the shape and color picker in place
 * and saves that look with `PATCH /api/bots/<handle>`.
 */
export function BotAvatarEditor(props: { readonly bot: BotCard }) {
  const gt = useGT();
  const { bot } = props;
  const [open, setOpen] = useState(false);
  const serverKey = `${bot.handle}\0${bot.shape}\0${bot.color}`;
  const [draft, setDraft] = useState({ shape: bot.shape, color: bot.color });
  const [seenKey, setSeenKey] = useState(serverKey);
  const [error, setError] = useState<string | null>(null);
  if (seenKey !== serverKey) {
    setSeenKey(serverKey);
    setDraft({ shape: bot.shape, color: bot.color });
  }

  const persist = (shape: string, color: string) => {
    setDraft({ shape, color });
    setError(null);
    void saveBotSettings(bot.handle, { shape, color }, bot.environmentId).then(setError);
  };

  return (
    <div className="flex w-full flex-col items-center gap-3" data-bot-avatar-editor>
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            aria-label={gt`Edit avatar`}
            aria-expanded={open}
            className="rounded-3xl p-1 hover:bg-accent"
            onClick={() => setOpen((value) => !value)}
          />
        }
        label={gt`Edit avatar`}
        side="bottom"
      >
        <BotMascot shape={draft.shape} color={draft.color} size={72} />
      </SharedTooltipTrigger>
      {open ? (
        <div className="w-full">
          <BotLookPicker
            shape={draft.shape}
            color={draft.color}
            onShapeChange={(shape) => persist(shape, draft.color)}
            onColorChange={(color) => persist(draft.shape, color)}
          />
        </div>
      ) : null}
      {error !== null ? (
        <p role="alert" className="text-center text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
