// What a path in a product's repository may look like, wherever one is handed over.
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

/** A plain repository-relative file path: no "..", ".", empty or hidden segments, no leading slash. */
export function plainPath(path: string): boolean {
  if (path.length === 0 || path.length > 300 || path.startsWith("/") || path.endsWith("/")) return false;
  return path.split("/").every((s) => SEGMENT.test(s));
}
