/**
 * Rich-text descriptions (SPEC.md Tech stack): Tiptap/ProseMirror JSON, sanitised on the
 * server. Unknown nodes and marks are dropped, links are limited to http(s) and mailto, and
 * size and depth are bounded. Returns the clean document and its plain text for search.
 */
export interface DocNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

const BLOCKS = new Set([
  "doc",
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "listItem",
  "taskList",
  "taskItem",
  "codeBlock",
  "blockquote",
  "horizontalRule",
  "hardBreak",
  "mention",
  "text",
]);
const MARKS = new Set(["bold", "italic", "strike", "code", "underline", "link"]);
const MAX_BYTES = 200_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DEPTH = 20;

function safeHref(href: unknown): string | null {
  if (typeof href !== "string" || href.length > 2000) return null;
  try {
    const u = new URL(href);
    return u.protocol === "http:" || u.protocol === "https:" || u.protocol === "mailto:"
      ? u.toString()
      : null;
  } catch {
    return null;
  }
}

function cleanAttrs(
  type: string,
  attrs: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!attrs) return undefined;
  if (type === "heading") {
    const level = Number(attrs.level);
    return { level: level >= 1 && level <= 3 ? level : 2 };
  }
  if (type === "taskItem") return { checked: attrs.checked === true };
  if (type === "mention") {
    const id = typeof attrs.id === "string" && UUID.test(attrs.id) ? attrs.id : null;
    const label = typeof attrs.label === "string" ? attrs.label.slice(0, 80) : "";
    return id && label ? { id, label } : undefined;
  }
  if (type === "orderedList") {
    const start = Number(attrs.start);
    return Number.isInteger(start) && start > 0 && start < 100_000 ? { start } : undefined;
  }
  if (type === "codeBlock") {
    const language =
      typeof attrs.language === "string" && /^[a-z0-9+#-]{1,20}$/i.test(attrs.language)
        ? attrs.language
        : null;
    return language ? { language } : undefined;
  }
  return undefined;
}

function clean(node: unknown, depth: number): DocNode | null {
  if (!node || typeof node !== "object" || depth > MAX_DEPTH) return null;
  const n = node as DocNode;
  if (typeof n.type !== "string" || !BLOCKS.has(n.type)) return null;
  if (n.type === "text") {
    if (typeof n.text !== "string" || n.text.length === 0) return null;
    const marks = (Array.isArray(n.marks) ? n.marks : [])
      .filter((m) => m && MARKS.has(m.type))
      .map((m) => {
        if (m.type !== "link") return { type: m.type };
        const href = safeHref(m.attrs?.href);
        return href
          ? { type: "link", attrs: { href, rel: "noopener noreferrer nofollow", target: "_blank" } }
          : null;
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);
    return { type: "text", text: n.text, ...(marks.length ? { marks } : {}) };
  }
  if (n.type === "mention") {
    const a = cleanAttrs("mention", n.attrs);
    // A mention without a valid person is just text (§7.1).
    if (!a) {
      const label = typeof n.attrs?.label === "string" ? n.attrs.label.slice(0, 80) : "";
      return label ? { type: "text", text: `@${label}` } : null;
    }
    return { type: "mention", attrs: a };
  }
  const out: DocNode = { type: n.type };
  const attrs = cleanAttrs(n.type, n.attrs);
  if (attrs) out.attrs = attrs;
  if (Array.isArray(n.content)) {
    const kids = n.content.map((c) => clean(c, depth + 1)).filter((c): c is DocNode => c !== null);
    if (kids.length) out.content = kids;
  }
  return out;
}

function textOf(node: DocNode): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  if (node.type === "mention") return `@${String(node.attrs?.label ?? "")}`;
  const inner = (node.content ?? []).map(textOf).join("");
  return ["paragraph", "heading", "listItem", "taskItem", "codeBlock", "blockquote"].includes(
    node.type,
  )
    ? `${inner}\n`
    : inner;
}

export type SanitizeResult =
  { ok: true; doc: DocNode | null; text: string } | { ok: false; error: string };

export function sanitizeDoc(input: unknown): SanitizeResult {
  if (input == null) return { ok: true, doc: null, text: "" };
  const size = JSON.stringify(input).length;
  if (size > MAX_BYTES)
    return {
      ok: false,
      error: "The description is too long. Keep it under about 100 pages of text.",
    };
  const doc = clean(input, 0);
  if (!doc || doc.type !== "doc") return { ok: false, error: "The description couldn’t be read." };
  const text = textOf(doc)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { ok: true, doc: text ? doc : null, text };
}

/** Plain text → a minimal document (used by templates and quick add). */
export function docFromText(text: string): DocNode | null {
  const paras = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!paras.length) return null;
  return {
    type: "doc",
    content: paras.map((p) => ({ type: "paragraph", content: [{ type: "text", text: p }] })),
  };
}

/** People mentioned in a (sanitised) document, in order, without repeats. */
export function mentionIds(doc: DocNode | null): string[] {
  const out: string[] = [];
  const walk = (n: DocNode) => {
    if (n.type === "mention" && typeof n.attrs?.id === "string" && !out.includes(n.attrs.id))
      out.push(n.attrs.id);
    n.content?.forEach(walk);
  };
  if (doc) walk(doc);
  return out;
}

/**
 * §7.1 / §14: mentions of anyone not in `allowed` become plain text ("@Name") and notify
 * no one. Returns a new document.
 */
export function keepMentions(doc: DocNode, allowed: ReadonlySet<string>): DocNode {
  const map = (n: DocNode): DocNode => {
    if (n.type === "mention") {
      const id = String(n.attrs?.id ?? "");
      return allowed.has(id) ? n : { type: "text", text: `@${String(n.attrs?.label ?? "")}` };
    }
    return n.content ? { ...n, content: n.content.map(map) } : n;
  };
  return map(doc);
}
