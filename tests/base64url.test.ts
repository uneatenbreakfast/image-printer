import { describe, it, expect } from "vitest";
import { base64UrlDecode, base64UrlEncode } from "../src/base64url";

describe("base64UrlEncode", () => {
  it("writes the URL-safe alphabet with no padding", () => {
    // 0xfb 0xff encodes to "++" in standard base64: both must become "-_".
    expect(base64UrlEncode(new Uint8Array([0xfb, 0xff]))).toBe("-_8");
    expect(base64UrlEncode(new Uint8Array([0x41]))).toBe("QQ");
    expect(base64UrlEncode("")).toBe("");
  });

  it("passes text through unchanged when it is already base64-safe", () => {
    const text = JSON.stringify({ alg: "RS256", typ: "JWT" });
    const encoded = base64UrlEncode(text);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(atob(encoded.replace(/-/g, "+").replace(/_/g, "/"))).toBe(text);
  });

  it("encodes a large byte array without a stack overflow", () => {
    // 200 kB is well past the argument limit of String.fromCharCode(...bytes),
    // so this fails unless the byte path is chunked. The key-link blob is small
    // today, but the Drive signature path shares this function.
    const bytes = new Uint8Array(200_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
    const encoded = base64UrlEncode(bytes);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(Array.from(base64UrlDecode(encoded))).toEqual(Array.from(bytes));
  });
});

describe("base64UrlDecode", () => {
  it("round-trips bytes, including all 256 values", () => {
    const bytes = new Uint8Array(256);
    for (let i = 0; i < 256; i++) bytes[i] = i;
    expect(base64UrlDecode(base64UrlEncode(bytes))).toEqual(bytes);
  });

  it("accepts padding as well as the bare form", () => {
    expect(base64UrlDecode("QQ==")).toEqual(new Uint8Array([0x41]));
    expect(base64UrlDecode("QQ")).toEqual(new Uint8Array([0x41]));
    expect(base64UrlDecode("-_8")).toEqual(new Uint8Array([0xfb, 0xff]));
  });

  it("throws on text that is not base64", () => {
    expect(() => base64UrlDecode("!!!")).toThrow();
  });
});
