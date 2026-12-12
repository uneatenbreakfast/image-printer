// Encrypted key links for the image printer.
//
// A key link carries the service-account JSON encrypted with a passphrase.
// The link alone is useless: the reader must type the passphrase.
//
// Format (URL fragment, never the query string):
//   #k=1.<iterations>.<blob>.<fileId | ->.<slot | ->
//
// blob = base64url( salt(16) | iv(12) | AES-GCM ciphertext+tag )
// fileId and slot are percent-encoded; a bare "-" means absent. A value that is
// exactly "-" is written as "%2D", so a real slot named "-" survives the trip.
//
// The file ID and the slot are authenticated: they are the additional data of
// the AES-GCM tag. A changed segment fails to decrypt, so a person who edits
// the link cannot point the app at another Drive file or slot without the
// passphrase. See additionalData().
//
// The fragment never leaves the browser: it is not sent to the server and it
// is not part of the Referer header. The query string would be.

import { base64UrlDecode, base64UrlEncode } from "./base64url";

export const KEY_LINK_FORMAT = 1;
export const KEY_LINK_HASH_PREFIX = "#k=";
export const PBKDF2_ITERATIONS = 210_000;

const SALT_BYTES = 16;
const IV_BYTES = 12;
const AAD_CONTEXT = "image-printer/key-link/v1";
const MIN_ITERATIONS = 10_000;
const MAX_ITERATIONS = 2_000_000;

export interface KeyLinkPayload {
  format: number;
  iterations: number;
  salt: Uint8Array;
  iv: Uint8Array;
  ciphertext: Uint8Array;
  fileId?: string;
  slot?: string;
}

export interface KeyLinkMeta {
  fileId?: string;
  slot?: string;
}

/** A plain ArrayBuffer copy — crypto.subtle rejects typed-array views in TS 5.9. */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function textToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * Additional authenticated data for the AES-GCM tag.
 *
 * The file ID and the slot are part of the fragment, so they are editable by
 * anyone who can edit the link. Binding them to the tag makes such an edit a
 * decryption failure instead of a silent switch to another Drive file.
 *
 * JSON keeps the two fields apart: ("a|b", "c") and ("a", "b|c") give different
 * bytes, so the fields cannot be moved across the separator.
 */
function additionalData(meta: KeyLinkMeta): ArrayBuffer {
  return toArrayBuffer(
    textToBytes(`${AAD_CONTEXT}|${JSON.stringify([meta.fileId ?? null, meta.slot ?? null])}`)
  );
}

/**
 * The one shape of the two optional fields, used for BOTH the tag and the two
 * link segments.
 *
 * An empty string and "absent" both mean "no value", and a segment cannot tell
 * them apart: the absent marker is "-". If the tag authenticated "" while the
 * segment rendered "-", the reader would compute a different tag and the link
 * could never decrypt. Normalise once, then use the result everywhere.
 */
function normaliseMeta(meta: KeyLinkMeta): KeyLinkMeta {
  return { fileId: meta.fileId || undefined, slot: meta.slot || undefined };
}

/**
 * One link segment. "-" alone means absent, and "." separates segments, so both
 * are escaped inside a real value.
 */
function encodeSegment(value?: string): string {
  if (!value) return "-";
  return encodeURIComponent(value).replace(/\./g, "%2E").replace(/-/g, "%2D");
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(textToBytes(passphrase)),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations,
      hash: "SHA-256",
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

function assertServiceAccount(keyJson: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(keyJson);
  } catch {
    throw new Error("That text is not JSON. Paste the full service account key file.");
  }
  const record = parsed as { client_email?: unknown; private_key?: unknown } | null;
  if (!record || typeof record !== "object" || !record.client_email || !record.private_key) {
    throw new Error("That JSON has no client_email or private_key. Use the service account key file.");
  }
}

/**
 * Encrypt the key JSON and return the URL fragment, for example
 * "#k=1.210000.AAAA....-".
 */
