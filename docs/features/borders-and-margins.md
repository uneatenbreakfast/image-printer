# Borders, Corner Radius & Canvas Margins

## Overview
Frame the photo with per-edge borders in any color, round the corners, and inset the whole content area from the sheet edge.

## Entry Points & Preconditions
- **Route / Command:** `/` (single page). Dev server `bun dev` → `http://localhost:5280`.
- **Auth / Role:** None.
- **Flags / Setup:** `Border Controls` and `Canvas Margin Controls` are both collapsed by default — expand the section header first.

## Core User Flows
1. **Uniform border:** Expand `Border Controls` -> drag `All Borders:` (0–50px) -> all four edges get the same thickness on the active card.
2. **Per-edge border:** Click `role=button[name="Adjust Individual Borders"]` -> four sliders `Top Thickness:` / `Bottom Thickness:` / `Left Thickness:` / `Right Thickness:` (0–50px) appear; the button toggles to `Hide`.
3. **Border color:** Use the `Color:` SketchPicker -> picking a swatch writes `color.hex` to `borderColor`.
4. **Round corners:** Drag `Corner Radius:` (0–100px) -> the image clip path gets rounded corners inset by the border thickness.
5. **Canvas margins:** Expand `Canvas Margin Controls` -> set `Top:` / `Bottom:` / `Left:` / `Right:` (0–100px each) -> image refits and text/QR elements on the active card shift by the margin delta.

## Key Selectors & Endpoints
- Section headers (click to expand/collapse): `role=heading` elements whose text starts with `Border Controls` / `Canvas Margin Controls` — each is an `<h3>` with a trailing `+` / `−` glyph span, so match with `[name*="Border Controls"]`
- Borders: slider under label `All Borders: <n>px`; individual toggler `role=button[name="Adjust Individual Borders"]` / `role=button[name="Hide"]`
- Corner radius: slider under label `Corner Radius: <n>px`
- Border color: react-color `SketchPicker` — no ARIA label; the hex field is an `input` inside the picker
- Margins: sliders under labels `Top:`, `Bottom:`, `Left:`, `Right:` (values render as `<n>px`)
- No network endpoints.

## Edge Cases & Traps
- The `All Borders` slider is a *derived average* of the four edges; the label and thumb jump to the average whenever edges differ. Dragging it overwrites all four.
- Margins are global state but the element shift is applied only to the **active** card (`setActiveState`), so changing a margin desynchronises text/QR positions across cards.
- In 4-card layouts the single global margin is split per card edge: top-left receives top+left, top-right top+right, bottom-left bottom+left, bottom-right bottom+right.
- Margins and borders both shrink the image area (`availableWidth/Height` minus margins, then clip minus border), so raising a margin reflows the photo.
- Border thickness is drawn *behind* the clipped image group; a border thicker than the card simply covers more of the photo.
- Border color/radius/thickness are saved by both quick and comprehensive templates; **margins are only saved by comprehensive templates and Drive slots**.
- Default border color is `#000000` and all thicknesses are 0, so a fresh card shows no frame until a value changes.

## Code Ownership
- **UI / Entry:** `src/components/Controls.tsx` (Border Controls, Canvas Margin Controls), `src/components/Editor.tsx` (border `Rect`s + rounded clip `clipFunc`)
- **State / Logic:** `src/App.tsx` (`handleBorderThickness*Change`, `handleBorderColorChange`, `handleCornerRadiusChange`, `handleCanvasMargin*Change`, `canvasMargins`)
- **Tests:** None (only `tests/driveSlots.test.ts` exists)
