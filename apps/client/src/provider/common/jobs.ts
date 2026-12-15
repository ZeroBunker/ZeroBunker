import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { RUNNING_PHASES, type JobProgress } from "../../api/providerTypes";
import { PJOB_EVENT } from "../native";

/** Live progress of a local archive/restore job (from `provider-job-progress` events). */
export function useJobProgress(kind: "archive" | "restore", jobId: string, initial: JobProgress | null) {
  const [p, setP] = useState<JobProgress | null>(initial);
  useEffect(() => setP(initial), [initial]);
  useEffect(() => {
    const un = listen<JobProgress>(PJOB_EVENT, (e) => {
      if (e.payload.kind === kind && e.payload.job_id === jobId) setP(e.payload);
    });
    return () => {
      void un.then((f) => f());
    };
  }, [kind, jobId]);
  return p;
}

export function isRunning(p: JobProgress | null | undefined): boolean {
  return !!p && RUNNING_PHASES.includes(p.phase);
}

/** Native folder picker; null when cancelled. */
export async function pickFolder(title: string, defaultPath?: string): Promise<string | null> {
  const r = await open({ directory: true, multiple: false, title, defaultPath });
  return typeof r === "string" ? r : null;
}

export function reveal(path: string) {
  void revealItemInDir(path).catch(() => undefined);
}
