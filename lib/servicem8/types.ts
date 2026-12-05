export type JobRecord = {
  uuid: string;
  jobNumber: string;
  status: string;
  address: string;
  description: string;
  companyName: string;
  companyUuid?: string;
  purchaseOrder?: string;
  active?: boolean;
  date?: string;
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