export async function createKeyLink(
  keyJson: string,
  passphrase: string,
  meta: KeyLinkMeta = {}
): Promise<string> {
  if (!passphrase) throw new Error("Enter a passphrase.");
  assertServiceAccount(keyJson);

  // Both the tag and the segments read this, so they cannot disagree.
  const safe = normaliseMeta(meta);

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS);

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: additionalData(safe) },
      key,
      toArrayBuffer(textToBytes(keyJson))
    )
  );

  const blob = new Uint8Array(salt.length + iv.length + ciphertext.length);
  blob.set(salt, 0);
  blob.set(iv, salt.length);
  blob.set(ciphertext, salt.length + iv.length);

  const fileId = encodeSegment(safe.fileId);
  const slot = encodeSegment(safe.slot);

  return (
    KEY_LINK_HASH_PREFIX +
    [KEY_LINK_FORMAT, PBKDF2_ITERATIONS, base64UrlEncode(blob), fileId, slot].join(".")
  );
}

function decodeSegment(value: string): string | undefined {
  if (!value || value === "-") return undefined;
  try {
    const decoded = decodeURIComponent(value);
    return decoded || undefined;
  } catch {
    throw new Error("This key link is damaged. Ask for a new link.");
  }
}

/**
 * Read a key link from a URL, a hash, or the bare fragment body.
 * Returns null when the text carries no key link.
 */
export function parseKeyLink(text: string): KeyLinkPayload | null {
  if (!text) return null;

  let body = text.trim();
  const marker = body.indexOf(KEY_LINK_HASH_PREFIX);
  if (marker >= 0) {
    body = body.slice(marker + KEY_LINK_HASH_PREFIX.length);
  } else if (body.startsWith("k=")) {
    body = body.slice(2);
  } else if (!/^\d+\.\d+\./.test(body)) {
    // No prefix and no bare payload shape: this URL carries no key link.
    return null;
  }

  const parts = body.split(".");
  if (parts.length !== 5) {
    throw new Error("This key link is damaged. Ask for a new link.");
  }

  const format = Number(parts[0]);
  if (format !== KEY_LINK_FORMAT) {
    throw new Error(`Unsupported key link version ${parts[0]}.`);
  }

  const iterations = Number(parts[1]);
  if (
    !Number.isInteger(iterations) ||
    iterations < MIN_ITERATIONS ||
    iterations > MAX_ITERATIONS
  ) {
    throw new Error("This key link is damaged. Ask for a new link.");
  }

  let blob: Uint8Array;
  try {
    blob = base64UrlDecode(parts[2]);
  } catch {
    throw new Error("This key link is damaged. Ask for a new link.");
  }
  if (blob.length <= SALT_BYTES + IV_BYTES) {
    throw new Error("This key link is damaged. Ask for a new link.");
  }

  return {
    format,
    iterations,
    salt: blob.slice(0, SALT_BYTES),
    iv: blob.slice(SALT_BYTES, SALT_BYTES + IV_BYTES),
    ciphertext: blob.slice(SALT_BYTES + IV_BYTES),
    fileId: decodeSegment(parts[3]),
    slot: decodeSegment(parts[4]),
  };
}

/** Decrypt a parsed key link. Throws on a wrong passphrase or a damaged link. */
export async function decryptKeyLink(
  payload: KeyLinkPayload,
  passphrase: string
): Promise<string> {
  if (!passphrase) throw new Error("Enter the passphrase.");
  const key = await deriveKey(passphrase, payload.salt, payload.iterations);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(payload.iv),
        additionalData: additionalData({ fileId: payload.fileId, slot: payload.slot }),
      },
      key,
      toArrayBuffer(payload.ciphertext)
    );
  } catch {
    throw new Error("Wrong passphrase, or the link is damaged.");
  }
  const text = new TextDecoder().decode(plain);
  assertServiceAccount(text);
  return text;
}

/** Full URL for a fragment, with the current page as the base. */
export function keyLinkUrl(fragment: string, base?: string): string {
  const origin =
    base ?? (typeof window !== "undefined" ? window.location.origin + window.location.pathname : "");
  return origin + fragment;
}
