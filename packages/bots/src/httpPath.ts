export type BotHttpRoute =
  | { readonly kind: "list" }
  | { readonly kind: "spaces" }
  | { readonly kind: "bot"; readonly handle: string }
  | { readonly kind: "avatar"; readonly handle: string; readonly relativePath: string }
  | { readonly kind: "mcp"; readonly handle: string }
  | { readonly kind: "threads"; readonly handle: string }
  | { readonly kind: "speech"; readonly handle: string }
  | { readonly kind: "transcribe"; readonly handle: string }
  | { readonly kind: "computer"; readonly handle: string; readonly action: BotComputerHttpAction }
  | {
      readonly kind: "computer-viewer";
      readonly handle: string;
      readonly sid: string;
      /** Path under the viewer mount, "" for the mount root. */
      readonly rest: string;
    }
  | { readonly kind: "avatar-error"; readonly handle: string }
  | { readonly kind: "connectors"; readonly handle: string }
  | { readonly kind: "email-connect"; readonly handle: string }
  | { readonly kind: "connector-connect"; readonly handle: string; readonly connectorId: string }
  | { readonly kind: "connector-disconnect"; readonly handle: string; readonly connectorId: string }
  | { readonly kind: "exchanges"; readonly handle: string }
  | { readonly kind: "actions"; readonly handle: string }
  | { readonly kind: "action-send"; readonly handle: string; readonly actionId: string }
  | { readonly kind: "action-decline"; readonly handle: string; readonly actionId: string }
  | { readonly kind: "action-update"; readonly handle: string; readonly actionId: string };

/** Phase-1 `/api/bots/:bot/computer/*` actions the parser recognizes. */
export type BotComputerHttpAction =
  | "attach"
  | "status"
  | "spaces"
  | "screenshot"
  | "act"
  | "shell"
  | "request_takeover"
  | "takeover"
  | "handback"
  | "cancel-takeover"
  | "power"
  | "reset"
  | "viewer-ticket";

const COMPUTER_ACTIONS = new Set<BotComputerHttpAction>([
  "attach",
  "status",
  "spaces",
  "screenshot",
  "act",
  "shell",
  "request_takeover",
  "takeover",
  "handback",
  "cancel-takeover",
  "power",
  "reset",
  "viewer-ticket",
]);

const HANDLE = /^[a-z0-9][a-z0-9-_]{0,31}$/;

/** Avatar bytes the panel may load. The Cubism Core file is the only script. */
export function avatarFileAllowed(relativePath: string): boolean {
  if (relativePath.split("/").some((part) => part === "" || part === "." || part === "..")) {
    return false;
  }
  if (relativePath === "live2dcubismcore.min.js") return true;
  return /\.(?:json|png|jpe?g|webp|moc3)$/iu.test(relativePath);
}

