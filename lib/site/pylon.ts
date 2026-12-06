import { readEnv } from "@/lib/env";

/**
 * Pylon (formerly Pylon Observer) public API, read-only, optional. Needs a team API token with the `read` permission
 * (Pylon → Team settings → API settings; Pylon support enables API access) in the PYLON_API_TOKEN secret.
 * The API exposes design summaries only (no panel geometry): latest panel snapshot image, proposal PDF, site plan PDF,
 * single line diagram. Without a token the brief falls back to the Pylon PDF/image attached to the ServiceM8 job.
 */
export type PylonDesign = {
  projectId: string;
  designId: string;
  title: string;
  dcKw: number | null;
  storageKwh: number | null;
  snapshotUrl: string;
  proposalPdfUrl: string;
  sitePlanPdfUrl: string;
  sldPdfUrl: string;
  matchedBy: "reference" | "address";
};

const API = "https://api.getpylon.com/v1";
const cache = new Map<string, { at: number; value: PylonDesign | null }>();
const TTL = 10 * 60 * 1000;

export function pylonEnabled(): boolean {
  return Boolean(readEnv("PYLON_API_TOKEN"));
}

type JsonApi = { data?: unknown; included?: unknown[] };
async function get(path: string, fetchImpl: typeof fetch): Promise<JsonApi | null> {
  const res = await fetchImpl(`${API}/${path}`, { headers: { Authorization: `Bearer ${readEnv("PYLON_API_TOKEN")}`, Accept: "application/vnd.api+json" } });
  if (!res.ok) return null;
  return (await res.json()) as JsonApi;
}

const norm = (s: string) => s.toLowerCase().replace(/\b(street|st|road|rd|avenue|ave|court|ct|way|drive|dr|place|pl|crescent|cres|lane|ln)\b/g, "").replace(/[^a-z0-9]/g, "");

export function addressKey(address: string): string {
  // "14 Banksia Court, Scarborough WA 6019" -> "14banksia" (number + street name)
  const first = address.split(",")[0] || address;
  return norm(first);
}

type Rec = { id: string; attributes?: Record<string, unknown>; relationships?: Record<string, { data?: { id: string } | null }> };

async function designFor(project: Rec, matchedBy: PylonDesign["matchedBy"], fetchImpl: typeof fetch): Promise<PylonDesign | null> {
  const primary = project.relationships?.primary_design?.data?.id;
  const path = primary
    ? `solar_designs/${encodeURIComponent(primary)}?fields[solar_designs]=title,summary`
    : `solar_designs?filter[project]=${encodeURIComponent(project.id)}&fields[solar_designs]=title,summary`;
  const body = await get(path, fetchImpl);
  const rec = (Array.isArray(body?.data) ? (body?.data as Rec[])[0] : (body?.data as Rec)) || null;
  if (!rec) return null;
  const a = rec.attributes || {};
  const s = (a.summary || {}) as Record<string, unknown>;
  const url = (k: string) => (typeof s[k] === "string" && /^https:\/\//.test(String(s[k])) ? String(s[k]) : "");
  return {
    projectId: project.id,
    designId: rec.id,
    title: String(a.title || ""),
    dcKw: s.dc_output_kw == null ? null : Number(s.dc_output_kw),
    storageKwh: s.storage_kwh == null ? null : Number(s.storage_kwh),
    snapshotUrl: url("latest_snapshot_url"),
    proposalPdfUrl: url("pdf_proposal_url"),
    sitePlanPdfUrl: url("pv_site_information_url"),
    sldPdfUrl: url("single_line_diagram_pdf_url"),
    matchedBy,
  };
}

/** Find the job's Pylon design: project reference number = ServiceM8 job number first, then the street address. */
export async function findPylonDesign(jobNumber: string, address: string, fetchImpl: typeof fetch = fetch): Promise<PylonDesign | null> {
  if (!pylonEnabled()) return null;
  const key = `${jobNumber}|${address}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  let value: PylonDesign | null = null;
  try {
    const byRef = await get(`solar_projects?filter[reference_number]=${encodeURIComponent(jobNumber)}&filter[is_archived]=any`, fetchImpl);
    const ref = (byRef?.data as Rec[] | undefined)?.[0];
    if (ref) value = await designFor(ref, "reference", fetchImpl);
    if (!value && address) {
      const want = addressKey(address);
      const recent = await get(`solar_projects?filter[acceptance]=is_accepted&filter[created_at.within]=P365D&sort=created_at.desc`, fetchImpl);
      const match = ((recent?.data as Rec[] | undefined) || []).find((p) => {
        const sa = (p.attributes?.site_address || {}) as Record<string, unknown>;
        const line = String(sa.line1 || sa.street || sa.address_line_1 || "");
        return line && addressKey(line) === want;
      });
      if (match) value = await designFor(match, "address", fetchImpl);
    }
  } catch {
    value = null;
  }
  cache.set(key, { at: Date.now(), value });
  return value;
}
