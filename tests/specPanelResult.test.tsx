import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { SpecResultBlock } from "../src/components/SpecPanel";
import { SUPERSEDED_WARNING, type ApplyResult } from "../src/pageSpec";
import { supersededResult } from "../src/pageSpecApply";

// A full page that resolved cleanly, so the only reason it is not "written" is
// the supersede flag.
const resolved: ApplyResult = {
  ok: true,
  errors: [],
  warnings: ["top-right: could not inline https://x.test/b.jpg"],
  applied: {
    layoutMode: "4cards-portrait",
    cards: ["top-left", "top-right", "bottom-left", "bottom-right"],
    template: "instax-3",
    images: 4,
    texts: 2,
    qrCodes: 1,
  },
};

const markup = (result: ApplyResult) => renderToStaticMarkup(<SpecResultBlock result={result} />);

describe("SpecResultBlock", () => {
  it("shows the applied summary when the apply wrote the page", () => {
    const html = markup(resolved);
    expect(html).toContain("4 image(s)");
    expect(html).toContain("2 text(s)");
    expect(html).toContain("1 QR code(s)");
    expect(html).toContain("instax-3");
    // The green summary colour is the panel's "this was applied" signal.
    expect(html).toContain("#166534");
    expect(html).toContain("could not inline");
  });

  it("shows no green summary and one warning for a replaced apply", () => {
    const html = markup(supersededResult(resolved));
    // The result sentence already says "Not applied", so nothing here may claim
    // the page was written.
    expect(html).not.toContain("image(s)");
    expect(html).not.toContain("QR code(s)");
    expect(html).not.toContain("#166534");
    // And the supersede warning must not print a second time.
    expect(html).not.toContain(SUPERSEDED_WARNING);
    // A real warning about a picture is still worth showing.
    expect(html).toContain("could not inline");
  });

  it("shows no green summary for a spec that changed nothing", () => {
    const html = markup({
      ...resolved,
      nothingToApply: true,
      applied: { ...resolved.applied, cards: [], images: 0, texts: 0, qrCodes: 0 },
    });
    // "Nothing to apply." is the panel's sentence for this result, so the block
    // must not add a green "0 image(s) ..." line under it.
    expect(html).not.toContain("#166534");
    expect(html).not.toContain("image(s)");
    expect(html).toContain("could not inline");
  });

  it("shows the errors of a result that could not be read", () => {
    const html = markup({
      ok: false,
      errors: ["spec.editors.top-left.scale: expected a number"],
      warnings: [],
      applied: { layoutMode: "current", cards: [], template: null, images: 0, texts: 0, qrCodes: 0 },
    });
    expect(html).toContain("spec.editors.top-left.scale: expected a number");
    expect(html).not.toContain("#166534");
  });
});
