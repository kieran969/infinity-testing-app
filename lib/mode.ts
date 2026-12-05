import { readEnv } from "./env";

export type ServiceMode = "mock" | "live";
export type VisionMode = "openai" | "anthropic" | "mock" | "none";

/**
 * A ServiceM8 API key or OAuth token always selects live mode.
 * Mock is only used when neither credential is set, including when SERVICEM8_MODE=mock is left over.
 */
export function serviceMode(): ServiceMode {
  if (readEnv("SERVICEM8_API_KEY") || readEnv("SERVICEM8_ACCESS_TOKEN")) return "live";
  return "mock";
}

export function visionMode(): VisionMode {
  const forced = readEnv("VISION_PROVIDER");
  if (forced === "none" || forced === "mock") return forced;
  if (forced === "openai") return readEnv("OPENAI_API_KEY") ? "openai" : "none";
  if (forced === "anthropic") return readEnv("ANTHROPIC_API_KEY") ? "anthropic" : "none";
  if (readEnv("OPENAI_API_KEY")) return "openai";
  if (readEnv("ANTHROPIC_API_KEY")) return "anthropic";
  if (serviceMode() === "mock") return "mock";
  return "none";
}

export function demoPin(): string | null {
  if (serviceMode() !== "mock") return null;
  return readEnv("APP_PIN") || "2468";
}

export function apiBase(): string {
  return (readEnv("SERVICEM8_API_BASE") || "https://api.servicem8.com/api_1.0").replace(/\/$/, "");
}
