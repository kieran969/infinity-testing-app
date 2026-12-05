import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAssistant, rateLimit, resetRateLimit, runAssistant } from "@/lib/assistant";

afterEach(() => {
  resetRateLimit();
  delete process.env.OPENAI_API_KEY;
});

describe("assistant", () => {
  it("drops flags for fields that are not on the sheet", () => {
    const parsed = parseAssistant(
      JSON.stringify({
        reply: "Insulation is low.",
        flags: [
          { id: "acIrMohm", label: "AC insulation", reason: "Under 1 MΩ", recheck: "Repeat at 500 V" },
          { id: "invented", label: "Nope", reason: "Made up", recheck: "Ignore" },
        ],
      }),
      new Set(["acIrMohm"]),
    );
    expect(parsed.reply).toBe("Insulation is low.");
    expect(parsed.flags.map((flag) => flag.id)).toEqual(["acIrMohm"]);
  });

  it("rate-limits a session", () => {
    for (let i = 0; i < 12; i++) expect(rateLimit("tech", 1_000 + i)).toBe(true);
    expect(rateLimit("tech", 1_012)).toBe(false);
  });

  it("sends readings to OpenAI and does not send a ServiceM8 key", async () => {
    process.env.OPENAI_API_KEY = "test-openai";
    process.env.SERVICEM8_API_KEY = "should-not-leave";
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = String(init?.body);
      expect(body).not.toContain("should-not-leave");
      expect(body).toContain("acIrMohm");
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer test-openai");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ reply: "Low IR.", flags: [{ id: "acIrMohm", label: "IR", reason: "Below 1", recheck: "Retest" }] }) } }],
        }),
        { status: 200 },
      );
    });
    const result = await runAssistant(
      {
        intent: "check",
        templateId: "solar",
        values: { stringCount: { value: "1", confirmed: true }, acIrMohm: { value: "0.3", confirmed: true } },
      },
      fetchImpl as unknown as typeof fetch,
    );
    expect(result.flags[0]?.id).toBe("acIrMohm");
    expect(result.reply).toBe("Low IR.");
    delete process.env.SERVICEM8_API_KEY;
  });
});
