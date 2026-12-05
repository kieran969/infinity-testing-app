export type Gps = { lat: number; lng: number; acc?: number };

export type BreakRec = { start?: string; end?: string; minutes?: number; late?: boolean };

export type Entry = {
  id: number;
  staffId: string;
  day: string;
  startAt: string | null;
  endAt: string | null;
  startGps: Gps | null;
  endGps: Gps | null;
  startGpsNote: string | null;
  endGpsNote: string | null;
  startLate: boolean;
  endLate: boolean;
  startSource: string | null;
  endSource: string | null;
  breaks: BreakRec[];
  note: string | null;
  edited: boolean;
  updatedAt: string;
};

export type LeaveType = "sick" | "annual" | "personal" | "unpaid";
export type LeaveStatus = "approved" | "pending" | "declined" | "cancelled";

export type Leave = {
  id: number;
  staffId: string;
  type: LeaveType;
  startDay: string;
  endDay: string;
  partDay: boolean;
  hours: number | null;
  note: string;
  status: LeaveStatus;
  hasCertificate: boolean;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  sm8Status: string | null;
  sm8Payload: string | null;
  createdAt: string;
};

export type AuditRow = {
  id: number;
  at: string;
  actor: string;
  staffId: string;
  entity: string;
  entityId: string;
  action: string;
  before: string | null;
  after: string | null;
  reason: string | null;
};

export type PushSub = { staffId: string; endpoint: string; p256dh: string; auth: string; createdAt: string; ua?: string | null };

export const LEAVE_LABEL: Record<LeaveType, string> = {
  sick: "Sick",
  annual: "Annual",
  personal: "Personal/Carer's",
  unpaid: "Unpaid",
};

export class ValidationError extends Error {
  status = 422;
  constructor(public issues: Record<string, string>) {
    super(Object.values(issues)[0] || "Check the form.");
  }
}
