"use client";

import { useRef, useState } from "react";
import { Video } from "lucide-react";
import { Button, Modal } from "./ui";
import { ExerciseVideoInput } from "./ExerciseVideoInput";
import { useToast } from "./toast";
import { useMode } from "@/lib/mode";
import { cn } from "@/lib/cn";
import { errorMessage } from "@/lib/format";
import { deleteStoredVideo } from "@/lib/videoUpload";

/** Bouton « Ajouter une vidéo » sous un exercice : vidéo propre à ce programme uniquement. */
export function ProgramVideoButton({ url, title, onChange }: { url: string | null | undefined; title: string; onChange: (url: string | null) => Promise<void> }) {
  const isClient = useMode() === "client";
  const [open, setOpen] = useState(false);
  if (isClient) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition",
          url ? "border-royal-500/50 bg-royal-600/15 text-royal-200 hover:bg-royal-600/25" : "border-dashed border-ink-600 text-ink-300 hover:border-royal-500 hover:text-white",
        )}
      >
        <Video className="h-3.5 w-3.5" />
        {url ? "Vidéo de ce programme · modifier" : "Ajouter une vidéo"}
      </button>
      {open && <ProgramVideoModal initial={url ?? ""} title={title} onChange={onChange} onClose={() => setOpen(false)} />}
    </>
  );
}

function ProgramVideoModal({ initial, title, onChange, onClose }: { initial: string; title: string; onChange: (url: string | null) => Promise<void>; onClose: () => void }) {
  const toast = useToast();
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const uploaded = useRef<string[]>([]);

  async function save() {
    const next = value.trim() || null;
    setSaving(true);
    try {
      await onChange(next);
      // Ménage : ancienne vidéo remplacée et envois non gardés
      const stale = [...uploaded.current, initial].filter((u) => u && u !== next);
      stale.forEach((u) => deleteStoredVideo(u).catch(() => {}));
      toast.success(next ? "Vidéo enregistrée pour ce programme." : "Vidéo retirée.");
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  function cancel() {
    if (busy) return;
    uploaded.current.forEach((u) => deleteStoredVideo(u).catch(() => {}));
    onClose();
  }

  return (
    <Modal
      open
      onClose={cancel}
      title="Vidéo de l'exercice"
      footer={
        <>
          <Button variant="ghost" onClick={cancel} disabled={busy}>Annuler</Button>
          <Button onClick={save} loading={saving} disabled={busy || value === initial}>Enregistrer</Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-ink-400">
        <span className="font-medium text-ink-100">{title}</span> — <span className="font-medium text-ink-200">uniquement dans ce programme</span>. Elle remplace la vidéo
        habituelle de l&apos;exercice pour ce client ; les autres programmes ne sont pas touchés.
      </p>
      <ExerciseVideoInput value={value} onChange={setValue} title={title} onUploaded={(u) => uploaded.current.push(u)} onBusy={setBusy} />
    </Modal>
  );
}
