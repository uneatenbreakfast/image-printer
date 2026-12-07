# Print / Sheet Export

## Overview
Render the composed sheet to the browser print dialog for printing on the Canon Selphy CP1500 (600x400) or saving as a PDF.

## Entry Points & Preconditions
- **Route / Command:** `/` (single page). Dev server `bun dev` → `http://localhost:5280`.
- **Auth / Role:** None.
- **Flags / Setup:** `Print` group expanded by default. At least one card should have content — blank cards print white.

## Core User Flows
1. **Print:** Click `role=button[name="Print Image"]` -> `preparePrintContent` composites every card stage into one offscreen canvas at 3x -> browser print dialog opens with the sheet at `600x400px` (or `400x600px` in 4 Cards Portrait), `@page margin: 0`.
2. **Save as PDF:** In the print dialog choose "Save as PDF" -> react-to-print sets the print document title to `Image Print` (`documentTitle`), which browsers use as the default PDF filename.
3. **Return to editing:** Cancel or complete the dialog -> `onAfterPrint` bumps `printVersion`, forcing the editor to re-render in place of the print canvas.

## Key Selectors & Endpoints
- Print button: `role=button[name="Print Image"]` inside the `Print` group
- Print target: the `div` passed as react-to-print `contentRef` (`printContentRef` in `src/App.tsx`)
- Print-time hidden elements: `.upload-icon-overlay`, `.element-remove-btn` (CSS `@media print`)
- Page size constants: `600x400` (`PRINT_ASPECT_RATIO_*`) and `400x600` (`PRINT_PORTRAIT_*`)
- No HTTP endpoints; nothing is uploaded — output goes through `window.print()`.

## Edge Cases & Traps
- Output is **rasterized at 3x from the live Konva stages** (1800x1200 or 1200x1800), not re-rendered from state. A card whose stage is missing produces a blank area.
- `preparePrintContent` bails out silently (`return`) if a required stage ref is absent: 2x3 needs `top-left` + `top-right`; 4 Cards needs all four. Bail-out means the dialog opens with stale content.
- Only the browser print dialog exports anything — there is no PNG/JPEG "download" button and no clipboard copy.
- Page size is fixed in **pixels**, not mm/A4; the printer driver decides the physical paper. Both the single and 4-card layouts use the same 600x400 sheet.
- During printing the print container's DOM is replaced with the composite canvas; a screenshot taken mid-dialog shows the print canvas, not the editors.
- Print CSS forces white backgrounds on `body, html, #root, .app-container, .editor-panel, div` and zeroes flex/grid gaps — the on-screen dark panel styling is not what prints.
- Images not yet uploaded are indistinguishable from an intentionally empty card in the printout.
- Popup/print blocking in headless browsers prevents `window.print()` from completing; there is no fallback path.

## Code Ownership
- **UI / Entry:** `src/components/Controls.tsx` (Print group button), `src/App.tsx` (`handlePrint`, `printContentRef`, print `pageStyle`)
- **State / Logic:** `src/App.tsx` (`preparePrintContent`, `printVersion`, layout/margin math)
- **Tests:** None (only `tests/driveSlots.test.ts` exists)
