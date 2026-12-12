import { isBuiltinConnectorId, type BuiltinConnectorId } from "./connectors.ts";
import { voiceIdAllowed } from "./voice.ts";

/** Personas a new bot may start with. `custom` is a blank persona the user shapes. */
export const BOT_CHARACTER_IDS = ["custom", "lumi", "kai"] as const;
export type BotCharacterId = (typeof BOT_CHARACTER_IDS)[number];

/**
 * Per-bot settings a user may change without touching the database. Each field
 * is optional; `null` clears it. Unknown fields are refused so a typo is not
 * silently ignored.
 */
/** Grok 4.7 Fast is `grok-4.7` with this option, not a second model id. */
export interface BotFastModeOption {
  readonly id: "fastMode";
  readonly value: boolean;
}

export interface BotPreferredModel {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: readonly BotFastModeOption[];
}

export interface BotSettingsPatch {
  readonly preferredModel?: BotPreferredModel | null;
  readonly dailyTokenCap?: number | null;
  readonly modelPath?: string | null;
  /** `true` stars this bot as the parent (main) bot; the others lose the star. */
  readonly main?: true;
  /** xAI voice id the bot speaks with (for example `ara`, `rex`); null goes back to the default. */
  readonly voice?: string | null;
  /** A Rakazo shape id; anything else falls back to the bot's own shape. Null goes back to it. */
  readonly shape?: string | null;
  /** A palette id or a hex, which snaps to the nearest palette colour. Null goes back to the bot's own. */
  readonly color?: string | null;
  /** Lets the main view switch between the chat and the character. Null turns it off. */
  readonly characterMode?: boolean | null;
  /** The desktop pet. Null follows Character Mode; false hides the pet even in Character Mode. */
  readonly pet?: boolean | null;
}

export type BotSettingsPatchResult =
  | { readonly ok: true; readonly patch: BotSettingsPatch }
  | { readonly ok: false; readonly error: string };

const FIELDS = new Set([
  "preferredModel",
  "dailyTokenCap",
  "modelPath",
  "main",
  "voice",
  "shape",
  "color",
  "characterMode",
  "pet",
]);
const MAX_TEXT = 512;
const MAX_LOOK = 32;
export const MAX_BOT_NAME = 40;
const MAX_CAP = 1_000_000_000;

function readFastModeOptions(
  value: unknown,
): { ok: true; options?: readonly BotFastModeOption[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) {
    return { ok: false, error: "preferredModel fastMode is true or false." };
  }
  let fast: boolean | undefined;
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { ok: false, error: "preferredModel fastMode is true or false." };
    }
    const option = entry as Record<string, unknown>;
    if (option.id !== "fastMode" || typeof option.value !== "boolean") {
      return { ok: false, error: "preferredModel fastMode is true or false." };
    }
    fast = option.value;
  }
  return fast === undefined
    ? { ok: true }
    : { ok: true, options: [{ id: "fastMode", value: fast }] };
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 || trimmed.length > MAX_TEXT ? null : trimmed;
}

/** A Cubism path is bot-relative or an http(s) URL. It may not climb out of the bot directory. */
function modelPathAllowed(value: string): boolean {
  if (/^https?:\/\//iu.test(value)) return true;
  if (value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false;
  return !value.split("/").some((part) => part === "..");
}

export function parseBotSettingsPatch(body: unknown): BotSettingsPatchResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Send a JSON object." };
  }
  const input = body as Record<string, unknown>;
  const unknown = Object.keys(input).filter((key) => !FIELDS.has(key));
  if (unknown.length > 0) return { ok: false, error: `Unknown field: ${unknown.join(", ")}.` };
  const patch: {
    preferredModel?: BotPreferredModel | null;
    dailyTokenCap?: number | null;
    modelPath?: string | null;
    main?: true;
    voice?: string | null;
    shape?: string | null;
    color?: string | null;
    characterMode?: boolean | null;
    pet?: boolean | null;
  } = {};

  if ("preferredModel" in input) {
    const value = input.preferredModel;
    if (value === null) patch.preferredModel = null;
    else {
      const record =
        typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
      const instanceId = text(record?.instanceId);
      const model = text(record?.model);
      if (record === null || instanceId === null || model === null) {
        return { ok: false, error: "preferredModel needs instanceId and model, or null." };
      }
      if ("options" in record && record.options !== undefined) {
        const options = readFastModeOptions(record.options);
        if (!options.ok) return options;
        patch.preferredModel =
          options.options === undefined
            ? { instanceId, model }
            : { instanceId, model, options: options.options };
      } else {
        patch.preferredModel = { instanceId, model };
      }
    }
  }

  if ("dailyTokenCap" in input) {
    const value = input.dailyTokenCap;
    if (value === null) patch.dailyTokenCap = null;
    else if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= MAX_CAP
    ) {
      patch.dailyTokenCap = value;
    } else {
      return { ok: false, error: "dailyTokenCap is a whole number of tokens, or null." };
    }
  }

  if ("modelPath" in input) {
    const value = input.modelPath;
    if (value === null) patch.modelPath = null;
    else {
      const path = text(value);
      if (path === null || !modelPathAllowed(path)) {
        return {
          ok: false,
          error: "modelPath is a path inside the bot directory or an http(s) URL, or null.",
        };
      }
      patch.modelPath = path;
    }
  }

  if ("main" in input) {
    // There is always one parent bot, so the star moves; it cannot be cleared.
    if (input.main !== true) return { ok: false, error: "main can only be true." };
    patch.main = true;
  }

  if ("voice" in input) {
    const value = input.voice;
    if (value === null) patch.voice = null;
    else if (typeof value === "string" && voiceIdAllowed(value.trim())) patch.voice = value.trim();
    else return { ok: false, error: "voice is an xAI voice id such as ara or rex, or null." };
  }

  for (const field of ["shape", "color"] as const) {
    if (!(field in input)) continue;
    if (input[field] === null) {
      patch[field] = null;
      continue;
    }
    const value = lookText(input[field]);
    if (value === null) return { ok: false, error: `${field} is a short id or hex, or null.` };
    patch[field] = value;
  }

  for (const field of ["characterMode", "pet"] as const) {
    if (!(field in input)) continue;
    const value = input[field];
    if (value !== null && typeof value !== "boolean") {
      return { ok: false, error: `${field} is true, false or null.` };
    }
    patch[field] = value;
  }

  return { ok: true, patch };
}

