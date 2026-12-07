# Photo Upload & Image Adjustments

## Overview
Load a photo onto the active card, then tune its scale, rotation, contrast and brightness — or remove it.

## Entry Points & Preconditions
- **Route / Command:** `/` (single page). Dev server `bun dev` → `http://localhost:5280`.
- **Auth / Role:** None.
- **Flags / Setup:** `Image Upload` group expanded by default; `Image Controls` collapsed by default. Upload is per-card, not global.

## Core User Flows
1. **Upload via sidebar:** In `Image Upload` click the file input -> pick a file (`accept="image/*"`) -> image is fitted and centered inside the margin/border-clipped area of the active card.
2. **Upload via canvas:** Click the `+` overlay on an empty card (or the loaded image itself) -> the same hidden file input opens (`Editor` calls `onUploadClick`).
3. **Adjust:** Expand `Image Controls` -> drag `Scale:` (0.1–3, step 0.05), `Rotation:` (0–360) or use the `0°` / `90°` / `180°` / `270°` presets, `Contrast:` (-100–100), `Brightness:` (-1–1, step 0.05) -> canvas image updates immediately.
4. **Remove:** `role=button[name="Remove Image"]` -> `imageDataUrl` cleared for the active card; the `+` overlay returns.

## Key Selectors & Endpoints
- File input: `input[type="file"][accept="image/*"]` (no label element, no `data-testid`; in 2x3 the heading reads `Active Image Upload`)
- Empty-card overlay: `.upload-icon-overlay` (plain `div` with `onClick`, no role)
- Scale / rotation / contrast / brightness: `input[type="range"]` scoped under their `Scale:` / `Rotation:` / `Contrast:` / `Brightness:` labels
- Remove: `role=button[name="Remove Image"]`
- No network calls; the file is read with `FileReader.readAsDataURL`.

## Edge Cases & Traps
- The `+` overlay is a non-focusable `div` — automation must click coordinates or drive the file input directly.
- Scale and rotation are **not** saved by quick templates (`saveTemplate` destructures them out) but **are** saved in Drive slots.
- Contrast/brightness run through Konva filters and call `node.cache()`; a screenshot taken immediately after a slider move can still show the pre-filter frame.
- Only one image per card; uploading again replaces the previous image with no confirmation.
- `handleImageChange` never resets `event.target.value` (the Drive JSON picker does), so re-selecting the identical file depends on browser change-event behavior.
- Print output is rasterized from the on-screen stage, so scale/rotation reduce effective print resolution.
- In multi-card layouts the file input always targets whichever card was last clicked.

## Code Ownership
- **UI / Entry:** `src/components/Controls.tsx` (Image Upload + Image Controls groups), `src/components/Editor.tsx` (overlay, image node)
- **State / Logic:** `src/App.tsx` (`handleImageUpload`, `handleScaleChange`, `handleRotationChange`, `handleContrastChange`, `handleBrightnessChange`, `handleRemoveImage`)
- **Tests:** None (only `tests/driveSlots.test.ts` exists)
