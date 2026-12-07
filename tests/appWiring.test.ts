import { describe, it, expect, vi } from "vitest";
import {
  bootstrapFromSearch,
  installImagePrinter,
  syncCommittedPage,
} from "../src/appWiring";
import { encodeSpecParam, type ApplyResult } from "../src/pageSpec";
import { createCommittedPage } from "../src/pageSpecApply";
import { INITIAL_EDITOR_STATE } from "../src/types";
import type { EditorStates, LayoutMode } from "../src/types";

function result(over: Partial<ApplyResult> = {}): ApplyResult {
  return {
    ok: true,
    nothingToApply: false,
    errors: [],
    warnings: [],
    applied: {
      layoutMode: "current",
      cards: [],
      template: null,
      images: 0,
      texts: 0,
      qrCodes: 0,
    },
    ...over,
  };
}

function initialStates(): EditorStates {
  return {
    "top-left": { ...INITIAL_EDITOR_STATE },
    "top-right": { ...INITIAL_EDITOR_STATE },
    "bottom-left": { ...INITIAL_EDITOR_STATE },
    "bottom-right": { ...INITIAL_EDITOR_STATE },
  };
}

describe("installImagePrinter", () => {
  it("installs the handle and its cleanup removes it", () => {
    const target: Record<string, unknown> = {};
    const api = { version: 1 };

    const uninstall = installImagePrinter(target, () => api);

    expect(target.imagePrinter).toBe(api);
    uninstall();
    expect("imagePrinter" in target).toBe(false);
  });

  it("does not remove a handle a later install put there", () => {
    const target: Record<string, unknown> = {};
    const first = installImagePrinter(target, () => ({ version: 1 }));
    const second = installImagePrinter(target, () => ({ version: 1, built: "later" }));

    // Unmount order is not guaranteed: the older cleanup must not delete the
    // newer handle.
    first();
    expect(target.imagePrinter).toMatchObject({ built: "later" });
    second();
    expect("imagePrinter" in target).toBe(false);
  });

  it("installs nothing when the handle is not built yet", () => {
    const target: Record<string, unknown> = {};

    const uninstall = installImagePrinter(target, () => null);

    expect("imagePrinter" in target).toBe(false);
    expect(() => uninstall()).not.toThrow();
  });
});

describe("bootstrapFromSearch", () => {
  const log = () => undefined;

  it("does nothing when the address asks for nothing", async () => {
    const apply = vi.fn(async () => result());
    const setNotice = vi.fn();

    await bootstrapFromSearch("?keep=1", apply, setNotice, { log });

    expect(apply).not.toHaveBeenCalled();
    expect(setNotice).not.toHaveBeenCalled();
  });

  it("applies an inline spec and says nothing when it went cleanly", async () => {
    const spec = { layoutMode: "2x3", images: ["https://cdn.test/a.jpg"] };
    const apply = vi.fn(async () => result({ applied: { ...result().applied, layoutMode: "2x3" } }));
    const setNotice = vi.fn();

    await bootstrapFromSearch(`?page=${encodeSpecParam(spec)}`, apply, setNotice, { log });

    expect(apply).toHaveBeenCalledWith(spec);
    expect(setNotice).not.toHaveBeenCalled();
  });

  it("shows a notice for a broken ?page= value, and never touches the page", async () => {
    const apply = vi.fn(async () => result());
    const setNotice = vi.fn();

    await bootstrapFromSearch("?page=!!!not-base64!!!", apply, setNotice, { log });

    expect(apply).not.toHaveBeenCalled();
    expect(setNotice).toHaveBeenCalledTimes(1);
    const message = setNotice.mock.calls[0][0] as string;
    expect(message).toContain("not base64url-encoded JSON");
    expect(message).toContain("The page was not changed.");
  });

  it("shows a notice when the apply warns, so the opener sees a page that will not print right", async () => {
    const apply = vi.fn(async () =>
      result({ warnings: ["image https://cdn.test/a.jpg: could not inline (HTTP 404)"] }),
    );
    const setNotice = vi.fn();

    await bootstrapFromSearch(
      `?page=${encodeSpecParam({ layoutMode: "2x3" })}`,
      apply,
      setNotice,
      { log },
    );

    const message = setNotice.mock.calls[0][0] as string;
    expect(message).toContain("applied, with warnings");
    expect(message).toContain("could not inline");
  });

  it("turns an apply that throws into a notice instead of a rejection", async () => {
    const apply = vi.fn(async () => {
      throw new Error("resolver blew up");
    });
    const setNotice = vi.fn();

    await expect(
      bootstrapFromSearch(`?page=${encodeSpecParam({ layoutMode: "2x3" })}`, apply, setNotice, {
        log,
      }),
    ).resolves.toBeUndefined();

    expect(setNotice).toHaveBeenCalledWith(
      "The link's spec was not applied: resolver blew up. The page was not changed.",
    );
  });

  it("turns a load that throws into a notice, so a broken link is always visible", async () => {
    const apply = vi.fn(async () => result());
    const setNotice = vi.fn();

    await expect(
      bootstrapFromSearch("?specUrl=https%3A%2F%2Fcdn.test%2Fp.json", apply, setNotice, {
        log,
        load: async () => {
          throw new Error("the reader itself failed");
        },
      }),
    ).resolves.toBeUndefined();

    expect(apply).not.toHaveBeenCalled();
    expect(setNotice).toHaveBeenCalledWith(
      "The link's spec was not applied: the reader itself failed. The page was not changed.",
    );
  });
});

describe("syncCommittedPage", () => {
  function makePage(layoutMode: LayoutMode = "current") {
    return createCommittedPage({
      layoutMode,
      canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
      editorStates: initialStates(),
    });
  }

  it("adopts a template load or a Drive load, so a later read sees it", () => {
    const page = makePage();
    const states = initialStates();

    syncCommittedPage(page, {
      layoutMode: "4cards",
      canvasMargins: { top: 1, bottom: 2, left: 3, right: 4 },
      editorStates: states,
    });

    expect(page.read().layoutMode).toBe("4cards");
    expect(page.read().canvasMargins).toEqual({ top: 1, bottom: 2, left: 3, right: 4 });
    expect(page.read().editorStates).toBe(states);
  });

  it("adopts a user edit made after a commit, and keeps the commit's layout", () => {
    const page = makePage();
    page.commit(
      {
        write: true,
        layoutMode: "4cards-portrait",
        base: "current",
        patches: {},
        qrDataUrls: {},
      },
      INITIAL_EDITOR_STATE,
    );
    const edited = page.read().editorStates;
    edited["top-left"] = {
      ...edited["top-left"],
      texts: [
        {
          id: "t1",
          x: 1,
          y: 2,
          content: "typed by the user",
          fontSize: 20,
          fontFamily: "Arial",
          fill: "#000000",
        },
      ],
    };

    // React holds the edit after a render; the effect adopts it.
    syncCommittedPage(page, { ...page.read(), editorStates: edited });

    expect(page.read().layoutMode).toBe("4cards-portrait");
    expect(page.read().editorStates["top-left"].texts[0].content).toBe("typed by the user");
  });

  it("does nothing when the store is not built yet", () => {
    expect(() =>
      syncCommittedPage(null, {
        layoutMode: "current",
        canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
        editorStates: initialStates(),
      }),
    ).not.toThrow();
  });
});
