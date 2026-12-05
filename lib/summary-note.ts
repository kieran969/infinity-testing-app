import { getTemplate, sectionsFor, stringCountFrom } from "@/lib/sheets/load";
import type { FieldValue } from "@/lib/sheets/types";

function val(values: Record<string, FieldValue>, id: string): string {
  return values[id]?.value?.trim() || "";
}

export function buildSummaryNote(input: {
  templateId: string;
  jobNumber: string;
  address: string;
  values: Record<string, FieldValue>;
  filename: string;
  aiReview?: string;
  includeAiReview?: boolean;
}): string {
  const template = getTemplate(input.templateId);
  const result = val(input.values, "overallResult");
  const headline = result === "pass" ? "PASS" : result === "fail" ? "FAIL" : "RECORDED";
  const lines = [
    `Commissioning sheet (${template?.name || input.templateId}): ${headline}`,
    `Job ${input.jobNumber} — ${input.address}`,
  ];
  const count = stringCountFrom(input.values);
  const hasStrings = sectionsFor(input.templateId).some((s) => s.id === "pv-strings");
  if (hasStrings) {
    for (let i = 1; i <= count; i++) {
      const voc = val(input.values, `s${i}.vocMeasured`);
      const exp = val(input.values, `s${i}.vocExpected`);
      const isc = val(input.values, `s${i}.iscMeasured`);
      if (voc || isc) {
        lines.push(
          `String ${i}: Voc ${voc || "—"} V${exp ? ` (expected ${exp} V)` : ""}, Isc/current ${isc || "—"} A, IR+ ${val(input.values, `s${i}.irPos`) || "—"} MΩ, IR- ${val(input.values, `s${i}.irNeg`) || "—"} MΩ`,
        );
      }
    }
  }
  const rcd = val(input.values, "rcdTripMs");
  if (rcd) lines.push(`RCD trip ${rcd} ms at ${val(input.values, "rcdRating") || "rated IΔn"}`);
  const anti = val(input.values, "antiIslandMs");
  if (anti) lines.push(`Anti-islanding ${anti} ms — ${val(input.values, "antiIslandPass") || "recorded"}`);
  const parallel = val(input.values, "noParallelMen");
  if (parallel) lines.push(`No parallel MEN: ${parallel}${input.values.noParallelMen?.note ? ` (${input.values.noParallelMen.note})` : ""}`);
  const defects = val(input.values, "defects");
  lines.push(`Defects: ${defects || "not recorded"}`);
  if (input.includeAiReview && input.aiReview) {
    lines.push(`AI review (guidance only): ${input.aiReview.replace(/\s+/g, " ").slice(0, 400)}`);
  }
  lines.push(`Sheet: ${input.filename}`);
  return lines.join("\n");
}

export function pdfFilename(jobNumber: string, templateId: string, when = new Date()): string {
  const day = when.toISOString().slice(0, 10);
  const safeJob = jobNumber.replace(/[^A-Za-z0-9_-]+/g, "") || "job";
  return `Infinity-Commissioning-${safeJob}-${templateId}-${day}.pdf`;
}
