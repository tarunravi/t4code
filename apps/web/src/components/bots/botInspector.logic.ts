/** Scheduled tasks already bound to this bot's thread. Other threads stay out. */
export function routinesForBot<T extends { readonly threadId: string | null }>(
  tasks: readonly T[],
  threadId: string | null,
): readonly T[] {
  if (threadId === null) return [];
  return tasks.filter((task) => task.threadId === threadId);
}
