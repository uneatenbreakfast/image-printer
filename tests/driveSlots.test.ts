import { describe, it, expect } from "vitest";
import {
  DEFAULT_SLOT,
  isLegacyPayload,
  extractSlots,
  mergeSlotIntoPayload,
  makeSlotState,
} from "../src/driveSlots";

describe("isLegacyPayload", () => {
  it("flags old flat payloads", () => {
    expect(isLegacyPayload({ layoutMode: "2x3", editorStates: {}, _savedAt: "t" })).toBe(true);
  });
  it("does not flag slotted payloads", () => {
    expect(isLegacyPayload({ slots: {} })).toBe(false);
    expect(isLegacyPayload(null)).toBe(false);
    expect(isLegacyPayload({})).toBe(false);
  });
});

describe("extractSlots", () => {
  it("maps legacy payload to implicit default slot", () => {
    const legacy = { layoutMode: "2x3", editorStates: { a: 1 }, _savedAt: "x" };
    const slots = extractSlots(legacy);
    expect(Object.keys(slots)).toEqual([DEFAULT_SLOT]);
    expect(slots[DEFAULT_SLOT]).toBe(legacy);
  });
  it("returns slots map for new payloads", () => {
    const data = { slots: { a: { layoutMode: "current" }, b: { layoutMode: "2x3" } } };
    expect(extractSlots(data).a.layoutMode).toBe("current");
  });
  it("returns empty for junk", () => {
    expect(extractSlots(null)).toEqual({});
    expect(extractSlots({ slots: "nope" })).toEqual({});
  });
});

describe("mergeSlotIntoPayload", () => {
  it("creates slots on empty existing", () => {
    const out = mergeSlotIntoPayload(null, "a", { layoutMode: "2x3" });
    expect(out.slots.a._slot).toBe("a");
    expect(out.slots.a.layoutMode).toBe("2x3");
  });
  it("preserves other slots on overwrite", () => {
    const existing = { slots: { a: makeSlotState({ v: 1 }, "a"), b: makeSlotState({ v: 2 }, "b") } };
    const out = mergeSlotIntoPayload(existing, "a", { v: 9 });
    expect(out.slots.a.v).toBe(9);
    expect(out.slots.b.v).toBe(2);
  });
  it("upgrades legacy payload to default slot instead of clobbering it", () => {
    const legacy = { layoutMode: "4cards", editorStates: {}, _savedAt: "old" };
    const out = mergeSlotIntoPayload(legacy, "new-slot", { layoutMode: "current" });
    expect(out.slots[DEFAULT_SLOT]._savedAt).toBe("old");
    expect(out.slots["new-slot"].layoutMode).toBe("current");
  });
});

describe("makeSlotState round-trip", () => {
  it("slot written then extracted comes back", () => {
    const payload = mergeSlotIntoPayload({}, "s1", makeSlotState({ editorStates: { k: 1 } }, "s1"));
    const slots = extractSlots(payload);
    expect(slots["s1"].editorStates.k).toBe(1);
    expect(slots["s1"]._savedAt ?? slots["s1"]._slot).toBeTruthy();
  });
});
