import React, { useEffect, useRef, useState } from "react";
import { applyResultMessage, applyResultView } from "../pageSpec";
import type { ApplyResult, SpecUrlResult } from "../pageSpec";

interface SpecPanelProps {
  onApply: (raw: unknown) => Promise<ApplyResult>;
  getCurrentSpec: () => unknown;
  /** A link, or the reason the spec is too big for one. */
  buildUrl: (spec: unknown) => SpecUrlResult;
  helpText: string;
  /**
   * Why a `?page=` or `?specUrl=` link did not apply. `App` owns this state, so
   * a broken share link is visible here instead of in the console only.
   */
  notice?: string | null;
  onDismissNotice?: () => void;
}

// The template sets the layout, so no layoutMode is needed here: the images
// fill the template's four cards.
const EXAMPLE = `{
  "template": "instax-3",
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
  notice,
  onDismissNotice,
}) => {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(EXAMPLE);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [message, setMessage] = useState("");
  const noticeRef = useRef<HTMLDivElement | null>(null);

  // A failed share link opens the panel, so the message is not hidden behind a
  // collapsed header.
  useEffect(() => {
    if (notice) setOpen(true);
  }, [notice]);

  // The controls column is taller than the window, so the panel can open below
  // the fold. Bring the notice into view, or the message is open but unseen.
  useEffect(() => {
    if (notice && open) noticeRef.current?.scrollIntoView({ block: "center" });
  }, [notice, open]);

  const handleApply = async () => {
    setBusy(true);
    setMessage("");
    try {
      const applied = await onApply(text);
      setResult(applied);
      setMessage(applyResultMessage(applied));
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
    const built = buildUrl(spec);
    if (!built.url) {
      setMessage(built.error ?? "Could not build a link from that spec.");
      return;
    }
    const url = built.url;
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
          {notice && (
            <div
              ref={noticeRef}
              role="alert"
              data-testid="spec-notice"
              style={{
                marginBottom: "8px",
                padding: "8px",
                border: "1px solid #fca5a5",
                borderRadius: "4px",
                background: "#fef2f2",
                color: "#b91c1c",
                fontSize: "0.85em",
              }}
            >
              {notice}
              {onDismissNotice && (
                <button
                  type="button"
                  onClick={onDismissNotice}
                  style={{ marginLeft: "8px" }}
                >
                  Dismiss
                </button>
              )}
            </div>
          )}
          <p style={{ fontSize: "0.85em", color: "#555", marginTop: 0 }}>
            Paste a page spec to set the template, the settings, the images and
            the text at once. A model can call{" "}
            <code>window.imagePrinter.apply(spec)</code> or open a link built by{" "}
            <code>imagePrinter.toUrl(spec)</code>.
          </p>
          <p style={{ fontSize: "0.85em", color: "#555" }}>
            A link holds the whole spec, so a page with inlined{" "}
            <code>data:</code> images is too big for one. A hosted{" "}
            <code>?specUrl=</code> file is capped at 1 MB, so it cannot carry
            them either: use http(s) image URLs, or apply the spec directly.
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
          {result && <SpecResultBlock result={result} />}
        </div>
      )}
    </div>
  );
};

/**
 * The errors, the warnings and the green applied summary of one apply result.
 *
 * Kept as a named component so a test can render it and check what a superseded
 * result shows, without a DOM or a click.
 */
export const SpecResultBlock: React.FC<{ result: ApplyResult }> = ({ result }) => {
  const view = applyResultView(result);
  return (
    <div data-testid="spec-result">
      {result.errors.length > 0 && (
        <ul style={{ color: "#b91c1c", fontSize: "0.8em", paddingLeft: "1.2em" }}>
          {result.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}
      {view.warnings.length > 0 && (
        <ul style={{ color: "#92400e", fontSize: "0.8em", paddingLeft: "1.2em" }}>
          {view.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
      {view.summary && (
        <div data-testid="spec-result-summary" style={{ fontSize: "0.8em", color: "#166534" }}>
          {view.summary}
        </div>
      )}
    </div>
  );
};

export default SpecPanel;
