// Local tape jobs (Rust): bundle download/verify for archive jobs, verify + upload for restore
// jobs. File bytes never pass through the webview.
import { call } from "../api/client";
import type { ArchiveStatusInfo, RestoreStatusInfo } from "../api/providerTypes";

export const pjob = {
  archiveDownload: (jobId: string, folder: string) => call<void>("pjob_archive_download", { jobId, folder }),
  archiveVerify: (jobId: string, folder: string) => call<void>("pjob_archive_verify", { jobId, folder }),
  archiveStatus: (jobId: string) => call<ArchiveStatusInfo>("pjob_archive_status", { jobId }),
  archiveCancel: (jobId: string) => call<void>("pjob_archive_cancel", { jobId }),
  restoreVerify: (jobId: string, folder: string) => call<void>("pjob_restore_verify", { jobId, folder }),
  restoreUpload: (jobId: string) => call<void>("pjob_restore_upload", { jobId }),
  restoreStatus: (jobId: string) => call<RestoreStatusInfo>("pjob_restore_status", { jobId }),
  restoreCancel: (jobId: string) => call<void>("pjob_restore_cancel", { jobId }),
};

/** Event carrying a JobProgress payload for archive/restore jobs. */
export const PJOB_EVENT = "provider-job-progress";
