import React, { useState } from "react";
import type { ApplyResult } from "../pageSpec";

interface SpecPanelProps {
  onApply: (raw: unknown) => Promise<ApplyResult>;
  getCurrentSpec: () => unknown;
  buildUrl: (spec: unknown) => string;
  helpText: string;
}

const EXAMPLE = `{
  "template": "instax-3",
  "layoutMode": "4cards-portrait",
  "images": [
    "https://example.com/a.jpg",
    "https://example.com/b.jpg"
  ],
  "editors": {
    "top-left": {
      "texts": [
        { "text": "Garage sale", "x": 12, "y": 12, "fontSize": 22, "bold": true }
      ]
    }
  }
}`;

const SpecPanel: React.FC<SpecPanelProps> = ({
  onApply,
  getCurrentSpec,
  buildUrl,
  helpText,
}) => {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(EXAMPLE);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [message, setMessage] = useState("");

  const handleApply = async () => {
    setBusy(true);
    setMessage("");
    try {
      const applied = await onApply(text);
      setResult(applied);
      setMessage(
        applied.ok
          ? `Applied to ${applied.applied.cards.length} card(s).`
          : `Not applied. ${applied.errors.length} error(s) below.`,
      );
    } catch (error) {
      setResult(null);
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const handleLoadCurrent = () => {
    setText(JSON.stringify(getCurrentSpec(), null, 2));
    setMessage("Loaded the current page into the box.");
  };

  const handleCopyLink = async () => {
    let spec: unknown;
    try {
      spec = JSON.parse(text) as unknown;
    } catch {
      setMessage("The box does not hold valid JSON.");
      return;
    }
    const url = buildUrl(spec);
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Link copied.");
    } catch {
      // Clipboard can be blocked (no permission, no focus, plain http).
      // Put the link in the box so it can still be copied by hand.
      setText(url);
      setMessage("Clipboard blocked. The link is in the box — select it and copy.");
    }
  };

  return (
    <div className="control-group">
      <h3
        onClick={() => setOpen((value) => !value)}
        style={{ cursor: "pointer", userSelect: "none" }}
        className={open ? "expanded" : "collapsed"}
      >
        AI / API setup (JSON)
        <span className="toggle-icon">{open ? "−" : "+"}</span>
      </h3>
      {open && (
        <div>
          <p style={{ fontSize: "0.85em", color: "#555", marginTop: 0 }}>
            Paste a page spec to set the template, the settings, the images and
            the text at once. A model can call{" "}
            <code>window.imagePrinter.apply(spec)</code> or open a link built by{" "}
            <code>imagePrinter.toUrl(spec)</code>.
          </p>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            spellCheck={false}
            rows={12}
            style={{
              width: "100%",
              fontFamily: "monospace",
              fontSize: "0.8em",
              boxSizing: "border-box",
            }}
          />
          <div
            className="button-group"
            style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "8px" }}
          >
            <button type="button" onClick={handleApply} disabled={busy}>
              {busy ? "Applying…" : "Apply JSON"}
            </button>
            <button type="button" onClick={handleLoadCurrent}>
              Load current page
            </button>
            <button type="button" onClick={handleCopyLink}>
              Copy link
            </button>
            <button type="button" onClick={() => setText(EXAMPLE)}>
              Example
            </button>
            <button type="button" onClick={() => setText(helpText)}>
              Help
            </button>
          </div>
          {message && (
            <div style={{ marginTop: "8px", fontSize: "0.85em", color: "#333" }}>
              {message}
            </div>
          )}
          {result && result.errors.length > 0 && (
            <ul style={{ color: "#b91c1c", fontSize: "0.8em", paddingLeft: "1.2em" }}>
              {result.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          )}
          {result && result.warnings.length > 0 && (
            <ul style={{ color: "#92400e", fontSize: "0.8em", paddingLeft: "1.2em" }}>
              {result.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
          {result && result.ok && result.applied.template && (
            <div style={{ fontSize: "0.8em", color: "#166534" }}>
              Template "{result.applied.template}" ·{" "}
              {result.applied.images} image(s) · {result.applied.texts} text(s) ·{" "}
              {result.applied.qrCodes} QR code(s)
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default SpecPanel;
