import Konva from "konva";
import React, { useState, useRef, useCallback, useEffect, useMemo, useLayoutEffect } from "react";
import { useReactToPrint } from "react-to-print";
import "./App.css";
import Editor from "./components/Editor";
import Controls from "./components/Controls";
import QRCode from "qrcode"; // Import qrcode library
import {
  imagePrinterTemplatesDefault,
  imagePrinterComprehensiveTemplatesDefaults
} from "./defaultTemplates";
import { driveReadSlot, driveWriteSlot, driveListSlots, setServiceAccount, setDriveFileId } from "./drive";
import KeyLinkUnlock from "./components/KeyLinkUnlock";
import { parseKeyLink, type KeyLinkPayload } from "./keyLink";
import {
  INITIAL_EDITOR_STATE,
  type ComprehensiveTemplate,
  type EditorState,
  type QrCodeElement,
  type Template,
  type TextElement,
} from "./types";
import {
  API_HELP,
  buildSpecUrl as buildSpecLink,
  stateToPageSpec,
  templateNameError,
  type ApplyResult,
} from "./pageSpec";
import {
  applyToCommittedPage,
  comprehensiveTemplateFrom,
  createApplySequence,
  createCommittedPage,
  savedPageSettings,
  statesFromSaved,
  statesFromTemplate,
  templatePageSettings,
  type CommittedPageStore,
} from "./pageSpecApply";
import { createImagePrinterApi, type ImagePrinterApi, type PageApiState } from "./pageApi";
import { inlineImageAsDataUrl } from "./inlineImage";
import {
  bootstrapFromSearch,
  commitPageToApp,
  installImagePrinter,
  syncCommittedPage,
  templateApiState,
} from "./appWiring";
import SpecPanel from "./components/SpecPanel";
import { createTemplateStore, type TemplateStore } from "./templateStore";
import {
  KEY_LINK_IDLE,
  dismissKeyLink,
  keyLinkAfterUnlock,
  keyLinkPromptVisible,
  keyLinkReopenVisible,
  keyLinkSessionForLink,
  reopenKeyLink,
  type KeyLinkSession,
} from "./keyLinkSession";

const PRINT_ASPECT_RATIO_WIDTH = 600;
const PRINT_ASPECT_RATIO_HEIGHT = 400;
const PRINT_PORTRAIT_WIDTH = 400;
const PRINT_PORTRAIT_HEIGHT = 600;

/** Size the "Add QR code" button gives a new code. */
const QR_DEFAULT_SIZE = 100;

/**
 * The one QR encoder.
 *
 * Both the "Add QR code" button and the page API use it, so the correction
 * level cannot drift between the two paths. The raster is generated at the
 * requested size: the canvas draws the picture at `size`, and a 100 px bitmap
 * stretched to 300 px or more can fail to scan.
 */
const encodeQr = (content: string, size: number = QR_DEFAULT_SIZE) =>
  QRCode.toDataURL(content, { errorCorrectionLevel: "H", width: size });

/**
 * The one card state a fresh page uses. It lives in `types.ts` because
 * `statesFromTemplate` needs the same fallback for a template that is missing a
 * card.
 */
const initialEditorState: EditorState = INITIAL_EDITOR_STATE;

const defaultTemplates: Template[] = (JSON.parse(imagePrinterTemplatesDefault) as Template[]).map((t) => ({ ...t, isDefault: true }));
const defaultComprehensiveTemplates: ComprehensiveTemplate[] = (JSON.parse(imagePrinterComprehensiveTemplatesDefaults) as ComprehensiveTemplate[]).map((t) => ({ ...t, isDefault: true }));

/**
 * The comprehensive templates saved in this browser.
 *
 * A stored entry is not validated here: `templatePageSettings` and
 * `statesFromTemplate` check it when it reaches the page, so a damaged entry
 * cannot write `undefined` into the layout or the margins.
 */
function storedComprehensiveTemplates(): ComprehensiveTemplate[] {
  try {
    const saved = localStorage.getItem("imagePrinterComprehensiveTemplates");
    return saved ? (JSON.parse(saved) as ComprehensiveTemplate[]) : [];
  } catch (error) {
    console.error("Failed to parse comprehensive templates:", error);
    return [];
  }
}

// Drive API client lives in ./drive (pure static, WebCrypto-signed JWT)

