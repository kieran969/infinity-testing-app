import { describe, expect, it } from "vitest";
import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import { b64uToBytes, bytesToB64u, encryptPayload, vapidAuth } from "@/lib/push/webpush";

// RFC 8291 Appendix A test vector.
const V = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("web push", () => {
  it("matches the RFC 8291 encryption test vector", async () => {
    const out = await encryptPayload({ p256dh: V.uaPublic, auth: V.auth }, new TextEncoder().encode(V.plaintext), {
      asPrivate: b64uToBytes(V.asPrivate),
      asPublic: b64uToBytes(V.asPublic),
      salt: b64uToBytes(V.salt),
    });
    expect(bytesToB64u(out)).toBe(V.body);
  });

  it("signs a VAPID JWT that verifies with the public key", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pubJwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
    const privJwk = privateKey.export({ format: "jwk" }) as { d: string };
    const raw = new Uint8Array([4, ...b64uToBytes(pubJwk.x), ...b64uToBytes(pubJwk.y)]);
    const header = await vapidAuth("https://fcm.googleapis.com/fcm/send/abc", { publicKey: bytesToB64u(raw), privateKey: privJwk.d, subject: "mailto:test@example.com" });
    const m = header.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)!;
    expect(m[4]).toBe(bytesToB64u(raw));
    const claims = JSON.parse(Buffer.from(m[2], "base64url").toString());
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    const ok = createVerify("SHA256").update(`${m[1]}.${m[2]}`).verify({ key: createPublicKey({ key: { kty: "EC", crv: "P-256", x: pubJwk.x, y: pubJwk.y }, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(m[3], "base64url"));
    expect(ok).toBe(true);
  });
});
