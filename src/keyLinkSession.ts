// Presentation state for a key link (#k=...), kept out of the React tree so the
// rules are testable without a DOM.
//
// Rule 1: the fragment is the only copy of the link. It is cleared after a
// successful unlock only. "Not now" keeps the payload and the hash, and the
// prompt can be opened again.
// Rule 2: a new link re-arms the prompt, even when the last one was dismissed.

import type { KeyLinkPayload } from "./keyLink";

export interface KeyLinkSession {
  payload: KeyLinkPayload | null;
  /** True when the user closed the prompt. The payload and the hash stay. */
  dismissed: boolean;
}

export const KEY_LINK_IDLE: KeyLinkSession = { payload: null, dismissed: false };

/** A link read from the address bar: the prompt is open. */
export function keyLinkSessionForLink(payload: KeyLinkPayload | null): KeyLinkSession {
  return payload ? { payload, dismissed: false } : KEY_LINK_IDLE;
}

/** "Not now": hide the prompt, keep the payload so it can be opened again. */
export function dismissKeyLink(session: KeyLinkSession): KeyLinkSession {
  return session.payload ? { ...session, dismissed: true } : session;
}

/** The small "Unlock key link" control. */
export function reopenKeyLink(session: KeyLinkSession): KeyLinkSession {
  return session.payload ? { ...session, dismissed: false } : session;
}

export function keyLinkPromptVisible(session: KeyLinkSession): boolean {
  return Boolean(session.payload && !session.dismissed);
}

export function keyLinkReopenVisible(session: KeyLinkSession): boolean {
  return Boolean(session.payload && session.dismissed);
}

export interface KeyLinkUnlockOutcome {
  session: KeyLinkSession;
  /** Clear the fragment from the address bar. True on a successful unlock only. */
  clearHash: boolean;
}

/**
 * State after the passphrase produced a key and the app tried to store it.
 *
 * Success clears the link: it has done its work and must not replay on reload.
 * A failed save keeps both the payload and the hash, because the fragment is
 * the only copy of the link.
 */
export function keyLinkAfterUnlock(
  session: KeyLinkSession,
  savedOk: boolean
): KeyLinkUnlockOutcome {
  if (!savedOk) return { session: dismissKeyLink(session), clearHash: false };
  return { session: KEY_LINK_IDLE, clearHash: true };
}

export interface KeyLinkDraft {
  passphrase: string;
  slotName: string;
}

/**
 * The link to show for the current inputs, or "" when it is out of date.
 *
 * A link is built from one passphrase and one slot. If either input changes
 * after the build, the link no longer opens with what the user sees: the reader
 * would get "Wrong passphrase". So the old link must not be shown, copied or
 * offered as ready. Rule: show a link only while the inputs still match it.
 */
export function visibleKeyLink(
  link: string,
  builtFor: KeyLinkDraft | null,
  draft: KeyLinkDraft
): string {
  if (!link || !builtFor) return "";
  const samePassphrase = builtFor.passphrase === draft.passphrase;
  const sameSlot = builtFor.slotName === draft.slotName;
  return samePassphrase && sameSlot ? link : "";
}
