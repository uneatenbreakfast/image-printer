import { describe, it, expect } from "vitest";
import {
  createKeyLink,
  parseKeyLink,
  decryptKeyLink,
  keyLinkUrl,
  PBKDF2_ITERATIONS,
  KEY_LINK_HASH_PREFIX,
} from "../src/keyLink";

// Shape-only fake key: the link code validates fields, it never signs with them.
const FAKE_KEY = JSON.stringify({
  type: "service_account",
  project_id: "demo-project",
  client_email: "printer@demo-project.iam.gserviceaccount.com",
  private_key:
    "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n-----END PRIVATE KEY-----\n",
  token_uri: "https://oauth2.googleapis.com/token",
});

describe("createKeyLink", () => {
  it("returns a fragment, never a query string", async () => {
    const link = await createKeyLink(FAKE_KEY, "correct horse");
    expect(link.startsWith(KEY_LINK_HASH_PREFIX)).toBe(true);
    expect(link).not.toContain("?");
  });

  it("keeps the key and the passphrase out of the link", async () => {
    const link = await createKeyLink(FAKE_KEY, "correct horse");
    expect(link).not.toContain("client_email");
    expect(link).not.toContain("BEGIN PRIVATE KEY");
    expect(link).not.toContain("correct horse");
    expect(link).not.toContain("printer@demo-project");
  });

  it("stays small enough for a URL bar", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass");
    expect(link.length).toBeLessThan(4000);
  });

  it("refuses an empty passphrase", async () => {
    await expect(createKeyLink(FAKE_KEY, "")).rejects.toThrow(/passphrase/i);
  });

  it("refuses JSON that is not a service account key", async () => {
    await expect(createKeyLink(JSON.stringify({ hello: "world" }), "pass")).rejects.toThrow(
      /client_email/i
    );
    await expect(createKeyLink("not json", "pass")).rejects.toThrow(/JSON/i);
  });

  it("writes the file ID and slot into the link", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass", {
      fileId: "1AbCdEf_ghi-jkl",
      slot: "project a.b",
    });
    const payload = parseKeyLink(link);
    expect(payload?.fileId).toBe("1AbCdEf_ghi-jkl");
    expect(payload?.slot).toBe("project a.b");
  });
});

