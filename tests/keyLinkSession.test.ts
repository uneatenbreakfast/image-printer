import { describe, it, expect } from "vitest";
import { createKeyLink, parseKeyLink } from "../src/keyLink";
import {
  KEY_LINK_IDLE,
  dismissKeyLink,
  keyLinkAfterUnlock,
  keyLinkPromptVisible,
  keyLinkReopenVisible,
  keyLinkSessionForLink,
  visibleKeyLink,
  reopenKeyLink,
} from "../src/keyLinkSession";

const FAKE_KEY = JSON.stringify({
  type: "service_account",
  client_email: "printer@demo-project.iam.gserviceaccount.com",
  private_key: "[REDACTED PRIVATE KEY]\n",
});

async function linkPayload() {
  const link = await createKeyLink(FAKE_KEY, "pass", { fileId: "file-1", slot: "slot a" });
  return parseKeyLink(link)!;
}

describe("keyLinkSessionForLink", () => {
  it("opens the prompt for a link read from the address bar", async () => {
    expect(keyLinkPromptVisible(keyLinkSessionForLink(await linkPayload()))).toBe(true);
    expect(keyLinkReopenVisible(keyLinkSessionForLink(await linkPayload()))).toBe(false);
  });

  it("has nothing to show without a link", () => {
    const session = keyLinkSessionForLink(null);
    expect(session).toEqual(KEY_LINK_IDLE);
    expect(keyLinkPromptVisible(session)).toBe(false);
    expect(keyLinkReopenVisible(session)).toBe(false);
  });

  it("re-arms a dismissed prompt when a new link arrives", async () => {
    const dismissed = dismissKeyLink(keyLinkSessionForLink(await linkPayload()));
    expect(keyLinkPromptVisible(dismissed)).toBe(false);
    const next = keyLinkSessionForLink(await linkPayload());
    expect(keyLinkPromptVisible(next)).toBe(true);
  });
});

describe("dismissKeyLink", () => {
  it("keeps the payload, so the link is not lost", async () => {
    const payload = await linkPayload();
    const dismissed = dismissKeyLink(keyLinkSessionForLink(payload));
    expect(dismissed.payload).toBe(payload);
    expect(keyLinkPromptVisible(dismissed)).toBe(false);
    expect(keyLinkReopenVisible(dismissed)).toBe(true);
    expect(keyLinkAfterUnlock(dismissed, true).clearHash).toBe(true);
  });

  it("does nothing when there is no link", () => {
    expect(dismissKeyLink(KEY_LINK_IDLE)).toEqual(KEY_LINK_IDLE);
  });
});

describe("reopenKeyLink", () => {
  it("shows the same payload again", async () => {
    const payload = await linkPayload();
    const reopened = reopenKeyLink(dismissKeyLink(keyLinkSessionForLink(payload)));
    expect(keyLinkPromptVisible(reopened)).toBe(true);
    expect(reopened.payload).toBe(payload);
  });

  it("does nothing when there is no link", () => {
    expect(reopenKeyLink(KEY_LINK_IDLE)).toEqual(KEY_LINK_IDLE);
  });
});

describe("keyLinkAfterUnlock", () => {
  it("clears the address bar only after the key was stored", async () => {
    const session = keyLinkSessionForLink(await linkPayload());
    const ok = keyLinkAfterUnlock(session, true);
    expect(ok.clearHash).toBe(true);
    expect(ok.session).toEqual(KEY_LINK_IDLE);
  });

  it("keeps the hash and the payload when the key could not be stored", async () => {
    const session = keyLinkSessionForLink(await linkPayload());
    const failed = keyLinkAfterUnlock(session, false);
    expect(failed.clearHash).toBe(false);
    expect(failed.session.payload).toBe(session.payload);
    expect(keyLinkReopenVisible(failed.session)).toBe(true);
  });

  it("clears the hash after unlocking a dismissed prompt too", async () => {
    const session = dismissKeyLink(keyLinkSessionForLink(await linkPayload()));
    expect(keyLinkAfterUnlock(session, true).clearHash).toBe(true);
  });
});

describe("visibleKeyLink", () => {
  const draft = { passphrase: "pass A", slotName: "project a" };

  it("shows the link while the inputs still match it", () => {
    expect(visibleKeyLink("#k=1.2.x.-.-", draft, { ...draft })).toBe("#k=1.2.x.-.-");
  });

  it("hides the link after the passphrase changed", () => {
    // The bug: link A stayed on screen while the field held passphrase B, so
    // Copy handed over a link that opens only with A.
    expect(visibleKeyLink("#k=1.2.x.-.-", draft, { ...draft, passphrase: "pass B" })).toBe("");
  });

  it("hides the link after the slot name changed", () => {
    expect(visibleKeyLink("#k=1.2.x.-.-", draft, { ...draft, slotName: "project b" })).toBe("");
  });

  it("shows nothing before a link was built", () => {
    expect(visibleKeyLink("", null, draft)).toBe("");
  });
});
