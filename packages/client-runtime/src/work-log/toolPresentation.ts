import { viewedImagePreviewPath } from "@t3tools/shared/mediaPreview";
import { COMPUTER_USE_TOOL_SOURCE, dynamicToolSurface } from "@t3tools/shared/toolActivity";
import type {
  ToolActivityIcon,
  ToolActivityNativeAppReference,
  ToolActivitySource,
  ToolActivitySurface,
} from "@t3tools/contracts";

export interface ExtractedToolActivityPresentation {
  readonly viewedImagePath?: string;
  readonly toolSurface?: ToolActivitySurface;
  readonly toolIcon?: ToolActivityIcon;
  readonly toolSource?: ToolActivitySource;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function trimmedString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= maxLength ? trimmed : undefined;
}

function imageUrl(value: unknown): string | undefined {
  const raw = trimmedString(value, 4096);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "data:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function pageUrl(value: unknown): string | undefined {
  const raw = trimmedString(value, 4096);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function nativeAppReference(value: unknown): ToolActivityNativeAppReference | undefined {
  const app = asRecord(value);
  const appId = trimmedString(app?.appId, 512);
  if (app?._tag === "app-id" && appId && /^[A-Za-z0-9._-]+$/u.test(appId)) {
    return { _tag: "app-id", appId };
  }
  const displayName = trimmedString(app?.displayName, 160);
  if (app?._tag === "display-name" && displayName) {
    return { _tag: "display-name", displayName };
  }
  return undefined;
}

function activityIcon(value: unknown): ToolActivityIcon | undefined {
  const icon = asRecord(value);
  if (icon?._tag === "website") {
    const resolvedPageUrl = pageUrl(icon.pageUrl);
    const faviconUrl = imageUrl(icon.faviconUrl);
    const faviconUrlDark = imageUrl(icon.faviconUrlDark);
    if (resolvedPageUrl) {
      return {
        _tag: "website",
        pageUrl: resolvedPageUrl,
        ...(faviconUrl ? { faviconUrl } : {}),
        ...(faviconUrlDark ? { faviconUrlDark } : {}),
      };
    }
  }
  if (icon?._tag === "native-app") {
    const app = nativeAppReference(icon.app);
    if (app) return { _tag: "native-app", app };
  }
  if (icon?._tag === "themed-logo") {
    const logoUrl = imageUrl(icon.logoUrl);
    const logoUrlDark = imageUrl(icon.logoUrlDark);
    if (logoUrl) {
      return {
        _tag: "themed-logo",
        logoUrl,
        ...(logoUrlDark ? { logoUrlDark } : {}),
      };
    }
  }
  return undefined;
}

function activitySource(value: unknown): ToolActivitySource | undefined {
  const source = asRecord(value);
  const key = trimmedString(source?.key, 512);
  const name = trimmedString(source?.name, 160);
  const kind = source?.kind;
  if (!key || !name || (kind !== "browser" && kind !== "computer" && kind !== "integration")) {
    return undefined;
  }
  const icon = activityIcon(source?.icon);
  return { key, name, kind, ...(icon ? { icon } : {}) };
}

const BOT_COMPUTER_TOOLS = [
  "request_takeover",
  "screenshot",
  "status",
  "spaces",
  "attach",
  "shell",
  "act",
] as const;

export type BotComputerTool = (typeof BOT_COMPUTER_TOOLS)[number];

/** The `bot_computer_*` tool inside a raw or prefixed tool name, or null. */
export function botComputerTool(name: string | null | undefined): BotComputerTool | null {
  if (!name) return null;
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/gu, "_");
  const match = /bot_computer_(request_takeover|screenshot|status|spaces|attach|shell|act)\b/u.exec(
    normalized,
  );
  const tool = match?.[1];
  return tool !== undefined && (BOT_COMPUTER_TOOLS as readonly string[]).includes(tool)
    ? (tool as BotComputerTool)
    : null;
}

