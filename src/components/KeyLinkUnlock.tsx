import React, { useEffect, useRef, useState } from "react";
import { decryptKeyLink, type KeyLinkPayload } from "../keyLink";

interface KeyLinkUnlockProps {
  payload: KeyLinkPayload;
  onUnlocked: (keyJson: string, payload: KeyLinkPayload) => void;
  onDismiss: () => void;
}

/**
 * Passphrase prompt for a #k= link. The key is decrypted in the browser and
 * never leaves it. The link alone does nothing without the passphrase.
 */
const KeyLinkUnlock: React.FC<KeyLinkUnlockProps> = ({ payload, onUnlocked, onDismiss }) => {
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const unlock = async () => {
    if (!passphrase) {
      setError("Enter the passphrase.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const keyJson = await decryptKeyLink(payload, passphrase);
      onUnlocked(keyJson, payload);
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      setError(message || "Could not unlock this link.");
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Unlock key link"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.7)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 2000,
      }}
    >
      <div
        style={{
          background: "#2b2b2b",
          color: "#eee",
          borderRadius: "8px",
          padding: "18px",
          width: "360px",
          maxWidth: "92vw",
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          border: "1px solid #555",
        }}
      >
        <div style={{ fontWeight: "bold" }}>This link holds an encrypted key</div>
        <div style={{ fontSize: "0.85em", color: "#aaa" }}>
          Type the passphrase once. The app saves the key in this browser and clears the address bar.
          "Not now" keeps the link, so you can open this prompt again.
        </div>
        <input
          ref={inputRef}
          type="password"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void unlock();
          }}
          placeholder="Passphrase"
          autoComplete="current-password"
          style={{ fontSize: "0.95em", padding: "6px" }}
        />
        {error && <div style={{ color: "#ef4444", fontSize: "0.85em" }}>{error}</div>}
        <div style={{ display: "flex", gap: "8px" }}>
          <button onClick={() => void unlock()} disabled={busy} style={{ flex: 1 }}>
            {busy ? "Unlocking…" : "Unlock"}
          </button>
          <button onClick={onDismiss} disabled={busy} style={{ flex: 1 }}>
            Not now
          </button>
        </div>
        {payload.slot && (
          <div style={{ fontSize: "0.75em", color: "#888" }}>
            After unlock the app loads Drive slot "{payload.slot}".
          </div>
        )}
      </div>
    </div>
  );
};

export default KeyLinkUnlock;
