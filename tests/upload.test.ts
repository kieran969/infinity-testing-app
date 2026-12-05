import { afterEach, describe, expect, it, vi } from "vitest";
import { createJobNote, downloadAttachment, uploadAttachment } from "@/lib/servicem8/client";

const realFetch = global.fetch;

afterEach(() => {
  global.fetch = realFetch;
  delete process.env.SERVICEM8_MODE;
  delete process.env.SERVICEM8_API_KEY;
  delete process.env.SERVICEM8_ACCESS_TOKEN;
});

describe("ServiceM8 upload", () => {
  it("posts the PDF as multipart attachment.json with X-API-Key, then posts the note", async () => {
    process.env.SERVICEM8_MODE = "live";
    process.env.SERVICEM8_API_KEY = "test-key";
    const calls: { url: string; init?: RequestInit; form?: FormData }[] = [];
    global.fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const form = init?.body instanceof FormData ? init.body : undefined;
      calls.push({ url: String(url), init, form });
      if (String(url).includes("note.json")) {
        return new Response(JSON.stringify({ errorCode: 0 }), { status: 200, headers: { "x-record-uuid": "note-1" } });
      }
      return new Response(JSON.stringify({ uuid: "att-new" }), {
        status: 201,
        headers: { "x-record-uuid": "att-new" },
      });
    }) as typeof fetch;

    const pdf = new TextEncoder().encode("%PDF-1.4 sample");
    const uploaded = await uploadAttachment("job-1", "Infinity-Commissioning-10482.pdf", pdf, "application/pdf");
    expect(uploaded.uuid).toBe("att-new");
    const noteId = await createJobNote("job-1", "Commissioning sheet: PASS");

    const upload = calls[0];
    expect(upload.url).toBe("https://api.servicem8.com/api_1.0/attachment.json");
    expect(upload.init?.method).toBe("POST");
    const headers = upload.init?.headers as Record<string, string>;
    expect(headers["X-API-Key"]).toBe("test-key");
    expect(headers.Authorization).toBeUndefined();
    expect(upload.form?.get("related_object")).toBe("job");
    expect(upload.form?.get("related_object_uuid")).toBe("job-1");
    expect(upload.form?.get("attachment_name")).toBe("Infinity-Commissioning-10482.pdf");
    const file = upload.form?.get("file");
    expect(file).toBeInstanceOf(Blob);
    expect((file as File).name).toBe("Infinity-Commissioning-10482.pdf");

    const note = calls[1];
    expect(note.url).toBe("https://api.servicem8.com/api_1.0/note.json");
    expect(JSON.parse(String(note.init?.body))).toMatchObject({
      note: "Commissioning sheet: PASS",
      related_object: "job",
      related_object_uuid: "job-1",
    });
    expect(noteId).toBe("note-1");
  });

  it("uses a bearer token when an OAuth access token is set", async () => {
    process.env.SERVICEM8_MODE = "live";
    process.env.SERVICEM8_ACCESS_TOKEN = "oauth-token";
    global.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "x-record-uuid": "n" } })) as typeof fetch;
    await createJobNote("job-9", "hi");
    const init = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer oauth-token");
  });

  it("does not send the API key to the attachment file redirect", async () => {
    process.env.SERVICEM8_MODE = "live";
    process.env.SERVICEM8_API_KEY = "test-key";
    const seen: { url: string; headers?: Record<string, string> }[] = [];
    global.fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      seen.push({ url: String(url), headers: init?.headers as Record<string, string> });
      if (String(url).includes(".file")) {
        return new Response(null, { status: 302, headers: { location: "https://files.example/plate.png" } });
      }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    const file = await downloadAttachment("att-1");
    expect(file.bytes.byteLength).toBe(3);
    expect(seen[0].headers?.["X-API-Key"]).toBe("test-key");
    expect(seen[1].url).toBe("https://files.example/plate.png");
    expect(seen[1].headers?.["X-API-Key"]).toBeUndefined();
    expect(seen[1].headers?.Authorization).toBeUndefined();
  });
});
