/** Custom field values (SPEC.md §3.1). Returns the normalised value or an error message. */
export type FieldType =
  "TEXT" | "NUMBER" | "SELECT" | "MULTI_SELECT" | "DATE" | "PERSON" | "URL" | "CHECKBOX";
export interface FieldOption {
  id: string;
  label: string;
}

export type FieldValueResult = { ok: true; value: unknown } | { ok: false; error: string };

export function validateFieldValue(
  type: FieldType,
  options: FieldOption[],
  raw: unknown,
  isPerson?: (id: string) => boolean,
): FieldValueResult {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: null };
  switch (type) {
    case "TEXT": {
      const v = String(raw).trim();
      return v.length > 2000
        ? { ok: false, error: "Keep text under 2,000 characters." }
        : { ok: true, value: v || null };
    }
    case "NUMBER": {
      const v = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, ""));
      return Number.isFinite(v) ? { ok: true, value: v } : { ok: false, error: "Enter a number." };
    }
    case "CHECKBOX":
      return { ok: true, value: raw === true || raw === "true" };
    case "DATE":
      return typeof raw === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(raw) &&
        !Number.isNaN(Date.parse(raw))
        ? { ok: true, value: raw }
        : { ok: false, error: "Enter a date." };
    case "URL":
      try {
        const u = new URL(String(raw));
        return u.protocol === "http:" || u.protocol === "https:"
          ? { ok: true, value: u.toString() }
          : { ok: false, error: "Use a web address starting with https://" };
      } catch {
        return { ok: false, error: "Use a web address starting with https://" };
      }
    case "SELECT":
      return options.some((o) => o.id === raw)
        ? { ok: true, value: raw }
        : { ok: false, error: "Choose one of the options." };
    case "MULTI_SELECT": {
      const ids = Array.isArray(raw) ? [...new Set(raw.map(String))] : [];
      return ids.every((id) => options.some((o) => o.id === id))
        ? { ok: true, value: ids.length ? ids : null }
        : { ok: false, error: "Choose from the options." };
    }
    case "PERSON":
      return typeof raw === "string" && (!isPerson || isPerson(raw))
        ? { ok: true, value: raw }
        : { ok: false, error: "Choose a member of this workspace." };
  }
}
