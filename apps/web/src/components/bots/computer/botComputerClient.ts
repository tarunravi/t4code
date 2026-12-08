import {
  BotComputerSnapshot,
  BotComputerViewerTicket,
  type BotComputerSnapshot as BotComputerSnapshotType,
  type BotComputerViewerTicket as BotComputerViewerTicketType,
} from "@t3tools/bots/computer";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import { fetchPrimaryEnvironment } from "~/environments/primary/primaryFetch";
import { resolvePrimaryEnvironmentHttpUrl } from "~/environments/primary/target";
import { m } from "~/i18n/messages";

export type ComputerResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** A bound computer that is not detached. Detached reads as asleep. */
export function computerAwake(
  computer: { readonly controlState: string } | null | undefined,
): boolean {
  return computer != null && computer.controlState !== "detached";
}

/** Same-origin proxy `url#hash`. Anything else is not a ticket the client may load. */
export function computerViewerSrc(ticket: {
  readonly url: string;
  readonly hash: string;
}): string | null {
  if (!ticket.url.startsWith("/api/bots/") || ticket.url.includes("..")) return null;
  const hash = ticket.hash.replace(/^#/u, "");
  if (hash.length === 0 || /[\s#]/u.test(hash)) return null;
  return `${resolvePrimaryEnvironmentHttpUrl(ticket.url)}#${hash}`;
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" && body.error !== ""
    ? body.error
    : `${response.status} ${response.statusText}`;
}

async function request(
  path: string,
  init?: RequestInit,
): Promise<{ ok: true; body: unknown } | { ok: false; error: string }> {
  try {
    const response = await fetchPrimaryEnvironment(resolvePrimaryEnvironmentHttpUrl(path), init);
    if (!response.ok) return { ok: false, error: await readError(response) };
    return { ok: true, body: await response.json() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function decode<S extends Schema.Decoder<unknown>>(schema: S, value: unknown, label: string) {
  const decoded = Schema.decodeUnknownExit(schema)(value);
  return decoded._tag === "Success"
    ? ({ ok: true, value: decoded.value } as const)
    : ({
        ok: false,
        error: m(msg`${{ label }} was not a computer response.`),
      } as const);
}

function botPath(handle: string, suffix = "") {
  return `/api/bots/${encodeURIComponent(handle)}/computer${suffix}`;
}

export async function readComputerStatus(
  handle: string,
): Promise<ComputerResult<BotComputerSnapshotType>> {
  const response = await request(botPath(handle));
  if (!response.ok) return response;
  const body = decode(
    Schema.Struct({ snapshot: BotComputerSnapshot }),
    response.body,
    "Computer status",
  );
  return body.ok ? { ok: true, value: body.value.snapshot } : body;
}

export async function takeComputerControl(
  handle: string,
  threadId: string | null,
): Promise<
  ComputerResult<{ snapshot: BotComputerSnapshotType; viewer: BotComputerViewerTicketType }>
> {
  const response = await request(botPath(handle, "/takeover"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(threadId === null ? {} : { threadId }),
  });
  if (!response.ok) return response;
  return decode(
    Schema.Struct({ snapshot: BotComputerSnapshot, viewer: BotComputerViewerTicket }),
    response.body,
    "Take control",
  );
}

export async function skipComputerHelp(
  handle: string,
): Promise<ComputerResult<BotComputerSnapshotType>> {
  const response = await request(botPath(handle, "/cancel-takeover"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!response.ok) return response;
  const body = decode(Schema.Struct({ snapshot: BotComputerSnapshot }), response.body, "Skip");
  return body.ok ? { ok: true, value: body.value.snapshot } : body;
}

export async function handBackComputer(
  handle: string,
): Promise<ComputerResult<BotComputerSnapshotType>> {
  const response = await request(botPath(handle, "/handback"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!response.ok) return response;
  const body = decode(Schema.Struct({ snapshot: BotComputerSnapshot }), response.body, "Hand back");
  return body.ok ? { ok: true, value: body.value.snapshot } : body;
}

export async function mintComputerViewer(
  handle: string,
  mode: "watch" | "control",
): Promise<ComputerResult<BotComputerViewerTicketType>> {
  const response = await request(botPath(handle, "/viewer-ticket"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  if (!response.ok) return response;
  const body = decode(
    Schema.Struct({ viewer: BotComputerViewerTicket }),
    response.body,
    "Computer viewer",
  );
  return body.ok ? { ok: true, value: body.value.viewer } : body;
}