/** Whether the bot's desktop pet is on: it follows Character Mode unless turned off. */
export function botPetEnabled(bot: {
  readonly characterMode?: boolean | null | undefined;
  readonly pet?: boolean | null | undefined;
}): boolean {
  if (bot.pet === false) return false;
  return bot.pet === true || bot.characterMode === true;
}

function lookText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 || trimmed.length > MAX_LOOK ? null : trimmed;
}

export interface NewBotInput {
  readonly name: string;
  readonly shape?: string;
  readonly color?: string;
  readonly characterMode: boolean;
  readonly character: BotCharacterId;
  /** Older clients may send these ids. They do not connect or enable a connector. */
  readonly connectors?: readonly BuiltinConnectorId[];
  /**
   * Folder inside which this bot gets its own directory. That directory is the
   * T3 project, and it starts with an AGENT.md that makes the main chat delegate
   * work to subagents. Omitted when the person leaves it blank.
   */
  readonly workDirectory?: string;
}

export type NewBotInputResult =
  | { readonly ok: true; readonly input: NewBotInput }
  | { readonly ok: false; readonly error: string };

const MAX_WORK_DIRECTORY = 4096;

/** `POST /api/bots`: a name, and optionally a shape, colour, and work directory. */
export function parseNewBotInput(body: unknown): NewBotInputResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Send a JSON object." };
  }
  const input = body as Record<string, unknown>;
  const unknown = Object.keys(input).filter(
    (key) =>
      ![
        "name",
        "shape",
        "color",
        "characterMode",
        "character",
        "connectors",
        "workDirectory",
      ].includes(key),
  );
  if (unknown.length > 0) return { ok: false, error: `Unknown field: ${unknown.join(", ")}.` };
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length === 0 || name.length > MAX_BOT_NAME || /[\u0000-\u001f\u007f]/u.test(name)) {
    return { ok: false, error: `name is 1 to ${MAX_BOT_NAME} characters on one line.` };
  }
  let characterMode = false;
  if ("characterMode" in input) {
    if (typeof input.characterMode !== "boolean") {
      return { ok: false, error: "characterMode is true or false." };
    }
    characterMode = input.characterMode;
  }
  let character: BotCharacterId = "custom";
  if ("character" in input) {
    const value = input.character;
    if (typeof value !== "string" || !BOT_CHARACTER_IDS.includes(value as BotCharacterId)) {
      return { ok: false, error: "character is custom, lumi or kai." };
    }
    character = value as BotCharacterId;
  }
  if (character !== "custom" && !characterMode) {
    return { ok: false, error: "A character preset needs characterMode: true." };
  }
  const look: { shape?: string; color?: string } = {};
  for (const field of ["shape", "color"] as const) {
    if (input[field] === undefined) continue;
    const value = lookText(input[field]);
    if (value === null) return { ok: false, error: `${field} is a short id or hex.` };
    look[field] = value;
  }
  let connectors: BuiltinConnectorId[] | undefined;
  if ("connectors" in input) {
    const value = input.connectors;
    if (!Array.isArray(value)) {
      return {
        ok: false,
        error: "connectors is a list of email, stripe, revenuecat, tailscale or cloudflare.",
      };
    }
    const ids: BuiltinConnectorId[] = [];
    for (const entry of value) {
      if (typeof entry !== "string" || !isBuiltinConnectorId(entry)) {
        return {
          ok: false,
          error: "connectors is a list of email, stripe, revenuecat, tailscale or cloudflare.",
        };
      }
      if (!ids.includes(entry)) ids.push(entry);
    }
    if (ids.length > 0) connectors = ids;
  }
  let workDirectory: string | undefined;
  if ("workDirectory" in input) {
    if (typeof input.workDirectory !== "string") {
      return { ok: false, error: "workDirectory is a path on one line." };
    }
    const directory = input.workDirectory.trim();
    if (directory.length > MAX_WORK_DIRECTORY || /[\u0000-\u001f\u007f]/u.test(directory)) {
      return { ok: false, error: "workDirectory is a path on one line." };
    }
    if (directory.length > 0) workDirectory = directory;
  }
  return {
    ok: true,
    input: {
      name,
      characterMode,
      character,
      ...look,
      ...(connectors === undefined ? {} : { connectors }),
      ...(workDirectory === undefined ? {} : { workDirectory }),
    },
  };
}

/**
 * The handle a new bot gets from its name: lowercase letters, digits, `-` and
 * `_`, starting with a letter or digit. A name with none of those becomes `bot`.
 */
export function handleFromName(name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "-")
    .replace(/^[-_]+|-+$/gu, "")
    .slice(0, 28)
    .replace(/[-_]+$/u, "");
  return slug.length === 0 ? "bot" : slug;
}
