/**
 * The folder, relative to a Second Brain vault, that holds its projects. A
 * server can point it elsewhere with `T3CODE_BOT_PROJECTS_DIR`.
 */
export const DEFAULT_BOT_PROJECTS_DIR = "personal/projects";

const projectsMarker = (projectsDir: string): string | null => {
  const trimmed = projectsDir.replace(/\\/g, "/").replace(/^\/+|\/+$/gu, "");
  return trimmed.length === 0 ? null : `/${trimmed}/`;
};

/**
 * The Second Brain project that holds this workspace.
 * `.../personal/projects/forge/bot` is the forge project, so a bot created
 * from it lands in `.../personal/projects/forge/<handle>/`, not inside `bot/`.
 * A workspace that is not under the projects folder has no brain folder.
 */
export function brainProjectDirectory(
  workspaceRoot: string,
  projectsDir: string = DEFAULT_BOT_PROJECTS_DIR,
): string | null {
  const PROJECTS_MARKER = projectsMarker(projectsDir);
  if (PROJECTS_MARKER === null) return null;
  const normalized = workspaceRoot.replace(/\\/g, "/").replace(/\/+$/u, "");
  const at = normalized.indexOf(PROJECTS_MARKER);
  if (at < 0) return null;
  const rest = normalized.slice(at + PROJECTS_MARKER.length);
  const project = rest.split("/").find((part) => part.length > 0);
  if (project === undefined) return null;
  return normalized.slice(0, at + PROJECTS_MARKER.length + project.length);
}
