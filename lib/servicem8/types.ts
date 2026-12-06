export type JobRecord = {
  uuid: string;
  jobNumber: string;
  status: string;
  address: string;
  description: string;
  companyName: string;
  companyUuid?: string;
  purchaseOrder?: string;
  /** Badge uuids (job.json `badges` is a JSON array string). */
  badges?: string[];
  categoryUuid?: string;
  active?: boolean;
  date?: string;
  /** ServiceM8 custom fields that look like site ids (NMI / meter), when the account has them. */
  customFields?: Record<string, string>;
};

export type NoteRecord = {
  uuid: string;
  note: string;
  createDate?: string;
};

export type AttachmentRecord = {
  uuid: string;
  name: string;
  fileType: string;
  contentType: string;
  /** When it was added to the job diary (ServiceM8 local time). Newest first in lists. */
  timestamp?: string;
  kind?: "image" | "pdf" | "other";
};

export type DownloadedFile = {
  bytes: Uint8Array;
  contentType: string;
  name: string;
};

export type UploadResult = {
  uuid: string;
  filename: string;
};

export type SaveResult = {
  attachment: UploadResult;
  noteUuid: string;
  mode: "mock" | "live";
};
