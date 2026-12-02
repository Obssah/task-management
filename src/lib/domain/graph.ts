/** Dependency and hierarchy checks (SPEC.md §3.1, §3.2, §13 edge cases). */

/**
 * Would adding blocking → blocked create a cycle? `blockersOf(id)` returns the ids that block
 * `id`. A cycle exists if `blocking` is already (transitively) blocked by `blocked`.
 */
export async function createsCycle(
  blocking: string,
  blocked: string,
  blockersOf: (id: string) => Promise<readonly string[]>,
  limit = 10_000,
): Promise<boolean> {
  if (blocking === blocked) return true;
  const seen = new Set<string>();
  const queue = [blocking];
  while (queue.length) {
    const id = queue.shift()!;
    if (id === blocked) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    if (seen.size > limit) return true; // refuse rather than risk an unbounded walk
    queue.push(...(await blockersOf(id)));
  }
  return false;
}

/** Depth of a node given a parent lookup (root = 1). Detects loops in bad data. */
export async function depthOf(
  id: string,
  parentOf: (id: string) => Promise<string | null>,
  max = 50,
): Promise<number> {
  let depth = 1;
  let current = await parentOf(id);
  const seen = new Set([id]);
  while (current) {
    if (seen.has(current) || depth > max) throw new Error("hierarchy loop");
    seen.add(current);
    depth += 1;
    current = await parentOf(current);
  }
  return depth;
}
