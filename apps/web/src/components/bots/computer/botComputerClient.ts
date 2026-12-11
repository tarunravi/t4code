import type { EnvironmentId } from "@t3tools/contracts";
import {
  BotComputerSnapshot,
  BotComputerViewerTicket,
  type BotComputerSnapshot as BotComputerSnapshotType,
  type BotComputerViewerTicket as BotComputerViewerTicketType,
} from "@t3tools/bots/computer";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";

import { connectedBotHttp } from "../botRegistry.ts";
import type { BotComputerAction } from "../botMachines.ts";

export type ComputerResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** A bound computer that is not detached. Detached reads as asleep. */
export function computerAwake(
  computer: { readonly controlState: string } | null | undefined,
): boolean {
  return computer != null && computer.controlState !== "detached";
}

/**
 * The viewer lives on the machine the bot runs on. The path is the ticketed
 * proxy; joining it to any other machine is a 404.
 */
export function computerViewerSrc(
  ticket: {
    readonly url: string;
    readonly hash: string;
  },
  httpBaseUrl: string,
): string | null {
  if (!ticket.url.startsWith("/api/bots/") || ticket.url.includes("..")) return null;
  const hash = ticket.hash.replace(/^#/u, "");
  if (hash.length === 0 || /[\s#]/u.test(hash)) return null;
  const base = httpBaseUrl.replace(/\/$/u, "");
  if (!base.startsWith("http://") && !base.startsWith("https://")) return null;
  return `${base}${ticket.url}#${hash}`;
}

/** Takeover and viewer-ticket wait on the server's 60 s `cua sb view`. */
function requestTimeoutMs(action: BotComputerAction): number {
  if (action === "attach") return 120_000;
  if (action === "takeover" || action === "viewer-ticket") return 90_000;
  return 20_000;
}

async function request(
  environmentId: EnvironmentId,
  handle: string,
  action: BotComputerAction,
  body?: unknown,
): Promise<{ ok: true; body: unknown } | { ok: false; error: string }> {
  const result = await connectedBotHttp({
    environmentId,
    method: action === "status" ? "GET" : "POST",
    endpoint: { kind: "computer", handle, action },
    ...(body === undefined ? {} : { body }),
    timeoutMs: requestTimeoutMs(action),
  });
  if (!result.ok) {
    return {
      ok: false,
      error:
        result.error === "404 Not Found"
          ? m(msg`This machine's T3 does not have the computer yet.`)
          : (result.error ?? m(msg`The computer request failed.`)),
    };
  }
  return { ok: true, body: result.json };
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

export async function readComputerStatus(
  environmentId: EnvironmentId,
  handle: string,
): Promise<ComputerResult<BotComputerSnapshotType>> {
  const response = await request(environmentId, handle, "status");
  if (!response.ok) return response;
  const body = decode(
    Schema.Struct({ snapshot: BotComputerSnapshot }),
    response.body,
    "Computer status",
  );
  return body.ok ? { ok: true, value: body.value.snapshot } : body;
}

/** Creates this bot's own Cua Space on its machine when it does not have one yet. */
export async function attachComputer(
  environmentId: EnvironmentId,
  handle: string,
): Promise<ComputerResult<BotComputerSnapshotType>> {
  const response = await request(environmentId, handle, "attach", {});
  if (!response.ok) return response;
  const body = decode(Schema.Struct({ snapshot: BotComputerSnapshot }), response.body, "Attach");
  return body.ok ? { ok: true, value: body.value.snapshot } : body;
}

export async function takeComputerControl(
  environmentId: EnvironmentId,
  handle: string,
  threadId: string | null,
): Promise<
  ComputerResult<{ snapshot: BotComputerSnapshotType; viewer: BotComputerViewerTicketType }>
> {
  const response = await request(
    environmentId,
    handle,
    "takeover",
    threadId === null ? {} : { threadId },
  );
  if (!response.ok) return response;
  return decode(
    Schema.Struct({ snapshot: BotComputerSnapshot, viewer: BotComputerViewerTicket }),
    response.body,
    "Take control",
  );
}

export async function skipComputerHelp(
  environmentId: EnvironmentId,
  handle: string,
  note?: string,
): Promise<ComputerResult<BotComputerSnapshotType>> {
  const response = await request(
    environmentId,
    handle,
    "cancel-takeover",
    note === undefined ? {} : { note },
  );
  if (!response.ok) return response;
  const body = decode(Schema.Struct({ snapshot: BotComputerSnapshot }), response.body, "Skip");
  return body.ok ? { ok: true, value: body.value.snapshot } : body;
}

export async function handBackComputer(
  environmentId: EnvironmentId,
  handle: string,
): Promise<ComputerResult<BotComputerSnapshotType>> {
  const response = await request(environmentId, handle, "handback", {});
  if (!response.ok) return response;
  const body = decode(Schema.Struct({ snapshot: BotComputerSnapshot }), response.body, "Hand back");
  return body.ok ? { ok: true, value: body.value.snapshot } : body;
}

export async function mintComputerViewer(
  environmentId: EnvironmentId,
  handle: string,
  mode: "watch" | "control",
): Promise<ComputerResult<BotComputerViewerTicketType>> {
  const response = await request(environmentId, handle, "viewer-ticket", { mode });
  if (!response.ok) return response;
  const body = decode(
    Schema.Struct({ viewer: BotComputerViewerTicket }),
    response.body,
    "Computer viewer",
  );
  return body.ok ? { ok: true, value: body.value.viewer } : body;
}
