// Pure logic for multi-slot Drive persistence. Kept free of DOM/fetch so it
// is unit-testable. Payload format: { slots: { <name>: <state> }, ...legacy }
// Legacy payloads (flat { layoutMode, editorStates, _savedAt }) are treated as
// the implicit "default" slot.

export const DEFAULT_SLOT = "default";

export function isLegacyPayload(data: any): boolean {
  return (
    data !== null &&
    typeof data === "object" &&
    !data.slots &&
    (data.layoutMode !== undefined || data.editorStates !== undefined)
  );
}

/** Normalize any stored payload into a { slotName -> state } map. */
export function extractSlots(data: any): Record<string, any> {
  if (!data || typeof data !== "object") return {};
  if (isLegacyPayload(data)) return { [DEFAULT_SLOT]: data };
  const slots = data.slots;
  if (!slots || typeof slots !== "object") return {};
  return slots;
}

/** Merge a saved slot into an existing remote payload (read-modify-write). */
export function mergeSlotIntoPayload(
  existing: any,
  slotName: string,
  state: any
): any {
  const base =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? { ...existing }
      : {};
  // A legacy flat payload occupies the implicit default slot; preserve it.
  if (!base.slots && isLegacyPayload(existing)) {
    base.slots = { [DEFAULT_SLOT]: existing };
  }
  if (!base.slots || typeof base.slots !== "object") base.slots = {};
  base.slots = { ...base.slots, [slotName]: { ...state, _slot: slotName } };
  return base;
}

/** Wrap a legacy-shaped state under its slot when writing. */
export function makeSlotState(
  state: Record<string, any>,
  slotName: string
): Record<string, any> {
  return { ...state, _slot: slotName };
}
