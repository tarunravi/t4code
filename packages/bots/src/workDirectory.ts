const PROJECTS_MARKER = "/personal/projects/";

/**
 * The Second Brain project that holds this workspace.
 * `.../personal/projects/forge/bot` is the forge project, so a bot created
 * from it lands in `.../personal/projects/forge/<handle>/`, not inside `bot/`.
 * A workspace that is not under `personal/projects` has no brain folder.
 */
export function brainProjectDirectory(workspaceRoot: string): string | null {
  const normalized = workspaceRoot.replace(/\\/g, "/").replace(/\/+$/u, "");
  const at = normalized.indexOf(PROJECTS_MARKER);
  if (at < 0) return null;
  const rest = normalized.slice(at + PROJECTS_MARKER.length);
  const project = rest.split("/").find((part) => part.length > 0);
  if (project === undefined) return null;
  return normalized.slice(0, at + PROJECTS_MARKER.length + project.length);
}
