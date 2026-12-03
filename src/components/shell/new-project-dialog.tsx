"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import { createProjectAction, listTemplatesAction } from "@/app/actions/tasks";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export function NewProjectDialog({
  workspace,
  onClose,
}: {
  workspace: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  useEffect(() => {
    if (workspace) void listTemplatesAction(workspace.id, "PROJECT").then(setTemplates);
  }, [workspace]);
  const suggested =
    name
      .replace(/[^A-Za-z0-9 ]/g, "")
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .toUpperCase()
      .slice(0, 4) ||
    name
      .replace(/[^A-Za-z]/g, "")
      .slice(0, 3)
      .toUpperCase();
  return (
    <Modal
      open={!!workspace}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setError(null);
          setName("");
          setKey("");
          setKeyEdited(false);
        }
      }}
      title={`New project in ${workspace?.name ?? ""}`}
    >
      <form
        className="grid gap-3"
        action={async (f) => {
          if (!workspace) return;
          const r = await createProjectAction(
            workspace.id,
            name,
            keyEdited ? key : suggested,
            String(f.get("template") || "") || null,
          );
          if (!r.ok) return setError(r.error);
          onClose();
          toast("Project created");
          router.push(`/projects/${r.id}`);
          router.refresh();
        }}
      >
        {error && (
          <p
            role="alert"
            className="border-danger/30 bg-danger-subtle text-danger rounded-md border px-3 py-2 text-sm"
          >
            {error}
          </p>
        )}
        <label className="grid gap-1">
          <span className="text-sm font-medium">Name</span>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={80}
            autoFocus
          />
        </label>
        <label className="grid gap-1">
          <span className="text-sm font-medium">Key</span>
          <Input
            value={keyEdited ? key : suggested}
            onChange={(e) => {
              setKeyEdited(true);
              setKey(e.target.value.toUpperCase());
            }}
            required
            maxLength={6}
            aria-describedby="key-hint"
            className="w-32 uppercase"
          />
          <span id="key-hint" className="text-fg-subtle text-xs">
            Task numbers start with it, like {keyEdited ? key || "KEY" : suggested || "KEY"}-1.
          </span>
        </label>
        {templates.length > 0 && (
          <label className="grid gap-1">
            <span className="text-sm font-medium">Start from</span>
            <select
              name="template"
              defaultValue=""
              className="border-border-strong bg-bg-elevated text-fg h-8 rounded-md border px-2 text-sm"
            >
              <option value="">Empty project</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  Template: {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Create project
          </Button>
        </div>
      </form>
    </Modal>
  );
}
