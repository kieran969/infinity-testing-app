export type ServiceMode = "mock" | "live";
export type VisionMode = "openai" | "anthropic" | "mock" | "none";

export function serviceMode(): ServiceMode {
  const forced = process.env.SERVICEM8_MODE;
  if (forced === "mock" || forced === "live") return forced;
  if (process.env.SERVICEM8_API_KEY || process.env.SERVICEM8_ACCESS_TOKEN) return "live";
  return "mock";
}

export function visionMode(): VisionMode {
  const forced = process.env.VISION_PROVIDER;
  if (forced === "none" || forced === "mock") return forced;
  if (forced === "openai") return process.env.OPENAI_API_KEY ? "openai" : "none";
  if (forced === "anthropic") return process.env.ANTHROPIC_API_KEY ? "anthropic" : "none";
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (serviceMode() === "mock") return "mock";
  return "none";
}

export function demoPin(): string | null {
  if (serviceMode() !== "mock") return null;
  return process.env.APP_PIN || "2468";
}

export function apiBase(): string {
  return (process.env.SERVICEM8_API_BASE || "https://api.servicem8.com/api_1.0").replace(/\/$/, "");
}
