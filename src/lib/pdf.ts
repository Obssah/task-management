/**
 * A minimal PDF writer for report exports (SPEC.md §9): a title, a subtitle and tables of
 * text, on A4 pages with the standard Helvetica fonts. No images, no dependency. Text is
 * written in WinAnsi encoding; characters outside it become "?". Server-only.
 */
type Cell = string | number | null;

export interface PdfSection {
  heading: string;
  rows: Cell[][];
  /** The first row is a header row. */
  header?: boolean;
  note?: string;
}

const W = 595.28;
const H = 841.89;
const M = 48;
const LINE = 14;

// Approximate Helvetica widths (per 1000 em) for layout; exact enough to fit columns.
const narrow = new Set([..."iljtfI.,:;'|!()[] "]);
const wide = new Set([..."mwMW@%"]);
const charW = (c: string) =>
  narrow.has(c) ? 300 : wide.has(c) ? 850 : /[A-Z0-9]/.test(c) ? 640 : 540;
const textWidth = (s: string, size: number) =>
  ([...s].reduce((w, c) => w + charW(c), 0) * size) / 1000;

// WinAnsi for the few non-ASCII characters reports use.
const WIN: Record<string, number> = {
  "–": 0x96,
  "—": 0x97,
  "‘": 0x91,
  "’": 0x92,
  "“": 0x93,
  "”": 0x94,
  "…": 0x85,
  "•": 0x95,
  "€": 0x80,
  "×": 0xd7,
  "−": 0x2d,
};
function encode(s: string): string {
  let out = "";
  for (const c of s) {
    const code = c.codePointAt(0)!;
    const b =
      WIN[c] ?? (code < 0x20 ? 0x20 : code <= 0x7e || (code >= 0xa0 && code <= 0xff) ? code : 0x3f);
    const ch = String.fromCharCode(b);
    out +=
      ch === "(" || ch === ")" || ch === "\\"
        ? `\\${ch}`
        : b > 0x7e
          ? `\\${b.toString(8).padStart(3, "0")}`
          : ch;
  }
  return out;
}

function fit(s: string, size: number, max: number) {
  if (textWidth(s, size) <= max) return s;
  let t = s;
  while (t.length > 1 && textWidth(`${t}…`, size) > max) t = t.slice(0, -1);
  return `${t}…`;
}

export function pdf(doc: { title: string; subtitle?: string; sections: PdfSection[] }): Buffer {
  const pages: string[] = [];
  let ops: string[] = [];
  let y = H - M;
  const text = (s: string, x: number, size: number, bold = false, gray = false) =>
    ops.push(
      `BT /${bold ? "F2" : "F1"} ${size} Tf ${gray ? "0.35 g" : "0 g"} ${x.toFixed(1)} ${y.toFixed(1)} Td (${encode(s)}) Tj ET`,
    );
  const newPage = () => {
    if (ops.length) pages.push(ops.join("\n"));
    ops = [];
    y = H - M;
  };
  const need = (h: number) => {
    if (y - h < M) newPage();
  };

  text(doc.title, M, 18, true);
  y -= 22;
  if (doc.subtitle) {
    text(doc.subtitle, M, 10, false, true);
    y -= 20;
  }
  for (const sec of doc.sections) {
    need(LINE * 3);
    y -= 8;
    text(sec.heading, M, 12, true);
    y -= LINE + 2;
    if (sec.note) {
      text(fit(sec.note, 9, W - 2 * M), M, 9, false, true);
      y -= LINE;
    }
    const cols = Math.max(1, ...sec.rows.map((r) => r.length));
    // First column takes what it needs (up to half), the rest share the remainder.
    const firstW = Math.min(
      (W - 2 * M) / 2,
      Math.max(80, ...sec.rows.map((r) => textWidth(String(r[0] ?? ""), 9) + 12)),
    );
    const otherW = cols > 1 ? (W - 2 * M - firstW) / (cols - 1) : 0;
    sec.rows.forEach((row, i) => {
      need(LINE);
      const bold = !!sec.header && i === 0;
      row.forEach((cell, c) => {
        const s = cell === null ? "" : String(cell);
        const colW = c === 0 ? firstW : otherW;
        const x = c === 0 ? M : M + firstW + otherW * (c - 1);
        const shown = fit(s, 9, colW - 8);
        // Numbers right-aligned in their column.
        const right =
          typeof cell === "number" || (c > 0 && /^[-−]?[\d.,]+\s?(%|h|d|min)?$/.test(s));
        text(shown, right ? x + colW - 8 - textWidth(shown, 9) : x, 9, bold);
      });
      if (bold)
        ops.push(`0.8 G 0.5 w ${M} ${(y - 4).toFixed(1)} m ${W - M} ${(y - 4).toFixed(1)} l S`);
      y -= LINE;
    });
  }
  newPage();

  // Objects: 1 catalog, 2 pages, 3 F1, 4 F2, then per page: page + content.
  const objs: string[] = [];
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  objs.push(`<< /Type /Catalog /Pages 2 0 R >>`);
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objs.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);
  objs.push(
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`,
  );
  pages.forEach((content, i) => {
    const footer = `BT /F1 8 Tf 0.45 g ${M} 28 Td (${encode(`${doc.title} · page ${i + 1} of ${pages.length}`)}) Tj ET`;
    const stream = `${content}\n${footer}`;
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
    );
    objs.push(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  });
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