describe("decryptKeyLink", () => {
  it("returns the same key JSON for the right passphrase", async () => {
    const link = await createKeyLink(FAKE_KEY, "correct horse battery");
    const payload = parseKeyLink(link);
    expect(payload).not.toBeNull();
    await expect(decryptKeyLink(payload!, "correct horse battery")).resolves.toBe(FAKE_KEY);
  });

  it("accepts a passphrase with spaces and unicode", async () => {
    const link = await createKeyLink(FAKE_KEY, "  päss wörd  ");
    const payload = parseKeyLink(link)!;
    await expect(decryptKeyLink(payload, "  päss wörd  ")).resolves.toBe(FAKE_KEY);
  });

  it("rejects a wrong passphrase", async () => {
    const link = await createKeyLink(FAKE_KEY, "right");
    const payload = parseKeyLink(link)!;
    await expect(decryptKeyLink(payload, "wrong")).rejects.toThrow(/Wrong passphrase/i);
  });

  it("rejects a changed ciphertext", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass");
    const payload = parseKeyLink(link)!;
    const tampered = { ...payload, ciphertext: payload.ciphertext.slice() };
    tampered.ciphertext[0] = tampered.ciphertext[0] ^ 0xff;
    await expect(decryptKeyLink(tampered, "pass")).rejects.toThrow(/Wrong passphrase|damaged/i);
  });

  it("rejects a link whose file ID was swapped for another file", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass", {
      fileId: "1AbCdEf_ghi-jkl",
      slot: "project",
    });
    const parts = link.slice(KEY_LINK_HASH_PREFIX.length).split(".");
    expect(parts).toHaveLength(5);
    parts[3] = "1OtherFileId999";
    const tampered = parseKeyLink(parts.join("."))!;
    expect(tampered.fileId).toBe("1OtherFileId999");
    await expect(decryptKeyLink(tampered, "pass")).rejects.toThrow(/Wrong passphrase|damaged/i);
  });

  it("rejects a link whose slot was swapped for another slot", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass", { fileId: "file-1", slot: "slot a" });
    const parts = link.slice(KEY_LINK_HASH_PREFIX.length).split(".");
    parts[4] = encodeURIComponent("slot b");
    const tampered = parseKeyLink(parts.join("."))!;
    expect(tampered.slot).toBe("slot b");
    await expect(decryptKeyLink(tampered, "pass")).rejects.toThrow(/Wrong passphrase|damaged/i);
  });

  it("rejects a link whose file ID field borrows the slot separator", async () => {
    // ("a", "b|c") and ("a|b", "c") must not authenticate to the same bytes.
    const link = await createKeyLink(FAKE_KEY, "pass", { fileId: "a", slot: "b|c" });
    const parts = link.slice(KEY_LINK_HASH_PREFIX.length).split(".");
    parts[3] = encodeURIComponent("a|b");
    parts[4] = "c";
    const tampered = parseKeyLink(parts.join("."))!;
    await expect(decryptKeyLink(tampered, "pass")).rejects.toThrow(/Wrong passphrase|damaged/i);
  });

  it("decrypts a link that carries the same file ID and slot it was made with", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass", { fileId: "file-1", slot: "slot a" });
    await expect(decryptKeyLink(parseKeyLink(link)!, "pass")).resolves.toBe(FAKE_KEY);
  });

  it("decrypts a link with no file ID and no slot", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass");
    await expect(decryptKeyLink(parseKeyLink(link)!, "pass")).resolves.toBe(FAKE_KEY);
  });

  // An empty field and an absent field share the "-" marker, so the tag and the
  // segments must be built from the same normalised value. Before the fix the
  // tag was made from "" while the segment said "-", and the link never opened.
  it.each([
    { name: "an empty slot", meta: { fileId: "f1", slot: "" }, slot: undefined },
    { name: "a slot named -", meta: { fileId: "f1", slot: "-" }, slot: "-" },
    { name: "an empty file ID", meta: { fileId: "", slot: "s1" }, slot: "s1" },
    { name: "a file ID named -", meta: { fileId: "-", slot: "s1" }, slot: "s1" },
    { name: "both fields empty", meta: { fileId: "", slot: "" }, slot: undefined },
  ])("decrypts a link made with $name", async ({ meta, slot }) => {
    const link = await createKeyLink(FAKE_KEY, "pass", meta);
    const payload = parseKeyLink(link)!;
    expect(payload.slot).toBe(slot);
    await expect(decryptKeyLink(payload, "pass")).resolves.toBe(FAKE_KEY);
  });

  it("keeps a file ID and a slot that contain a dash and a dot", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass", {
      fileId: "1Ab-Cd_Ef-gh.ij",
      slot: "-",
    });
    expect(link.slice(KEY_LINK_HASH_PREFIX.length).split(".")).toHaveLength(5);
    const payload = parseKeyLink(link)!;
    expect(payload.fileId).toBe("1Ab-Cd_Ef-gh.ij");
    expect(payload.slot).toBe("-");
    await expect(decryptKeyLink(payload, "pass")).resolves.toBe(FAKE_KEY);
  });

  it("uses PBKDF2 with a strong iteration count", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass");
    expect(parseKeyLink(link)?.iterations).toBe(PBKDF2_ITERATIONS);
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(200_000);
  });

  it("makes two links from the same key different", async () => {
    const a = await createKeyLink(FAKE_KEY, "pass");
    const b = await createKeyLink(FAKE_KEY, "pass");
    expect(a).not.toBe(b);
  });
});

describe("parseKeyLink", () => {
  it("reads a full URL, a hash, and a bare payload", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass");
    const body = link.slice(KEY_LINK_HASH_PREFIX.length);
    expect(parseKeyLink("https://example.com/image-printer/" + link)?.iterations).toBe(
      PBKDF2_ITERATIONS
    );
    expect(parseKeyLink(link)?.iterations).toBe(PBKDF2_ITERATIONS);
    expect(parseKeyLink(body)?.iterations).toBe(PBKDF2_ITERATIONS);
  });

  it("returns null when the URL carries no key link", () => {
    expect(parseKeyLink("")).toBeNull();
    expect(parseKeyLink("#page=2")).toBeNull();
    expect(parseKeyLink("https://example.com/image-printer/")).toBeNull();
  });

  it("refuses an unknown link version", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass");
    const body = link.slice(KEY_LINK_HASH_PREFIX.length);
    const bumped = "9" + body.slice(1);
    expect(() => parseKeyLink(bumped)).toThrow(/version/i);
  });

  it("refuses a truncated link", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass");
    const body = link.slice(KEY_LINK_HASH_PREFIX.length).split(".").slice(0, 3).join(".");
    expect(() => parseKeyLink(body)).toThrow(/damaged/i);
  });

  it("refuses a link with a damaged blob", async () => {
    const link = await createKeyLink(FAKE_KEY, "pass");
    const parts = link.slice(KEY_LINK_HASH_PREFIX.length).split(".");
    parts[2] = "!!!";
    expect(() => parseKeyLink(parts.join("."))).toThrow(/damaged/i);
  });
});

describe("keyLinkUrl", () => {
  it("joins the fragment to the page base", () => {
    expect(keyLinkUrl("#k=1.2.x.-.-", "https://host/app/")).toBe("https://host/app/#k=1.2.x.-.-");
  });
});
