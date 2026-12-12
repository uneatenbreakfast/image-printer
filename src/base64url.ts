// One base64url codec for the whole app.
//
// Drive JWTs and key-link blobs both need the URL-safe alphabet with no
// padding, so the conversion must not be copied again: two copies drift apart,
// and a blob written by one cannot be read by the other.
//
// `String.fromCharCode(...bytes)` overflows the call stack for large inputs, so
// byte input is chunked. Text input is already a string and needs no chunking.

const CHUNK = 0x8000;

function bytesToBinary(bytes: Uint8Array): string {
  if (bytes.length <= CHUNK) return String.fromCharCode(...bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return binary;
}

/** Encode bytes or a binary string as unpadded base64url. */
export function base64UrlEncode(value: Uint8Array | string): string {
  const binary = typeof value === "string" ? value : bytesToBinary(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Decode base64url, padded or not, to bytes. Throws on text that is not base64. */
export function base64UrlDecode(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "===".slice((b64.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
