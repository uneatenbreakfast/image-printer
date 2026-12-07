/**
 * Shared types for the image printer app.
 *
 * One definition per shape — App, Editor, Controls and pageSpec all import
 * from here so the editor state can never drift between them.
 */

export type LayoutMode = "current" | "2x3" | "4cards" | "4cards-portrait";

export type Slot = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export const ALL_SLOTS: Slot[] = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
];

export interface CanvasMargins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface TextElement {
  id: string;
  x: number;
  y: number;
  content: string;
  fontSize: number;
  fontFamily: string;
  fill: string;
  fontStyle?: string; // 'bold', 'italic', etc.
}

export interface QrCodeElement {
  id: string;
  x: number;
  y: number;
  dataUrl: string; // The generated QR code image Data URL
  size: number; // Size of the QR code on canvas
}

export interface EditorState {
  imageDataUrl: string | null;
  borderColor: string;
  borderThicknessTop: number;
  borderThicknessBottom: number;
  borderThicknessLeft: number;
  borderThicknessRight: number;
  cornerRadius: number;
  texts: TextElement[];
  qrCodes: QrCodeElement[];
  scale: number;
  rotation: number;
  contrast: number; // -100 to 100 (Konva Contrast filter)
  brightness: number; // -1 to 1 (Konva Brighten filter)
  // Default text properties for new text elements
  defaultTextContent: string;
  defaultTextFontSize: number;
  defaultTextColor: string;
}

export type EditorStates = Record<Slot, EditorState>;

/**
 * One range per page setting, in one place.
 *
 * The spec API (`normalizePageSpec`) and the controls both read this table, so a
 * value the API accepts is a value a control can show. Two ranges for one
 * setting was a real defect: the API took `scale: 12` and `canvasMargins.top:
 * 5000`, the slider was clamped to 3 and 100, so the control showed a number the
 * page did not hold, and a margin of 5000 made the print area negative.
 *
 * `min`/`max` are hard limits on both sides. `step` is the control's step only;
 * the API accepts any finite number inside the range.
 */
export interface SettingLimit {
  min: number;
  max: number;
  step: number;
}

/**
 * The settings that carry a range. `qrSize` is API-only: the QR list in the
 * controls has no size slider, so the table is its only limit.
 */
export const LIMITS = {
  scale: { min: 0.1, max: 3, step: 0.05 },
  rotation: { min: 0, max: 360, step: 1 },
  contrast: { min: -100, max: 100, step: 1 },
  brightness: { min: -1, max: 1, step: 0.05 },
  borderThickness: { min: 0, max: 50, step: 1 },
  cornerRadius: { min: 0, max: 100, step: 1 },
  canvasMargins: { min: 0, max: 100, step: 1 },
  textFontSize: { min: 10, max: 100, step: 1 },
  qrSize: { min: 8, max: 1000, step: 1 },
} as const satisfies Record<string, SettingLimit>;

export type LimitName = keyof typeof LIMITS;

/**
 * The card state a fresh page starts with, and the state a template card falls
 * back to when the saved template has no such card.
 *
 * One definition, used by the app's initial state and by
 * `statesFromTemplate`, so a malformed saved template cannot produce a card
 * with missing fields.
 */
export const INITIAL_EDITOR_STATE: EditorState = {
  imageDataUrl: null,
  borderColor: "#000000",
  borderThicknessTop: 0,
  borderThicknessBottom: 0,
  borderThicknessLeft: 0,
  borderThicknessRight: 0,
  cornerRadius: 0,
  texts: [],
  qrCodes: [],
  scale: 1,
  rotation: 0,
  contrast: 0,
  brightness: 0,
  defaultTextContent: "New Text",
  defaultTextFontSize: 20,
  defaultTextColor: "#FF0000",
};

export interface Template {
  name: string;
  borderColor: string;
  borderThicknessTop: number;
  borderThicknessBottom: number;
  borderThicknessLeft: number;
  borderThicknessRight: number;
  cornerRadius: number;
  contrast: number;
  brightness: number;
  defaultTextContent: string;
  defaultTextFontSize: number;
  defaultTextColor: string;
  texts: TextElement[];
  thumbnailDataUrl?: string;
  isDefault?: boolean;
}

export interface ComprehensiveTemplate {
  name: string;
  layoutMode: LayoutMode;
  canvasMargins: CanvasMargins;
  editorStates: EditorStates;
  thumbnailDataUrl?: string;
  createdAt: string;
  isDefault?: boolean;
}
