/**
 * Form registry. Every field document in the app is one FormDefinition.
 * To add a form: create config/forms/<name>.ts exporting a FormDefinition, then add it to FORMS below.
 * See README "Adding a form".
 */
import templatesJson from "@/config/templates/templates.json";
import type { TemplateDef } from "@/lib/sheets/types";
import type { FormDefinition } from "./registry-types";
import { solarReportDefinitions } from "./solar-report";
import { solarTestingDefinitions } from "./solar-testing";
import { nocEsc } from "./noc-esc";
import { programmedTake5 } from "./take5-pfm";
import { solarInstallTake5 } from "./take5-solar";
import { warrantyClaim } from "./warranty-claim";

const commissioning = (templatesJson as TemplateDef[]).filter((t) => ["solar", "battery", "solar-battery"].includes(t.id));

export const FORMS: FormDefinition[] = [
  programmedTake5,
  solarInstallTake5,
  ...solarReportDefinitions(commissioning),
  ...solarTestingDefinitions(commissioning),
  nocEsc,
  warrantyClaim,
];

export type { FormDefinition, FormJob } from "./registry-types";
