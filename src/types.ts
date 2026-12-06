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
