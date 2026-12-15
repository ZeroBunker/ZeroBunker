import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Dialog, TextField } from "@zerobunker/ui";
import type { Tape, TapeInput } from "../../api/providerTypes";
import { isCode } from "../../lib/errors";
import { providerApi } from "../api";
import { ErrorNotice } from "../common/ui";

/** Native (uncompressed) capacity per LTO generation, decimal TB. */
export const LTO_CAPACITY_TB: Record<string, number> = { "LTO-6": 2.5, "LTO-7": 6, "LTO-8": 12, "LTO-9": 18, "LTO-10": 30 };

function tbToBytes(s: string): number | null {
  const n = Number(s.trim().replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 1e12);
}

/** Register a tape (no `tape`) or edit one. Calls `onSaved` with the stored tape. */
export function TapeDialog({
  open,
  tape,
  onClose,
  onSaved,
}: {
  open: boolean;
  tape?: Tape | null;
  onClose: () => void;
  onSaved: (t: Tape) => void;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const [label, setLabel] = useState("");
  const [generation, setGeneration] = useState("LTO-9");
  const [capacity, setCapacity] = useState("18");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [labelErr, setLabelErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setLabelErr(null);
    setLabel(tape?.label ?? "");
    setGeneration(tape?.generation ?? "LTO-9");
    setCapacity(tape ? String(tape.capacity_bytes / 1e12) : "18");
    setLocation(tape?.location ?? "");
    setNotes(tape?.notes ?? "");
  }, [open, tape]);

  const capBytes = tbToBytes(capacity);
  const valid = label.trim().length > 0 && label.trim().length <= 32 && generation.trim() && capBytes !== null;

  const save = async () => {
    if (!valid || capBytes === null) return;
    setBusy(true);
    setErr(null);
    setLabelErr(null);
    const body: TapeInput = {
      label: label.trim().toUpperCase(),
      generation: generation.trim(),
      capacity_bytes: capBytes,
      location: location.trim(),
      notes: notes.trim(),
    };
    try {
      const saved = tape ? await providerApi.updateTape(tape.id, body) : await providerApi.createTape(body);
      onSaved(saved);
    } catch (e) {
      if (isCode(e, "label_taken", "barcode_taken")) setLabelErr(t("provider.tapes.labelTaken"));
      else setErr(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={tape ? t("provider.tapes.editTitle", { label: tape.label }) : t("provider.tapes.registerTitle")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" onClick={save} busy={busy} disabled={!valid}>
            {tape ? t("common.save") : t("provider.tapes.register")}
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="kv-stack"
        style={{ gap: 16 }}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <TextField
          label={t("provider.tapes.label")}
          mono
          value={label}
          maxLength={32}
          onChange={(e) => setLabel(e.target.value.toUpperCase())}
          hint={t("provider.tapes.labelHint")}
          error={labelErr ?? undefined}
        />
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 160px" }}>
            <TextField
              label={t("provider.tapes.generation")}
              value={generation}
              list={listId}
              onChange={(e) => {
                setGeneration(e.target.value);
                const cap = LTO_CAPACITY_TB[e.target.value.trim().toUpperCase()];
                if (cap && !tape) setCapacity(String(cap));
              }}
            />
            <datalist id={listId}>
              {Object.keys(LTO_CAPACITY_TB).map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </div>
          <div style={{ flex: "1 1 160px" }}>
            <TextField
              label={t("provider.tapes.capacityTb")}
              mono
              inputMode="decimal"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              error={capBytes === null ? t("provider.tapes.capacityInvalid") : undefined}
            />
          </div>
        </div>
        <TextField label={t("provider.tapes.location")} value={location} maxLength={200} onChange={(e) => setLocation(e.target.value)} />
        <TextField label={t("provider.tapes.notes")} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
        <ErrorNotice error={err} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
