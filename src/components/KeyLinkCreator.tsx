import React, { useState } from "react";
import { createKeyLink, keyLinkUrl } from "../keyLink";
import { visibleKeyLink, type KeyLinkDraft } from "../keyLinkSession";
import { getServiceAccount, getDriveFileId } from "../drive";

interface KeyLinkCreatorProps {
  /** Saved Drive slot to open when the link is used. */
  slotName: string;
}

interface BuiltLink {
  link: string;
  /** The inputs that made this link. */
  madeWith: KeyLinkDraft;
  note: string;
}

/**
 * Build an encrypted key link from the key already stored in this browser.
 * The link holds ciphertext only: the passphrase is needed to use it.
 *
 * A link belongs to the passphrase and the slot that made it. There is one
 * source of truth for what is shown: `visibleKeyLink` returns the link only
 * while the inputs still match it. Type a new passphrase and the old link and
 * its "ready" note both disappear, so Copy can never hand over a link that
 * opens with a different passphrase than the one on screen.
 */
const KeyLinkCreator: React.FC<KeyLinkCreatorProps> = ({ slotName }) => {
  const [passphrase, setPassphrase] = useState("");
  const [built, setBuilt] = useState<BuiltLink | null>(null);
  const [error, setError] = useState("");

  const draft: KeyLinkDraft = { passphrase, slotName };
  const shownLink = visibleKeyLink(built?.link ?? "", built?.madeWith ?? null, draft);
  const note = shownLink ? built?.note ?? "" : "";
  const message = error || note;

  const makeLink = async () => {
    setBuilt(null);
    setError("");
    const sa = getServiceAccount();
    if (!sa) {
      setError("Error: save or load a service account key first.");
      return;
    }
    if (!passphrase) {
      setError("Error: enter a passphrase.");
      return;
    }
    try {
      const fragment = await createKeyLink(JSON.stringify(sa), passphrase, {
        fileId: getDriveFileId(),
        slot: slotName.trim(),
      });
      setBuilt({
        link: keyLinkUrl(fragment),
        madeWith: { passphrase, slotName },
        note: "Link ready. Keep it private.",
      });
    } catch (e) {
      const detail = e instanceof Error ? e.message : "";
      setError(`Error: ${detail || "could not build the link"}`);
    }
  };

  const copyLink = async () => {
    if (!shownLink) return;
    try {
      await navigator.clipboard.writeText(shownLink);
      setError("");
      setBuilt((current) => (current ? { ...current, note: "Copied." } : current));
    } catch {
      setError("Error: copy failed. Select the text and copy it by hand.");
    }
  };

  return (
    <div
      style={{
        border: "1px solid #444",
        borderRadius: "4px",
        padding: "8px",
        display: "flex",
        flexDirection: "column",
        gap: "6px",
      }}
    >
      <div style={{ fontSize: "0.85em", fontWeight: "bold" }}>Encrypted key link</div>
      <div style={{ fontSize: "0.75em", color: "#999" }}>
        Puts the key in the URL fragment, locked with a passphrase. The link alone does nothing.
        A link with a key is a credential: do not post it or send it in chat.
      </div>
      <input
        type="password"
        value={passphrase}
        onChange={(e) => setPassphrase(e.target.value)}
        placeholder="Passphrase for the link"
        autoComplete="new-password"
        style={{ fontSize: "0.85em", padding: "4px" }}
      />
      <div style={{ display: "flex", gap: "6px" }}>
        <button onClick={() => void makeLink()} style={{ flex: 1 }}>
          Create link
        </button>
        <button onClick={() => void copyLink()} disabled={!shownLink} style={{ flex: 1 }}>
          Copy link
        </button>
      </div>
      {shownLink && (
        <textarea
          readOnly
          value={shownLink}
          rows={3}
          aria-label="Encrypted key link"
          onFocus={(e) => e.target.select()}
          style={{ fontFamily: "monospace", fontSize: "0.7em", width: "100%" }}
        />
      )}
      {message && (
        <div
          style={{
            fontSize: "0.8em",
            fontStyle: "italic",
            color: message.startsWith("Error") ? "#ef4444" : "#22c55e",
          }}
        >
          {message}
        </div>
      )}
    </div>
  );
};

export default KeyLinkCreator;