function App() {
  const [layoutMode, setLayoutMode] = useState<
    "current" | "2x3" | "4cards" | "4cards-portrait"
  >("current");
  const [activeEditor, setActiveEditor] = useState<
    "top-left" | "top-right" | "bottom-left" | "bottom-right"
  >("top-left");

  // Canvas margins state (applies to entire canvas area, not per-card)
  const [canvasMargins, setCanvasMargins] = useState({
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  });

  const [driveStatus, setDriveStatus] = useState<"idle" | "saving" | "loading" | "error">("idle");

  // One notice for a page-spec link that did not load. The spec panel opens
  // with this message, so a broken `?page=` value or a dead `?specUrl=` host is
  // visible to the person who opened the link, not only in the console.
  const [specNotice, setSpecNotice] = useState<string | null>(null);
  // ---- Encrypted key links (#k=...) ----
  const [keyLinkSession, setKeyLinkSession] = useState<KeyLinkSession>(KEY_LINK_IDLE);
  const [keyLinkError, setKeyLinkError] = useState("");
  // Bumped when a key link writes the stored Drive settings, so the panel re-reads them.
  const [driveConfigVersion, setDriveConfigVersion] = useState(0);

  /** Read the fragment now. Runs at mount and on every hash or history change. */
  const readKeyLinkFromHash = useCallback(() => {
    try {
      setKeyLinkSession(keyLinkSessionForLink(parseKeyLink(window.location.hash)));
      setKeyLinkError("");
    } catch (e) {
      setKeyLinkSession(KEY_LINK_IDLE);
      setKeyLinkError(e instanceof Error && e.message ? e.message : "This key link is damaged.");
    }
  }, []);

  // A pasted link is a same-document navigation: no reload, so `hashchange`
  // must be listened for or the prompt never shows in an open tab.
  useLayoutEffect(() => {
    readKeyLinkFromHash();
    window.addEventListener("hashchange", readKeyLinkFromHash);
    window.addEventListener("popstate", readKeyLinkFromHash);
    return () => {
      window.removeEventListener("hashchange", readKeyLinkFromHash);
      window.removeEventListener("popstate", readKeyLinkFromHash);
    };
  }, [readKeyLinkFromHash]);

  const clearKeyLinkHash = useCallback(() => {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);

  // Browser fullscreen state + toggle
  const [isFullscreen, setIsFullscreen] = useState(false);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }, []);

  useLayoutEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const [editorStates, setEditorStates] = useState<
    Record<
      "top-left" | "top-right" | "bottom-left" | "bottom-right",
      EditorState
    >
  >({
    "top-left": initialEditorState,
    "top-right": initialEditorState,
    "bottom-left": initialEditorState,
    "bottom-right": initialEditorState,
  });

  // The page the last commit wrote, readable before React renders.
  //
  // The page API reads this store, not `layoutMode`/`editorStates`, so a second
  // `await apply(...)` in the same tick acts on the page the first call built.
  // Reading the render closure made the second call map its pictures onto the
  // old layout and commit the page back to one card.
  const committedPage = useRef<CommittedPageStore | null>(null);
  if (!committedPage.current) {
    committedPage.current = createCommittedPage({
      layoutMode,
      canvasMargins,
      editorStates,
    });
  }

  // A user edit, a Drive load and a template load all write React state
  // directly. Adopt that state, so the store is always the page on screen.
  // A layout effect, not an effect: it runs before the paint, so an apply that
  // resolves at the same time still merges against the edit the user just made.
  useLayoutEffect(() => {
    syncCommittedPage(committedPage.current, { layoutMode, canvasMargins, editorStates });
  }, [canvasMargins, editorStates, layoutMode]);

  const [userTemplates, setUserTemplates] = useState<Template[]>(() => {
    try {
      const saved = localStorage.getItem("imagePrinterTemplates");
      return saved ? JSON.parse(saved) : [];
    } catch (error) {
      console.error("Failed to parse templates from localStorage:", error);
      return [];
    }
  });

  const templates = useMemo(() => {
    return [...userTemplates, ...defaultTemplates];
  }, [userTemplates]);

  // Save templates to localStorage whenever they change
  React.useEffect(() => {
    try {
      localStorage.setItem("imagePrinterTemplates", JSON.stringify(userTemplates));
    } catch (error) {
      console.error("Failed to save templates to localStorage:", error);
    }
  }, [userTemplates]);

  // Comprehensive templates, in a store the page API can read at call time.
  //
  // A save used to write React state only, so a read in the same tick — the
  // API's list, or an apply that names the template just saved — still saw the
  // list from the last render and answered `template "<name>": not found` until
  // a paint. The store is written first, so one tick sees its own save. The
  // store's `onChange` is the one place the list is saved to `localStorage` and
  // the one place React is asked to draw it, so the button and the API cannot
  // persist different lists.
  const [, setTemplateVersion] = useState(0);
  const templateStore = useRef<TemplateStore | null>(null);
  if (!templateStore.current) {
    templateStore.current = createTemplateStore(
      defaultComprehensiveTemplates,
      storedComprehensiveTemplates(),
      (userTemplates) => {
        try {
          localStorage.setItem(
            "imagePrinterComprehensiveTemplates",
            JSON.stringify(userTemplates),
          );
        } catch (error) {
          console.error("Failed to save comprehensive templates:", error);
        }
        setTemplateVersion((version) => version + 1);
      },
    );
  }

  // The controls list, read from the store rather than composed a second time
  // here: one rule for both readers.
  const comprehensiveTemplates = templateStore.current.read();

  // Update combined canvas dimensions when layout mode changes
  React.useEffect(() => {
    const canvas = combinedPrintCanvasRef.current;
    if (canvas) {
      if (layoutMode === "4cards-portrait") {
        canvas.width = PRINT_PORTRAIT_WIDTH;
        canvas.height = PRINT_PORTRAIT_HEIGHT;
      } else {
        canvas.width = PRINT_ASPECT_RATIO_WIDTH;
        canvas.height = PRINT_ASPECT_RATIO_HEIGHT;
      }
    }
  }, [layoutMode]);

  // Refs for all editor stages
  const editorStageRefs = useRef<
    Record<
      "top-left" | "top-right" | "bottom-left" | "bottom-right",
      Konva.Stage | null
    >
  >({
    "top-left": null,
    "top-right": null,
    "bottom-left": null,
    "bottom-right": null,
  });

  // New ref for the hidden combined print canvas
  const combinedPrintCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Ref for react-to-print v3 contentRef API
  const printContentRef = useRef<HTMLDivElement | null>(null);

  // Ref for the editor panel (to measure available width for responsive scaling)
  const editorPanelRef = useRef<HTMLDivElement | null>(null);
  // Ref for the inner content wrapper (to measure natural content width)
  const editorContentRef = useRef<HTMLDivElement | null>(null);
  // Scale factor to shrink the editor canvas to fit narrow windows
  const [fitScale, setFitScale] = useState(1);

  // Responsive scaling: shrink editor content to fit the panel when the window is narrow
  useLayoutEffect(() => {
    const panel = editorPanelRef.current;
    const content = editorContentRef.current;
    if (!panel || !content) return;

    const measure = () => {
      const cs = getComputedStyle(panel);
      const avail =
        panel.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const natural = content.offsetWidth;
      if (avail > 0 && natural > 0) {
        setFitScale(Math.min(1, avail / natural));
      }
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(panel);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [layoutMode]);


  const editorRef = useRef<Konva.Stage | null>(null); // Ref for printing single editor's Konva Stage

  // Ref for the file input element
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Function to trigger the file input click
  const triggerFileInput = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  // activeState and setActiveState for managing editor state
  const activeState =
    layoutMode === "current"
      ? editorStates["top-left"]
      : editorStates[activeEditor];
  const setActiveState = useCallback(
    (newState: React.SetStateAction<EditorState>) => {
      let editorKey: "top-left" | "top-right" | "bottom-left" | "bottom-right";
      if (layoutMode === "current") {
        editorKey = "top-left"; // Default for single layout
      } else if (layoutMode === "2x3") {
        // For 2x3, we only use 'top-left' and 'top-right' for active editor, so map them back
        editorKey =
          activeEditor === "top-left" || activeEditor === "top-right"
            ? activeEditor
            : "top-left";
      } else {
        // '4cards' and '4cards-portrait' layouts
        editorKey = activeEditor;
      }

      setEditorStates((prev) => ({
        ...prev,
        [editorKey]:
          typeof newState === "function" ? newState(prev[editorKey]) : newState,
      }));
    },
    [activeEditor, layoutMode],
  );

  const handleImageUpload = useCallback(
    (dataUrl: string) => {
      setActiveState((prev) => ({ ...prev, imageDataUrl: dataUrl }));
    },
    [setActiveState],
  );

  const handleBorderColorChange = useCallback(
    (color: string) => {
      setActiveState((prev) => ({ ...prev, borderColor: color }));
    },
    [setActiveState],
  );

  const handleBorderThicknessTopChange = useCallback(
    (thickness: number) => {
      setActiveState((prev) => ({ ...prev, borderThicknessTop: thickness }));
    },
    [setActiveState],
  );

  const handleBorderThicknessBottomChange = useCallback(
    (thickness: number) => {
      setActiveState((prev) => ({ ...prev, borderThicknessBottom: thickness }));
    },
    [setActiveState],
  );

  const handleBorderThicknessLeftChange = useCallback(
    (thickness: number) => {
      setActiveState((prev) => ({ ...prev, borderThicknessLeft: thickness }));
    },
    [setActiveState],
  );

  const handleBorderThicknessRightChange = useCallback(
    (thickness: number) => {
      setActiveState((prev) => ({ ...prev, borderThicknessRight: thickness }));
    },
    [setActiveState],
  );

  const handleBorderThicknessAllChange = useCallback(
    (thickness: number) => {
      setActiveState((prev) => ({
        ...prev,
        borderThicknessTop: thickness,
        borderThicknessBottom: thickness,
        borderThicknessLeft: thickness,
        borderThicknessRight: thickness,
      }));
    },
    [setActiveState],
  );

  const handleCornerRadiusChange = useCallback(
    (radius: number) => {
      setActiveState((prev) => ({ ...prev, cornerRadius: radius }));
    },
    [setActiveState],
  );

  const handleScaleChange = useCallback(
    (scale: number) => {
      setActiveState((prev) => ({ ...prev, scale }));
    },
    [setActiveState],
  );

  const handleRotationChange = useCallback(
    (rotation: number) => {
      setActiveState((prev) => ({ ...prev, rotation }));
    },
    [setActiveState],
  );

  const handleContrastChange = useCallback(
    (contrast: number) => {
      setActiveState((prev) => ({ ...prev, contrast }));
    },
    [setActiveState],
  );

  const handleBrightnessChange = useCallback(
    (brightness: number) => {
      setActiveState((prev) => ({ ...prev, brightness }));
    },
    [setActiveState],
  );

  const handleAddText = useCallback(
    (content: string) => {
      // Removed fontSize and fill as they come from activeState
      setActiveState((prev) => {
        const newText: TextElement = {
          id: `text-${prev.texts.length}-${Date.now()}`,
          x: 50,
          y: 50,
          content,
          fontSize: prev.defaultTextFontSize, // Use default from activeState
          fontFamily: "Arial",
          fill: prev.defaultTextColor, // Use default from activeState
        };
        return { ...prev, texts: [...prev.texts, newText] };
      });
    },
    [setActiveState],
  );

  const handleTextDragEnd = useCallback(
    (id: string, newX: number, newY: number) => {
      setActiveState((prev) => ({
        ...prev,
        texts: prev.texts.map((text) =>
          text.id === id ? { ...text, x: newX, y: newY } : text,
        ),
      }));
    },
    [setActiveState],
  );

  const handleEditText = useCallback(
    (id: string, newContent: string) => {
      setActiveState((prev) => ({
        ...prev,
        texts: prev.texts.map((text) =>
          text.id === id ? { ...text, content: newContent } : text,
        ),
      }));
    },
    [setActiveState],
  );

  const handleToggleTextBold = useCallback(
    (id: string) => {
      setActiveState((prev) => ({
        ...prev,
        texts: prev.texts.map((text) =>
          text.id === id
            ? {
                ...text,
                fontStyle: text.fontStyle === "bold" ? "normal" : "bold",
              }
            : text,
        ),
      }));
    },
    [setActiveState],
  );

  // Handlers for default text properties
  const handleDefaultTextContentChange = useCallback(
    (content: string) => {
      setActiveState((prev) => ({ ...prev, defaultTextContent: content }));
    },
    [setActiveState],
  );

  const handleDefaultTextFontSizeChange = useCallback(
    (size: number) => {
      setActiveState((prev) => ({ ...prev, defaultTextFontSize: size }));
    },
    [setActiveState],
  );

  const handleDefaultTextColorChange = useCallback(
    (color: string) => {
      setActiveState((prev) => ({ ...prev, defaultTextColor: color }));
    },
    [setActiveState],
  );

  // Canvas margin handlers (apply to entire canvas area)
  const handleCanvasMarginTopChange = useCallback((margin: number) => {
    const marginDelta = margin - canvasMargins.top;
    setActiveState(prev => ({
      ...prev,
      texts: prev.texts.map(text => ({ ...text, y: text.y + marginDelta })),
      qrCodes: prev.qrCodes.map(qr => ({ ...qr, y: qr.y + marginDelta })),
    }));
    setCanvasMargins(prev => ({ ...prev, top: margin }));
  }, [canvasMargins.top, setActiveState]);

  const handleCanvasMarginBottomChange = useCallback((margin: number) => {
    const marginDelta = margin - canvasMargins.bottom;
    setActiveState(prev => ({
      ...prev,
      texts: prev.texts.map(text => ({ ...text, y: text.y - marginDelta })),
      qrCodes: prev.qrCodes.map(qr => ({ ...qr, y: qr.y - marginDelta })),
    }));
    setCanvasMargins(prev => ({ ...prev, bottom: margin }));
  }, [canvasMargins.bottom, setActiveState]);

  const handleCanvasMarginLeftChange = useCallback((margin: number) => {
    const marginDelta = margin - canvasMargins.left;
    setActiveState(prev => ({
      ...prev,
      texts: prev.texts.map(text => ({ ...text, x: text.x + marginDelta })),
      qrCodes: prev.qrCodes.map(qr => ({ ...qr, x: qr.x + marginDelta })),
    }));
    setCanvasMargins(prev => ({ ...prev, left: margin }));
  }, [canvasMargins.left, setActiveState]);

  const handleCanvasMarginRightChange = useCallback((margin: number) => {
    const marginDelta = margin - canvasMargins.right;
setActiveState(prev => ({
      ...prev,
      texts: prev.texts.map(text => ({ ...text, x: text.x - marginDelta })),
      qrCodes: prev.qrCodes.map(qr => ({ ...qr, x: qr.x - marginDelta })),
    }));
    setCanvasMargins(prev => ({ ...prev, right: margin }));
  }, [canvasMargins.right, setActiveState]);

  const handleAddQrCode = useCallback(
    async (url: string) => {
      if (!url) {
        alert("QR Code URL cannot be empty.");
        return;
      }
      try {
        const qrDataUrl = await encodeQr(url, QR_DEFAULT_SIZE);
        setActiveState((prev) => {
          const newQrCode: QrCodeElement = {
            id: `qrcode-${prev.qrCodes.length}-${Date.now()}`,
            x: 100, // Default position
            y: 100, // Default position
            dataUrl: qrDataUrl,
            size: QR_DEFAULT_SIZE, // Default size
          };
          return { ...prev, qrCodes: [...prev.qrCodes, newQrCode] };
        });
      } catch (err) {
        console.error("Failed to generate QR code:", err);
        alert("Failed to generate QR code. Please check the URL.");
      }
    },
    [setActiveState],
  );

  const onQrCodeDragEnd = useCallback(
    (id: string, newX: number, newY: number) => {
      setActiveState((prev) => ({
        ...prev,
        qrCodes: prev.qrCodes.map((qr) =>
          qr.id === id ? { ...qr, x: newX, y: newY } : qr,
        ),
      }));
    },
    [setActiveState],
  );

  const handleRemoveImage = useCallback(() => {
    setActiveState((prev) => ({ ...prev, imageDataUrl: null }));
  }, [setActiveState]);

  const handleRemoveQrCode = useCallback(
    (id: string) => {
      setActiveState((prev) => ({
        ...prev,
        qrCodes: prev.qrCodes.filter((qr) => qr.id !== id),
      }));
    },
    [setActiveState],
  );

  const handleRemoveText = useCallback(
    (id: string) => {
      setActiveState((prev) => ({
        ...prev,
        texts: prev.texts.filter((text) => text.id !== id),
      }));
    },
    [setActiveState],
  );

  const generateThumbnail = useCallback(
    async (state: EditorState): Promise<string> => {
      const THUMBNAIL_SIZE = 100;
      const stage = new Konva.Stage({
        container: document.createElement("div"),
        width: THUMBNAIL_SIZE,
        height: THUMBNAIL_SIZE,
      });
      const layer = new Konva.Layer();
      stage.add(layer);

      // Draw background
      layer.add(
        new Konva.Rect({
          x: 0,
          y: 0,
          width: THUMBNAIL_SIZE,
          height: THUMBNAIL_SIZE,
          fill: "#eeeeee",
        }),
      );

      // Draw border (simplified for thumbnail)
      const hasBorder = state.borderThicknessTop > 0 || state.borderThicknessBottom > 0 ||
                        state.borderThicknessLeft > 0 || state.borderThicknessRight > 0;
      if (hasBorder) {
        layer.add(
          new Konva.Rect({
            x: 0,
            y: 0,
            width: THUMBNAIL_SIZE,
            height: THUMBNAIL_SIZE,
            fill: state.borderColor,
            cornerRadius: state.cornerRadius + Math.max(
              state.borderThicknessTop,
              state.borderThicknessBottom,
              state.borderThicknessLeft,
              state.borderThicknessRight
            ),
          }),
        );
      }

      // Draw text placeholder
      if (state.defaultTextContent) {
        const text = new Konva.Text({
          x: 5,
          y: 5,
          text:
            state.defaultTextContent.substring(0, 10) +
            (state.defaultTextContent.length > 10 ? "..." : ""), // Truncate text
          fontSize: 10,
          fill: state.defaultTextColor,
          width: THUMBNAIL_SIZE - 10,
          height: THUMBNAIL_SIZE - 10,
          verticalAlign: "middle",
          align: "center",
        });
        layer.add(text);
      }

      layer.draw();
      const dataUrl = await stage.toDataURL();
      stage.destroy();
      return dataUrl;
    },
    [],
  );

  const saveTemplate = useCallback(
    async (name: string) => {
      if (!name) {
        alert("Template name cannot be empty.");
        return;
      }
      const { imageDataUrl, scale, rotation, qrCodes, ...settingsToSave } =
        activeState;
      const thumbnailDataUrl = await generateThumbnail(activeState); // Generate thumbnail

      const newTemplate: Template = {
        name,
        ...settingsToSave,
        thumbnailDataUrl,
      };
      setUserTemplates((prev) => {
        const existingIndex = prev.findIndex((t) => t.name === name);
        if (existingIndex > -1) {
          const updatedTemplates = [...prev];
          updatedTemplates[existingIndex] = newTemplate;
          return updatedTemplates;
        }
        return [newTemplate, ...prev];
      });
    },
    [activeState, setUserTemplates, generateThumbnail],
  );

  const loadTemplate = useCallback(
    (template: Template) => {
      setActiveState((prev) => ({
        ...prev,
        borderColor: template.borderColor,
        borderThicknessTop: template.borderThicknessTop,
        borderThicknessBottom: template.borderThicknessBottom,
        borderThicknessLeft: template.borderThicknessLeft,
        borderThicknessRight: template.borderThicknessRight,
        cornerRadius: template.cornerRadius,
        contrast: template.contrast ?? 0,
        brightness: template.brightness ?? 0,
        defaultTextContent: template.defaultTextContent,
        defaultTextFontSize: template.defaultTextFontSize,
        defaultTextColor: template.defaultTextColor,
        texts: template.texts || [], // Restore text elements from template
      }));
    },
    [setActiveState],
  );

  const deleteTemplate = useCallback(
    (name: string) => {
      const isDefault = defaultTemplates.some((t) => t.name === name);
      if (isDefault) {
        alert("Cannot delete default templates.");
        return;
      }

      if (
        window.confirm(`Are you sure you want to delete template "${name}"?`)
      ) {
        setUserTemplates((prev) => {
          const updatedTemplates = prev.filter((t) => t.name !== name);
          return updatedTemplates;
        });
      }
    },
    [setUserTemplates],
  );

  // Comprehensive template handlers
  /**
   * Store one saved template. The controls button and `imagePrinter.saveTemplate`
   * both land here, so the list and its localStorage copy have one writer.
   * Returns true when it replaced a template with the same name.
   *
   * The store is written before React state, so a caller that saves and then
   * reads in the same tick — `listTemplates()`, or `apply({template})` — sees
   * the name without waiting for a paint. The store's `onChange` saves the list
   * and redraws it, so this cannot persist one list and show another.
   */
  const storeComprehensiveTemplate = useCallback(
    (template: ComprehensiveTemplate): boolean =>
      templateStore.current!.save(template),
    [],
  );

  const saveComprehensiveTemplate = useCallback(async (name: string) => {
    const clean = name.trim();
    // One name rule for this button and the page API: no blank name, no name
    // that would shadow a built-in template.
    const refused = templateNameError(
      clean,
      defaultComprehensiveTemplates.map((template) => template.name),
    );
    if (refused) {
      alert(refused.replace(/^name: /, ""));
      return;
    }

    // Build the thumbnail from the page as committed, and save the same page, so
    // the preview and the saved settings cannot describe different pages.
    const page = committedPage.current!.read();
    const thumbnailDataUrl = await generateThumbnail(page.editorStates["top-left"]);
    storeComprehensiveTemplate(
      comprehensiveTemplateFrom(clean, page, { thumbnailDataUrl }),
    );
  }, [generateThumbnail, storeComprehensiveTemplate]);

  const loadComprehensiveTemplate = useCallback((template: ComprehensiveTemplate) => {
    // A stored template is never validated: an older build, a hand-edited
    // localStorage entry or a Drive copy can hold an unknown layout and no
    // margins. `templatePageSettings` is the same check the spec API uses, so no
    // `undefined` layout and no `undefined * multiplier` = NaN can reach the page
    // or the print path.
    const settings = templatePageSettings(template, layoutMode);

    setLayoutMode(settings.layoutMode);
    setCanvasMargins(settings.canvasMargins ?? canvasMargins);

    // One rule for both paths: pageSpecApply.statesFromTemplate drops the
    // pictures, which a template never stores, so this and the spec API cannot
    // drift apart.
    setEditorStates(statesFromTemplate(template));

    // Also update active editor if needed based on layout
    if (settings.layoutMode !== "current") {
      setActiveEditor("top-left");
    }

    for (const warning of settings.warnings) {
      console.warn(`[imagePrinter] ${warning}`);
    }

    // Notify user that images need to be re-uploaded
    const more =
      settings.warnings.length > 0 ? `\n\n${settings.warnings.join("\n")}` : "";
    alert(`Template "${template.name}" loaded. Please re-upload images as they are not saved in templates.${more}`);
  }, [layoutMode, canvasMargins, setLayoutMode, setCanvasMargins, setEditorStates, setActiveEditor]);

  const deleteComprehensiveTemplate = useCallback((name: string) => {
    const isDefault = defaultComprehensiveTemplates.some((t) => t.name === name);
    if (isDefault) {
      alert("Cannot delete default templates.");
      return;
    }

    if (window.confirm(`Delete comprehensive template "${name}"?`)) {
      // Through the store, so the list the API reads, the list on screen and
      // the list in localStorage lose the template in the same tick.
      templateStore.current!.remove(name);
    }
  }, []);

  // High-resolution print preparation
  const preparePrintContent = useCallback(async () => {
    const printContainer = printContentRef.current;
    if (!printContainer) return;

    // Create a high-res canvas for printing
    let printWidth: number;
    let printHeight: number;

    if (layoutMode === "4cards-portrait") {
      printWidth = PRINT_PORTRAIT_WIDTH;
      printHeight = PRINT_PORTRAIT_HEIGHT;
    } else {
      printWidth = PRINT_ASPECT_RATIO_WIDTH;
      printHeight = PRINT_ASPECT_RATIO_HEIGHT;
    }

    // High-res multiplier
    const multiplier = 3;
    const highResWidth = printWidth * multiplier;
    const highResHeight = printHeight * multiplier;

    const printCanvas = document.createElement("canvas");
    printCanvas.width = highResWidth;
    printCanvas.height = highResHeight;
    printCanvas.style.width = `${printWidth}px`;
    printCanvas.style.height = `${printHeight}px`;

    const ctx = printCanvas.getContext("2d");
    if (!ctx) return;

    // White background
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, highResWidth, highResHeight);

    // Calculate content area size after margins (in high-res)
    const marginLeft = canvasMargins.left * multiplier;
    const marginRight = canvasMargins.right * multiplier;
    const marginTop = canvasMargins.top * multiplier;
    const marginBottom = canvasMargins.bottom * multiplier;

    const contentWidth = highResWidth - marginLeft - marginRight;
    const contentHeight = highResHeight - marginTop - marginBottom;

    // Capture stages at high resolution
    if (layoutMode === "2x3") {
      const leftStage = editorStageRefs.current["top-left"];
      const rightStage = editorStageRefs.current["top-right"];
      if (!leftStage || !rightStage) return;

      const leftCanvas = await leftStage.toCanvas({ pixelRatio: multiplier });
      const rightCanvas = await rightStage.toCanvas({ pixelRatio: multiplier });

      const halfContentWidth = contentWidth / 2;

      // Draw left card at (marginLeft, marginTop) with half content width
      ctx.drawImage(
        leftCanvas,
        marginLeft,
        marginTop,
        halfContentWidth,
        contentHeight,
      );
      // Draw right card at (marginLeft + halfContentWidth, marginTop) with half content width
      ctx.drawImage(
        rightCanvas,
        marginLeft + halfContentWidth,
        marginTop,
        halfContentWidth,
        contentHeight,
      );
    } else if (layoutMode === "4cards" || layoutMode === "4cards-portrait") {
      const tlStage = editorStageRefs.current["top-left"];
      const trStage = editorStageRefs.current["top-right"];
      const blStage = editorStageRefs.current["bottom-left"];
      const brStage = editorStageRefs.current["bottom-right"];

      if (!tlStage || !trStage || !blStage || !brStage) return;

      const tlCanvas = await tlStage.toCanvas({ pixelRatio: multiplier });
      const trCanvas = await trStage.toCanvas({ pixelRatio: multiplier });
      const blCanvas = await blStage.toCanvas({ pixelRatio: multiplier });
      const brCanvas = await brStage.toCanvas({ pixelRatio: multiplier });

      const cardWidth = contentWidth / 2;
      const cardHeight = contentHeight / 2;

      ctx.drawImage(tlCanvas, marginLeft, marginTop, cardWidth, cardHeight);
      ctx.drawImage(
        trCanvas,
        marginLeft + cardWidth,
        marginTop,
        cardWidth,
        cardHeight,
      );
      ctx.drawImage(
        blCanvas,
        marginLeft,
        marginTop + cardHeight,
        cardWidth,
        cardHeight,
      );
      ctx.drawImage(
        brCanvas,
        marginLeft + cardWidth,
        marginTop + cardHeight,
        cardWidth,
        cardHeight,
      );
    } else {
      // Single layout
      const stage = editorRef.current;
      if (!stage) return;

      const canvas = await stage.toCanvas({ pixelRatio: multiplier });
      ctx.drawImage(canvas, marginLeft, marginTop, contentWidth, contentHeight);
    }

    // Replace the editor content with high-res canvas for printing
    printContainer.innerHTML = "";
    printContainer.appendChild(printCanvas);
  }, [layoutMode, canvasMargins]);

  // State to force editor re-render after print
  const [printVersion, setPrintVersion] = useState(0);

  // ---- Google Drive save/load (named slots) ----
  const lastLoadedSlotRef = useRef<string | null>(null);
  const handleSaveToDrive = useCallback(async (slotName: string) => {
    setDriveStatus("saving");
    try {
      // Collect all state — the full picture with images
      const stateToSave = {
        layoutMode,
        canvasMargins,
        editorStates,
        _savedAt: new Date().toISOString(),
      };
      const result = await driveWriteSlot(slotName, stateToSave);
      if (!result.ok) {
        throw new Error(result.error || "Unknown write error");
      }
      setDriveStatus("idle");
    } catch (err: any) {
      setDriveStatus("error");
      throw err;
    }
  }, [layoutMode, canvasMargins, editorStates]);

  /** List available save slots (for the Load modal). */
  const handleListDriveSlots = useCallback(async () => {
    return driveListSlots();
  }, []);

  const handleLoadFromDrive = useCallback(async (): Promise<{ saved: boolean }> => {
    setDriveStatus("loading");
    try {
      if (!lastLoadedSlotRef.current) {
        setDriveStatus("idle");
        return { saved: false };
      }
      const result = await driveReadSlot(lastLoadedSlotRef.current);
      if (!result.saved || !result.data) {
        setDriveStatus("idle");
        return { saved: false };
      }

      const data = result.data;

      // Restore layout mode and margins. A Drive file can be old or damaged, so
      // `savedPageSettings` is the same check the spec API uses: an unknown
      // layout keeps the layout on screen and a bad margin side takes its
      // default, instead of writing `undefined` into the page or `NaN` into the
      // print path.
      const settings = savedPageSettings(data, layoutMode);
      setLayoutMode(settings.layoutMode);
      if (settings.canvasMargins) setCanvasMargins(settings.canvasMargins);
      for (const warning of settings.warnings) {
        console.warn(`[imagePrinter] ${warning}`);
      }

      // Restore editor states (images included). A Drive file is never
      // validated either, so the cards go through the same check a saved
      // template gets: a missing card or a card without `texts`/`qrCodes`
      // would otherwise reach the store, and `Editor.tsx` (`texts.map`) and
      // `get()` (`stateToPageSpec`) would then throw for the rest of the
      // session. A file with no cards at all leaves the page alone, the way a
      // file with no margins does.
      if (data.editorStates !== undefined) {
        setEditorStates(statesFromSaved(data.editorStates));
      }

      setDriveStatus("idle");
      return { saved: true };
    } catch (err: any) {
      setDriveStatus("error");
      throw err;
    }
  }, [layoutMode]);

  // ---- Page spec API: set template + settings + images + text in one call ----
  // One controller per apply. A newer apply aborts the downloads the older one
  // still waits for, so a superseded call cannot hold the panel open.
  const inlineAbort = useRef<AbortController | null>(null);

  // Ticket counter: only the newest apply call may write the page.
  const applySequence = useRef(createApplySequence());

  const applyPageSpec = useCallback(
    async (input: unknown): Promise<ApplyResult> => {
      // The newer call wins, so stop the downloads the older one waits for.
      inlineAbort.current?.abort();
      const abort = new AbortController();
      inlineAbort.current = abort;

      const result = await applyToCommittedPage(
        committedPage.current!,
        applySequence.current,
        input,
        {
          // Read at call time, so a template saved in this tick can be named.
          // The render closure missed a save that had not been painted yet.
          templates: templateStore.current!.read(),
          initialEditorState,
          inlineImage: (source, warnings) =>
            inlineImageAsDataUrl(source, warnings, { signal: abort.signal }),
          encodeQr,
          idPrefix: `api-${Date.now()}`,
        },
        // The store is written first and synchronously, so the next call in
        // this tick reads the page this commit made. It merges against the page
        // on screen, which keeps an edit the user made while the images were
        // downloading — the layout as well as the cards and the margins.
        //
        // `commitPageToApp` also drops the share-link notice: it states what
        // the last apply did, so "The page was not changed" cannot stay on
        // screen over a page that just changed. A call that writes nothing
        // never reaches here, so its notice keeps its truth.
        (next) =>
          commitPageToApp(next, {
            setLayoutMode,
            setCanvasMargins,
            setEditorStates,
            setActiveEditor,
            clearNotice: () => setSpecNotice(null),
          }),
      );

      console.info("[imagePrinter] apply", result);
      return result;
    },
    [],
  );

  const currentSpec = useCallback(
    () => stateToPageSpec(committedPage.current!.read()),
    [],
  );

  const buildSpecUrl = useCallback(
    (spec: unknown) => buildSpecLink(window.location.href, spec),
    [],
  );

  // Expose the API on window so a model, a script, or a console can drive it.
  //
  // The handle is built once and every method reads the state through a ref.
  // A caller can cache it — `const p = window.imagePrinter` — and the second
  // call still sees the layout the first call set. A handle rebuilt per render
  // closed over one render's layout, so `apply({template})` then
  // `apply({images})` through the same reference mapped the pictures onto the
  // old layout.
  const readPageApiState = useCallback(
    (): PageApiState => ({
      apply: applyPageSpec,
      get: currentSpec,
      page: () => committedPage.current!.read(),
      href: () => window.location.href,
      // The templates come from the store, so a save is visible in that tick.
      ...templateApiState(templateStore.current!),
    }),
    [applyPageSpec, currentSpec],
  );
  const latestApiState = useRef(readPageApiState);
  latestApiState.current = readPageApiState;

  const apiHandle = useRef<ImagePrinterApi | null>(null);
  if (!apiHandle.current) {
    apiHandle.current = createImagePrinterApi(() => latestApiState.current());
  }

  useEffect(() => {
    // Install and uninstall live in `appWiring.ts`, so a unit test can call
    // them without mounting App.
    return installImagePrinter(
      window as unknown as Record<string, unknown>,
      () => apiHandle.current,
    );
  }, []);

  // Load a page spec from the URL once, so a shared link opens ready to print.
  // The decision (nothing / inline / remote / broken) comes from
  // `specSourceFor`, which is unit-tested; the remote load and its deadline come
  // from `loadRemoteSpec`. This effect only acts on the answer, and every
  // failure it can see goes to `specNotice`, so the panel can show it.
  //
  // Nothing here may reject. A spec that applies badly comes back as a notice,
  // and a spec that throws is turned into a notice by `applyBootstrappedSpec`;
  // the final `catch` covers the load itself, so a broken link is always visible.
  const urlSpecLoaded = useRef(false);
  useEffect(() => {
    if (urlSpecLoaded.current) return;
    urlSpecLoaded.current = true;
    // The whole step is `bootstrapFromSearch`, which never rejects and reports
    // every failure through `setSpecNotice`.
    void bootstrapFromSearch(window.location.search, applyPageSpec, setSpecNotice);
  }, [applyPageSpec]);
  /** Save an unlocked key, restore its Drive file ID, then open its slot. */
  const applyKeyLink = useCallback(
    (keyJson: string, payload: KeyLinkPayload) => {
      const saved = setServiceAccount(keyJson);
      // The fragment is the only copy of the link: clear it on success only.
      const outcome = keyLinkAfterUnlock(keyLinkSessionForLink(payload), saved.ok);
      setKeyLinkSession(outcome.session);
      if (outcome.clearHash) clearKeyLinkHash();
      if (!saved.ok) {
        setKeyLinkError(saved.error || "Could not save the key. The link is still in the address bar.");
        return;
      }
      if (payload.fileId) setDriveFileId(payload.fileId);
      if (payload.slot) lastLoadedSlotRef.current = payload.slot;
      setDriveConfigVersion((v) => v + 1);
      setKeyLinkError("");
      if (payload.slot) {
        void handleLoadFromDrive()
          .then((result) => {
            if (!result.saved) {
              setKeyLinkError(`Drive slot "${payload.slot}" did not load. Check the key and the file ID.`);
            }
          })
          .catch((e) => {
            const message = e instanceof Error && e.message ? e.message : "Unknown error.";
            setKeyLinkError(`Drive slot "${payload.slot}" did not load: ${message}`);
          });
      }
    },
    [clearKeyLinkHash, handleLoadFromDrive]
  );

  /** "Not now" keeps the link: the payload and the address bar stay, so the prompt can reopen. */
  const dismissKeyLinkPrompt = useCallback(() => {
    setKeyLinkSession((current) => dismissKeyLink(current));
  }, []);

  const reopenKeyLinkPrompt = useCallback(() => {
    setKeyLinkSession((current) => reopenKeyLink(current));
  }, []);

  const handlePrint = useReactToPrint({
    contentRef: printContentRef,
    onBeforePrint: preparePrintContent,
    onAfterPrint: () => {
      // Force React to re-render the editor by updating state
      setPrintVersion((v) => v + 1);
    },
    documentTitle: "Image Print",
    pageStyle: `
      @page { 
        size: ${layoutMode === "4cards-portrait" ? `${PRINT_PORTRAIT_WIDTH}px ${PRINT_PORTRAIT_HEIGHT}px` : `${PRINT_ASPECT_RATIO_WIDTH}px ${PRINT_ASPECT_RATIO_HEIGHT}px`}; 
        margin: 0; 
      } 
      @media print { 
        body { 
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }
        
        /* White background */
        body, html, #root, .app-container, .editor-panel, div {
          background: white !important;
          background-color: white !important;
        }
        
        /* Remove all borders and padding from editor wrappers */
        .editor-wrapper,
        .active-editor-wrapper {
          border: none !important;
          outline: none !important;
          box-shadow: none !important;
          padding: 0 !important;
          margin: 0 !important;
        }
        
        /* Hide upload icon overlay */
        .upload-icon-overlay {
          display: none !important;
          visibility: hidden !important;
        }
        
        /* Hide remove buttons */
        .element-remove-btn {
          display: none !important;
          visibility: hidden !important;
        }
        
        /* Remove gaps between cards */
        div[style*="display: flex"] {
          gap: 0 !important;
        }
        
        div[style*="display: grid"] {
          gap: 0 !important;
        }
      }
    `,
  });

  const editorPanelContent = useMemo(() => {
    if (layoutMode === "2x3") {
      return (
        <div style={{ display: "flex", gap: "10px" }}>
          <div
            onPointerDown={() => setActiveEditor("top-left")}
            className={
              activeEditor === "top-left"
                ? "active-editor-wrapper"
                : "editor-wrapper"
            }
          >
            <Editor
              {...editorStates["top-left"]}
              onTextDragEnd={handleTextDragEnd}
              onQrCodeDragEnd={onQrCodeDragEnd}
              onUploadClick={triggerFileInput}
              canvasWidth={PRINT_ASPECT_RATIO_WIDTH / 2}
              canvasHeight={PRINT_ASPECT_RATIO_HEIGHT}
              onStageReady={(stage) => {
                editorStageRefs.current["top-left"] = stage;
              }}
              marginTop={canvasMargins.top}
              marginBottom={canvasMargins.bottom}
              marginLeft={canvasMargins.left}
              marginRight={canvasMargins.right}
            />
          </div>
          <div
            onPointerDown={() => setActiveEditor("top-right")}
            className={
              activeEditor === "top-right"
                ? "active-editor-wrapper"
                : "editor-wrapper"
            }
          >
            <Editor
              {...editorStates["top-right"]}
              onTextDragEnd={handleTextDragEnd}
              onQrCodeDragEnd={onQrCodeDragEnd}
              onUploadClick={triggerFileInput}
              canvasWidth={PRINT_ASPECT_RATIO_WIDTH / 2}
              canvasHeight={PRINT_ASPECT_RATIO_HEIGHT}
              onStageReady={(stage) => {
                editorStageRefs.current["top-right"] = stage;
              }}
              marginTop={canvasMargins.top}
              marginBottom={canvasMargins.bottom}
              marginLeft={canvasMargins.left}
              marginRight={canvasMargins.right}
            />
          </div>
        </div>
      );
    } else if (layoutMode === "4cards") {
      const cardWidth = PRINT_ASPECT_RATIO_WIDTH / 2;
      const cardHeight = PRINT_ASPECT_RATIO_HEIGHT / 2;
      return (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(2, ${cardWidth}px)`,
            gridTemplateRows: `repeat(2, ${cardHeight}px)`,
            gap: "5px",
          }}
        >
          <div
            onPointerDown={() => setActiveEditor("top-left")}
            className={
              activeEditor === "top-left"
                ? "active-editor-wrapper"
                : "editor-wrapper"
            }
          >
            <Editor
              {...editorStates["top-left"]}
              onTextDragEnd={handleTextDragEnd}
              onQrCodeDragEnd={onQrCodeDragEnd}
              onUploadClick={triggerFileInput}
              canvasWidth={cardWidth}
              canvasHeight={cardHeight}
              onStageReady={(stage) => {
                editorStageRefs.current["top-left"] = stage;
              }}
              marginTop={canvasMargins.top}
              marginBottom={0}
              marginLeft={canvasMargins.left}
              marginRight={0}
            />
          </div>
          <div
            onPointerDown={() => setActiveEditor("top-right")}
            className={
              activeEditor === "top-right"
                ? "active-editor-wrapper"
                : "editor-wrapper"
            }
          >
            <Editor
              {...editorStates["top-right"]}
              onTextDragEnd={handleTextDragEnd}
              onQrCodeDragEnd={onQrCodeDragEnd}
              onUploadClick={triggerFileInput}
              canvasWidth={cardWidth}
              canvasHeight={cardHeight}
              onStageReady={(stage) => {
                editorStageRefs.current["top-right"] = stage;
              }}
              marginTop={canvasMargins.top}
              marginBottom={0}
              marginLeft={0}
              marginRight={canvasMargins.right}
            />
          </div>
          <div
            onPointerDown={() => setActiveEditor("bottom-left")}
            className={
              activeEditor === "bottom-left"
                ? "active-editor-wrapper"
                : "editor-wrapper"
            }
          >
            <Editor
              {...editorStates["bottom-left"]}
              onTextDragEnd={handleTextDragEnd}
              onQrCodeDragEnd={onQrCodeDragEnd}
              onUploadClick={triggerFileInput}
              canvasWidth={cardWidth}
              canvasHeight={cardHeight}
              onStageReady={(stage) => {
                editorStageRefs.current["bottom-left"] = stage;
              }}
              marginTop={0}
              marginBottom={canvasMargins.bottom}
              marginLeft={canvasMargins.left}
              marginRight={0}
            />
          </div>
          <div
            onPointerDown={() => setActiveEditor("bottom-right")}
            className={
              activeEditor === "bottom-right"
                ? "active-editor-wrapper"
                : "editor-wrapper"
            }
          >
            <Editor
              {...editorStates["bottom-right"]}
              onTextDragEnd={handleTextDragEnd}
              onQrCodeDragEnd={onQrCodeDragEnd}
              onUploadClick={triggerFileInput}
              canvasWidth={cardWidth}
              canvasHeight={cardHeight}
              onStageReady={(stage) => {
                editorStageRefs.current["bottom-right"] = stage;
              }}
              marginTop={0}
              marginBottom={canvasMargins.bottom}
              marginLeft={0}
              marginRight={canvasMargins.right}
            />
          </div>
        </div>
      );
    } else if (layoutMode === "4cards-portrait") {
      const cardWidth = PRINT_PORTRAIT_WIDTH / 2;
      const cardHeight = PRINT_PORTRAIT_HEIGHT / 2;
      return (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(2, ${cardWidth}px)`,
            gridTemplateRows: `repeat(2, ${cardHeight}px)`,
            gap: "5px",
          }}
        >
          <div
            onPointerDown={() => setActiveEditor("top-left")}
            className={
              activeEditor === "top-left"
                ? "active-editor-wrapper"
                : "editor-wrapper"
            }
          >
            <Editor
              {...editorStates["top-left"]}
              onTextDragEnd={handleTextDragEnd}
              onQrCodeDragEnd={onQrCodeDragEnd}
              onUploadClick={triggerFileInput}
              canvasWidth={cardWidth}
              canvasHeight={cardHeight}
              onStageReady={(stage) => {
                editorStageRefs.current["top-left"] = stage;
              }}
              marginTop={canvasMargins.top}
              marginBottom={0}
              marginLeft={canvasMargins.left}
              marginRight={0}
            />
          </div>
          <div
            onPointerDown={() => setActiveEditor("top-right")}
            className={
              activeEditor === "top-right"
                ? "active-editor-wrapper"
                : "editor-wrapper"
            }
          >
            <Editor
              {...editorStates["top-right"]}
              onTextDragEnd={handleTextDragEnd}
              onQrCodeDragEnd={onQrCodeDragEnd}
              onUploadClick={triggerFileInput}
              canvasWidth={cardWidth}
              canvasHeight={cardHeight}
              onStageReady={(stage) => {
                editorStageRefs.current["top-right"] = stage;
              }}
              marginTop={canvasMargins.top}
              marginBottom={0}
              marginLeft={0}
              marginRight={canvasMargins.right}
            />
          </div>
          <div
            onPointerDown={() => setActiveEditor("bottom-left")}
            className={
              activeEditor === "bottom-left"
                ? "active-editor-wrapper"
                : "editor-wrapper"
            }
          >
            <Editor
              {...editorStates["bottom-left"]}
              onTextDragEnd={handleTextDragEnd}
              onQrCodeDragEnd={onQrCodeDragEnd}
              onUploadClick={triggerFileInput}
              canvasWidth={cardWidth}
              canvasHeight={cardHeight}
              onStageReady={(stage) => {
                editorStageRefs.current["bottom-left"] = stage;
              }}
              marginTop={0}
              marginBottom={canvasMargins.bottom}
              marginLeft={canvasMargins.left}
              marginRight={0}
            />
          </div>
          <div
            onPointerDown={() => setActiveEditor("bottom-right")}
            className={
              activeEditor === "bottom-right"
                ? "active-editor-wrapper"
                : "editor-wrapper"
            }
          >
            <Editor
              {...editorStates["bottom-right"]}
              onTextDragEnd={handleTextDragEnd}
              onQrCodeDragEnd={onQrCodeDragEnd}
              onUploadClick={triggerFileInput}
              canvasWidth={cardWidth}
              canvasHeight={cardHeight}
              onStageReady={(stage) => {
                editorStageRefs.current["bottom-right"] = stage;
              }}
              marginTop={0}
              marginBottom={canvasMargins.bottom}
              marginLeft={0}
              marginRight={canvasMargins.right}
            />
          </div>
        </div>
      );
    }
    // 'current' layout
    return (
      <Editor
        {...editorStates["top-left"]} // 'top-left' is the default for single layout
        onTextDragEnd={handleTextDragEnd}
        onQrCodeDragEnd={onQrCodeDragEnd}
        onUploadClick={triggerFileInput}
        canvasWidth={PRINT_ASPECT_RATIO_WIDTH}
        canvasHeight={PRINT_ASPECT_RATIO_HEIGHT}
        onStageReady={(stage) => {
          editorRef.current = stage;
        }} // Set editorRef to the Stage
        marginTop={canvasMargins.top}
        marginBottom={canvasMargins.bottom}
        marginLeft={canvasMargins.left}
        marginRight={canvasMargins.right}
      />
    );
  }, [
    layoutMode,
    editorStates,
    activeEditor,
    handleTextDragEnd,
    onQrCodeDragEnd,
    triggerFileInput,
    printVersion,
    canvasMargins,
  ]);

  return (
    <div className="app-container">
      <div className="controls-panel">
        <Controls
          onImageUpload={handleImageUpload}
          onBorderColorChange={handleBorderColorChange}
          onBorderThicknessTopChange={handleBorderThicknessTopChange}
          onBorderThicknessBottomChange={handleBorderThicknessBottomChange}
          onBorderThicknessLeftChange={handleBorderThicknessLeftChange}
          onBorderThicknessRightChange={handleBorderThicknessRightChange}
          onBorderThicknessAllChange={handleBorderThicknessAllChange}
          onCornerRadiusChange={handleCornerRadiusChange}
          onScaleChange={handleScaleChange}
          onRotationChange={handleRotationChange}
          onContrastChange={handleContrastChange}
          onBrightnessChange={handleBrightnessChange}
          // QR Code Handlers
          onAddQrCode={handleAddQrCode}
          onRemoveQrCode={handleRemoveQrCode}
          // Pass default text handlers
          onDefaultTextContentChange={handleDefaultTextContentChange}
          onDefaultTextFontSizeChange={handleDefaultTextFontSizeChange}
          onDefaultTextColorChange={handleDefaultTextColorChange}
          onAddText={handleAddText}
          onRemoveText={handleRemoveText}
          onEditText={handleEditText}
          onToggleTextBold={handleToggleTextBold}
          onPrint={handlePrint}
          layoutMode={layoutMode}
          onLayoutChange={setLayoutMode}
          activeState={activeState}
          templates={templates}
          saveTemplate={saveTemplate}
          loadTemplate={loadTemplate}
          deleteTemplate={deleteTemplate}
          fileInputRef={fileInputRef} // Pass fileInputRef to Controls
          onRemoveImage={handleRemoveImage}
          // Canvas margin state and handlers
          canvasMargins={canvasMargins}
          onCanvasMarginTopChange={handleCanvasMarginTopChange}
          onCanvasMarginBottomChange={handleCanvasMarginBottomChange}
          onCanvasMarginLeftChange={handleCanvasMarginLeftChange}
          onCanvasMarginRightChange={handleCanvasMarginRightChange}
          // Comprehensive template handlers
          comprehensiveTemplates={comprehensiveTemplates}
          saveComprehensiveTemplate={saveComprehensiveTemplate}
          loadComprehensiveTemplate={loadComprehensiveTemplate}
          deleteComprehensiveTemplate={deleteComprehensiveTemplate}
          // Drive handlers
          onSaveToDrive={handleSaveToDrive}
          onLoadFromDrive={handleLoadFromDrive}
          onListDriveSlots={handleListDriveSlots}
          onSetLoadSlot={(name: string) => { lastLoadedSlotRef.current = name; }}
          driveStatus={driveStatus}
          driveConfigVersion={driveConfigVersion}
        />
        <SpecPanel
          onApply={applyPageSpec}
          getCurrentSpec={currentSpec}
          buildUrl={buildSpecUrl}
          helpText={API_HELP}
          notice={specNotice}
          onDismissNotice={() => setSpecNotice(null)}
        />
      </div>
      <div className="editor-panel" ref={editorPanelRef}>
        <button
          className="fullscreen-button"
          onClick={toggleFullscreen}
          title={isFullscreen ? "Exit full screen" : "Enter full screen"}
          aria-label={isFullscreen ? "Exit full screen" : "Enter full screen"}
        >
          {isFullscreen ? (
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 3v3a2 2 0 0 1-2 2H3" />
              <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
              <path d="M3 16h3a2 2 0 0 1 2 2v3" />
              <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 3H5a2 2 0 0 0-2 2v3" />
              <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
              <path d="M3 16v3a2 2 0 0 0 2 2h3" />
              <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
            </svg>
          )}
        </button>
        <div
          style={{
            transform: `scale(${fitScale})`,
            transformOrigin: "center center",
            transition: "transform 0.15s ease",
          }}
        >
          <div ref={printContentRef} style={{ width: "max-content" }}>
            <div ref={editorContentRef}>{editorPanelContent}</div>
          </div>
        </div>
      </div>
      {keyLinkSession.payload && keyLinkPromptVisible(keyLinkSession) && (
        <KeyLinkUnlock
          payload={keyLinkSession.payload}
          onUnlocked={applyKeyLink}
          onDismiss={dismissKeyLinkPrompt}
        />
      )}
      {keyLinkReopenVisible(keyLinkSession) && (
        <button
          data-testid="key-link-reopen"
          onClick={reopenKeyLinkPrompt}
          style={{
            position: "fixed",
            left: "16px",
            bottom: "24px",
            background: "#1f6feb",
            color: "#fff",
            border: "none",
            borderRadius: "6px",
            padding: "10px 14px",
            fontSize: "0.9em",
            cursor: "pointer",
            zIndex: 2001,
          }}
        >
          Unlock key link
        </button>
      )}
      {keyLinkError && (
        <div
          role="alert"
          style={{
            position: "fixed",
            left: "50%",
            bottom: "24px",
            transform: "translateX(-50%)",
            background: "#7f1d1d",
            color: "#fff",
            padding: "10px 14px",
            borderRadius: "6px",
            fontSize: "0.9em",
            zIndex: 2001,
            display: "flex",
            gap: "10px",
            alignItems: "center",
          }}
        >
          <span>{keyLinkError}</span>
          <button onClick={() => setKeyLinkError("")}>Dismiss</button>
        </div>
      )}
    </div>
  );
}

export default App;
