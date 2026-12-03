import type { ReactNode } from "react";

interface Node {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Node[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

/**
 * Read-only rendering of a sanitised description as React elements. Never uses raw HTML, so
 * nothing in stored content can run as script.
 */
export function RichTextView({ doc }: { doc: unknown }) {
  if (!doc || typeof doc !== "object") return null;
  return <div className="prose-task">{render(doc as Node, "r")}</div>;
}

function render(n: Node, key: string): ReactNode {
  const kids = (n.content ?? []).map((c, i) => render(c, `${key}.${i}`));
  switch (n.type) {
    case "doc":
      return <>{kids}</>;
    case "paragraph":
      return <p key={key}>{kids}</p>;
    case "heading": {
      const level = Number(n.attrs?.level ?? 2);
      return level === 1 ? (
        <h3 key={key}>{kids}</h3>
      ) : level === 2 ? (
        <h4 key={key}>{kids}</h4>
      ) : (
        <h5 key={key}>{kids}</h5>
      );
    }
    case "bulletList":
      return <ul key={key}>{kids}</ul>;
    case "orderedList":
      return <ol key={key}>{kids}</ol>;
    case "listItem":
      return <li key={key}>{kids}</li>;
    case "taskList":
      return (
        <ul key={key} className="task-list">
          {kids}
        </ul>
      );
    case "taskItem":
      return (
        <li key={key} className="flex gap-2">
          <input
            type="checkbox"
            checked={n.attrs?.checked === true}
            readOnly
            aria-label={n.attrs?.checked ? "Done" : "Not done"}
            className="mt-1"
          />
          <div>{kids}</div>
        </li>
      );
    case "codeBlock":
      return (
        <pre key={key}>
          <code>{kids}</code>
        </pre>
      );
    case "blockquote":
      return <blockquote key={key}>{kids}</blockquote>;
    case "horizontalRule":
      return <hr key={key} />;
    case "hardBreak":
      return <br key={key} />;
    case "mention":
      return (
        <span
          key={key}
          className="text-accent-text font-medium"
          data-mention={String(n.attrs?.id ?? "")}
        >
          @{String(n.attrs?.label ?? "")}
        </span>
      );
    case "text": {
      let el: ReactNode = n.text ?? "";
      for (const m of n.marks ?? []) {
        if (m.type === "bold") el = <strong>{el}</strong>;
        else if (m.type === "italic") el = <em>{el}</em>;
        else if (m.type === "strike") el = <s>{el}</s>;
        else if (m.type === "underline") el = <u>{el}</u>;
        else if (m.type === "code") el = <code>{el}</code>;
        else if (
          m.type === "link" &&
          typeof m.attrs?.href === "string" &&
          /^(https?:|mailto:)/.test(m.attrs.href)
        ) {
          el = (
            <a href={m.attrs.href} target="_blank" rel="noopener noreferrer nofollow">
              {el}
            </a>
          );
        }
      }
      return <span key={key}>{el}</span>;
    }
    default:
      return null;
  }
}
