# Application Feature Map

Single-page Vite + React + TypeScript app published to GitHub Pages (`https://uneatenbreakfast.github.io/image-printer/`). There is no router — every feature lives at `/`. State is React memory plus `localStorage`, and Drive persistence goes straight from the browser to the Google Drive REST API.

| Feature | Entry Point | File |
| :--- | :--- | :--- |
| Layout Canvas & Card Modes | `/` → `Layout` group | [layout-canvas.md](./layout-canvas.md) |
| Photo Upload & Image Adjustments | `/` → `Image Upload` / `Image Controls` | [photo-upload-and-adjustments.md](./photo-upload-and-adjustments.md) |
| Borders, Corner Radius & Canvas Margins | `/` → `Border Controls` / `Canvas Margin Controls` | [borders-and-margins.md](./borders-and-margins.md) |
| Text & QR Code Elements | `/` → `Text Controls` / `QR Code Controls` | [text-and-qr-elements.md](./text-and-qr-elements.md) |
| Print / Sheet Export | `/` → `Print` group → `Print Image` | [print-export.md](./print-export.md) |
| Saved Templates (Quick & Comprehensive) | `/` → `Templates` / `Comprehensive Templates` | [saved-templates.md](./saved-templates.md) |
| Google Drive Save & Load | `/` → `Google Drive` group | [drive-save-load.md](./drive-save-load.md) |

## Testing note

Only one automated test file exists: `tests/driveSlots.test.ts` (`bun run test` → `vitest run`). It covers the pure slot payload logic only; there are no DOM/E2E tests and no `data-testid` attributes anywhere in `src/`. All selectors below therefore rely on visible text, `role`, placeholder text, or the one `aria-label` pair on the fullscreen button and the load dialog.
