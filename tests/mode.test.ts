import { afterEach, describe, expect, it } from "vitest";
import { serviceMode } from "@/lib/mode";

afterEach(() => {
  delete process.env.SERVICEM8_MODE;
  delete process.env.SERVICEM8_API_KEY;
  delete process.env.SERVICEM8_ACCESS_TOKEN;
});

describe("service mode", () => {
  it("stays in mock when no ServiceM8 credential is set", () => {
    delete process.env.SERVICEM8_API_KEY;
    delete process.env.SERVICEM8_ACCESS_TOKEN;
    process.env.SERVICEM8_MODE = "mock";
    expect(serviceMode()).toBe("mock");
  });

  it("turns mock off as soon as an API key is set", () => {
    process.env.SERVICEM8_MODE = "mock";
    process.env.SERVICEM8_API_KEY = "live-key";
    expect(serviceMode()).toBe("live");
  });

  it("turns mock off when an OAuth access token is set", () => {
    process.env.SERVICEM8_ACCESS_TOKEN = "token";
    expect(serviceMode()).toBe("live");
  });
});