export function parseBotHttpPath(pathname: string): BotHttpRoute | null {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (path.includes("\\") || path.includes("\0")) return null;
  if (path === "/api/bots" || path === "/api/bots/") return { kind: "list" };
  if (path === "/api/bots/spaces" || path === "/api/bots/spaces/") return { kind: "spaces" };
  const viewer =
    /^\/api\/bots\/([^/]+)\/computer\/viewer\/s\/([A-Za-z0-9_-]{16,256})(?:\/(.*))?$/u.exec(path);
  if (viewer?.[1] !== undefined && viewer[2] !== undefined) {
    if (!HANDLE.test(viewer[1])) return null;
    const rest = viewer[3] ?? "";
    if (
      rest !== "" &&
      rest.split("/").some((part) => part === "" || part === "." || part === "..")
    ) {
      return null;
    }
    return { kind: "computer-viewer", handle: viewer[1], sid: viewer[2], rest };
  }
  const one = /^\/api\/bots\/([^/]+)\/?$/u.exec(path);
  if (one?.[1] !== undefined) return HANDLE.test(one[1]) ? { kind: "bot", handle: one[1] } : null;
  const avatar = /^\/api\/bots\/([^/]+)\/avatar\/(.+)$/u.exec(path);
  if (avatar?.[1] !== undefined && avatar[2] !== undefined) {
    if (!HANDLE.test(avatar[1]) || !avatarFileAllowed(avatar[2])) return null;
    return { kind: "avatar", handle: avatar[1], relativePath: avatar[2] };
  }
  const mcp = /^\/api\/bots\/([^/]+)\/mcp$/u.exec(path);
  if (mcp?.[1] !== undefined && HANDLE.test(mcp[1])) return { kind: "mcp", handle: mcp[1] };
  const emailConnect = /^\/api\/bots\/([^/]+)\/connectors\/email\/?$/u.exec(path);
  if (emailConnect?.[1] !== undefined && HANDLE.test(emailConnect[1])) {
    return { kind: "email-connect", handle: emailConnect[1] };
  }
  const connectorOp =
    /^\/api\/bots\/([^/]+)\/connectors\/([a-z0-9][a-z0-9-]{0,31})\/(connect|disconnect)\/?$/u.exec(
      path,
    );
  if (
    connectorOp?.[1] !== undefined &&
    connectorOp[2] !== undefined &&
    connectorOp[3] !== undefined &&
    HANDLE.test(connectorOp[1])
  ) {
    return {
      kind: connectorOp[3] === "connect" ? "connector-connect" : "connector-disconnect",
      handle: connectorOp[1],
      connectorId: connectorOp[2],
    };
  }
  const actionId = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const actionSend = new RegExp(`^/api/bots/([^/]+)/actions/(${actionId})/send$`, "u").exec(path);
  if (actionSend?.[1] !== undefined && actionSend[2] !== undefined && HANDLE.test(actionSend[1])) {
    return { kind: "action-send", handle: actionSend[1], actionId: actionSend[2] };
  }
  const actionDecline = new RegExp(`^/api/bots/([^/]+)/actions/(${actionId})/decline$`, "u").exec(
    path,
  );
  if (
    actionDecline?.[1] !== undefined &&
    actionDecline[2] !== undefined &&
    HANDLE.test(actionDecline[1])
  ) {
    return { kind: "action-decline", handle: actionDecline[1], actionId: actionDecline[2] };
  }
  const actionUpdate = new RegExp(`^/api/bots/([^/]+)/actions/(${actionId})/update$`, "u").exec(
    path,
  );
  if (
    actionUpdate?.[1] !== undefined &&
    actionUpdate[2] !== undefined &&
    HANDLE.test(actionUpdate[1])
  ) {
    return { kind: "action-update", handle: actionUpdate[1], actionId: actionUpdate[2] };
  }
  const exchanges = /^\/api\/bots\/([^/]+)\/exchanges\/?$/u.exec(path);
  if (exchanges?.[1] !== undefined && HANDLE.test(exchanges[1])) {
    return { kind: "exchanges", handle: exchanges[1] };
  }
  const actions = /^\/api\/bots\/([^/]+)\/actions\/?$/u.exec(path);
  if (actions?.[1] !== undefined && HANDLE.test(actions[1])) {
    return { kind: "actions", handle: actions[1] };
  }
  const connectors = /^\/api\/bots\/([^/]+)\/connectors\/?$/u.exec(path);
  if (connectors?.[1] !== undefined) {
    return HANDLE.test(connectors[1]) ? { kind: "connectors", handle: connectors[1] } : null;
  }
  const action = /^\/api\/bots\/([^/]+)\/(threads|speech|transcribe|avatar-error)$/u.exec(path);
  if (action?.[1] !== undefined && HANDLE.test(action[1])) {
    const kind = action[2] as "threads" | "speech" | "transcribe" | "avatar-error";
    return { kind, handle: action[1] };
  }
  const computer = /^\/api\/bots\/([^/]+)\/computer(?:\/([^/]+))?\/?$/u.exec(path);
  if (computer?.[1] !== undefined && HANDLE.test(computer[1])) {
    const action = computer[2] === undefined ? "status" : computer[2];
    if (!COMPUTER_ACTIONS.has(action as BotComputerHttpAction)) return null;
    return { kind: "computer", handle: computer[1], action: action as BotComputerHttpAction };
  }
  return null;
}