const RUNNING_STATUSES = new Set(["pending", "running", "waiting"]);

export interface BotComputerStep {
  readonly id: string;
  readonly tool: BotComputerTool;
  readonly running: boolean;
  /** A data URL when a finished step already returned PNG or JPEG bytes. */
  readonly imageUrl: string | null;
}

/**
 * One-line computer steps from `bot_computer_*` tool rows. The image is only
 * the bytes the tool result already carried.
 */
export function botComputerSteps(
  items: ReadonlyArray<{
    readonly id: string;
    readonly type: string;
    readonly toolName?: string | null;
    readonly title?: string | null;
    readonly status?: string;
    readonly output?: unknown;
  }>,
): BotComputerStep[] {
  const steps: BotComputerStep[] = [];
  for (const item of items) {
    if (item.type !== "dynamic_tool") continue;
    const tool = botComputerTool(item.toolName ?? item.title);
    if (tool === null) continue;
    const running = item.status === undefined || RUNNING_STATUSES.has(item.status);
    steps.push({
      id: item.id,
      tool,
      running,
      imageUrl: running ? null : botComputerStepImage(item.output),
    });
  }
  return steps;
}

const IMAGE_DATA_LIMIT = 2_000_000;

function imageDataUrl(value: unknown): string | null {
  const image = asRecord(value);
  const mime = image?.mimeType;
  const data = image?.data;
  if ((mime !== "image/png" && mime !== "image/jpeg") || typeof data !== "string") return null;
  if (data.startsWith(`data:${mime};base64,`)) {
    return data.length <= IMAGE_DATA_LIMIT ? data : null;
  }
  if (data.length === 0 || data.length > IMAGE_DATA_LIMIT || !/^[A-Za-z0-9+/=\s]+$/u.test(data)) {
    return null;
  }
  return `data:${mime};base64,${data.replace(/\s+/gu, "")}`;
}

/** Inline screenshot bytes from a computer tool result, or null when it has none. */
export function botComputerStepImage(output: unknown): string | null {
  const record = asRecord(output);
  if (!record) return null;
  const direct = imageDataUrl(record.screenshot) ?? imageDataUrl(record);
  if (direct) return direct;
  if (!Array.isArray(record.content)) return null;
  for (const part of record.content) {
    const url = imageDataUrl(part);
    if (url) return url;
  }
  return null;
}

export function extractToolActivityPresentation(
  payloadValue: unknown,
): ExtractedToolActivityPresentation {
  const payload = asRecord(payloadValue);
  const retainedSource = activitySource(payload?.toolSource);
  const namedTool =
    typeof payload?.toolName === "string"
      ? payload.toolName
      : typeof payload?.title === "string"
        ? payload.title
        : undefined;
  const botComputer = botComputerTool(namedTool) !== null;
  const toolSurface = botComputer
    ? ("computer" as const)
    : payload?.toolSurface === "browser" || payload?.toolSurface === "computer"
      ? payload.toolSurface
      : retainedSource?.kind === "computer" || retainedSource?.kind === "browser"
        ? retainedSource.kind
        : payload?.type === "dynamic_tool"
          ? dynamicToolSurface(
              typeof payload.toolName === "string" ? payload.toolName : undefined,
              payload.input,
            )
          : undefined;
  const toolSource =
    toolSurface === "computer" && retainedSource?.kind !== "computer"
      ? COMPUTER_USE_TOOL_SOURCE
      : retainedSource;
  const toolIcon = activityIcon(payload?.toolIcon);
  const viewedImagePath = viewedImagePreviewPath(payload?.viewedImagePath);
  return {
    ...(toolSurface ? { toolSurface } : {}),
    ...(toolIcon ? { toolIcon } : {}),
    ...(toolSource ? { toolSource } : {}),
    ...(viewedImagePath ? { viewedImagePath } : {}),
  };
}
