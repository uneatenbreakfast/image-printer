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
import { driveReadSlot, driveWriteSlot, driveListSlots } from "./drive";
import type {
  CanvasMargins,
  ComprehensiveTemplate,
  EditorState,
  EditorStates,
  LayoutMode,
  QrCodeElement,
  Slot,
  Template,
  TextElement,
} from "./types";
import { ALL_SLOTS } from "./types";
import { DEFAULT_MARGINS, LAYOUT_SLOTS } from "./pageSpec";
import {
  API_HELP,
  decodeSpecParam,
  encodeSpecParam,
  extractSpecSource,
  mergeEditorState,
  normalizePageSpec,
  stateToPageSpec,
  type ApplyResult,
  type NormalizedEditor,
} from "./pageSpec";
import SpecPanel from "./components/SpecPanel";

const PRINT_ASPECT_RATIO_WIDTH = 600;
const PRINT_ASPECT_RATIO_HEIGHT = 400;
const PRINT_PORTRAIT_WIDTH = 400;
const PRINT_PORTRAIT_HEIGHT = 600;

const initialEditorState: EditorState = {
  imageDataUrl: null,
  borderColor: "#000000",
  borderThicknessTop: 0,
  borderThicknessBottom: 0,
  borderThicknessLeft: 0,
  borderThicknessRight: 0,
  cornerRadius: 0,
  texts: [],
  qrCodes: [], // Initialize qrCodes
  scale: 1,
  rotation: 0,
  contrast: 0,
  brightness: 0,
  defaultTextContent: "New Text",
  defaultTextFontSize: 20,
  defaultTextColor: "#FF0000",
};

const defaultTemplates: Template[] = (JSON.parse(imagePrinterTemplatesDefault) as Template[]).map((t) => ({ ...t, isDefault: true }));
const defaultComprehensiveTemplates: ComprehensiveTemplate[] = (JSON.parse(imagePrinterComprehensiveTemplatesDefaults) as ComprehensiveTemplate[]).map((t) => ({ ...t, isDefault: true }));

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

  // Comprehensive templates state with localStorage persistence
  const [userComprehensiveTemplates, setUserComprehensiveTemplates] = useState<ComprehensiveTemplate[]>(() => {
    try {
      const saved = localStorage.getItem("imagePrinterComprehensiveTemplates");
      return saved ? JSON.parse(saved) : [];
    } catch (error) {
      console.error("Failed to parse comprehensive templates:", error);
      return [];
    }
  });

  const comprehensiveTemplates = useMemo(() => {
    return [...userComprehensiveTemplates, ...defaultComprehensiveTemplates];
  }, [userComprehensiveTemplates]);

  // Save comprehensive templates to localStorage
  React.useEffect(() => {
    try {
      localStorage.setItem("imagePrinterComprehensiveTemplates", JSON.stringify(userComprehensiveTemplates));
    } catch (error) {
      console.error("Failed to save comprehensive templates:", error);
    }
  }, [userComprehensiveTemplates]);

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
        const qrDataUrl = await QRCode.toDataURL(url, {
          errorCorrectionLevel: "H",
          width: 100,
        });
        setActiveState((prev) => {
          const newQrCode: QrCodeElement = {
            id: `qrcode-${prev.qrCodes.length}-${Date.now()}`,
            x: 100, // Default position
            y: 100, // Default position
            dataUrl: qrDataUrl,
            size: 100, // Default size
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
  const saveComprehensiveTemplate = useCallback(async (name: string) => {
    if (!name) {
      alert("Template name cannot be empty.");
      return;
    }
    
    // Generate thumbnail from top-left editor or current active editor
    const thumbnailDataUrl = await generateThumbnail(editorStates["top-left"]);
    
    // Strip out imageDataUrl to reduce size (images must be re-uploaded when loading)
    const editorStatesWithoutImages: Record<string, EditorState> = {};
    (Object.keys(editorStates) as Array<keyof typeof editorStates>).forEach((key) => {
      const { imageDataUrl, ...rest } = editorStates[key];
      editorStatesWithoutImages[key] = rest as EditorState;
    });
    
    const newTemplate: ComprehensiveTemplate = {
      name,
      layoutMode,
      canvasMargins,
      editorStates: editorStatesWithoutImages as Record<"top-left" | "top-right" | "bottom-left" | "bottom-right", EditorState>,
      thumbnailDataUrl,
      createdAt: new Date().toISOString(),
    };
    
    setUserComprehensiveTemplates((prev) => {
      const existingIndex = prev.findIndex((t) => t.name === name);
      if (existingIndex > -1) {
        const updated = [...prev];
        updated[existingIndex] = newTemplate;
        return updated;
      }
      return [newTemplate, ...prev];
    });
  }, [layoutMode, canvasMargins, editorStates, setUserComprehensiveTemplates, generateThumbnail]);

  const loadComprehensiveTemplate = useCallback((template: ComprehensiveTemplate) => {
    setLayoutMode(template.layoutMode);
    setCanvasMargins(template.canvasMargins);
    
    // Ensure imageDataUrl is null for all editor states (images not saved in templates)
    const restoredEditorStates: Record<string, EditorState> = {};
    (Object.keys(template.editorStates) as Array<keyof typeof template.editorStates>).forEach((key) => {
      restoredEditorStates[key] = {
        ...template.editorStates[key],
        imageDataUrl: null, // Images must be re-uploaded
      };
    });
    
    setEditorStates(restoredEditorStates as Record<"top-left" | "top-right" | "bottom-left" | "bottom-right", EditorState>);
    
    // Also update active editor if needed based on layout
    if (template.layoutMode !== "current") {
      setActiveEditor("top-left");
    }
    
    // Notify user that images need to be re-uploaded
    alert(`Template "${template.name}" loaded. Please re-upload images as they are not saved in templates.`);
  }, [setLayoutMode, setCanvasMargins, setEditorStates, setActiveEditor]);

  const deleteComprehensiveTemplate = useCallback((name: string) => {
    const isDefault = defaultComprehensiveTemplates.some((t) => t.name === name);
    if (isDefault) {
      alert("Cannot delete default templates.");
      return;
    }

    if (window.confirm(`Delete comprehensive template "${name}"?`)) {
      setUserComprehensiveTemplates((prev) => prev.filter((t) => t.name !== name));
    }
  }, [setUserComprehensiveTemplates]);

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

      // Restore layout mode and margins
      if (data.layoutMode) setLayoutMode(data.layoutMode);
      if (data.canvasMargins) setCanvasMargins(data.canvasMargins);

      // Restore editor states (images included)
      if (data.editorStates) {
        setEditorStates(data.editorStates);
      }

      setDriveStatus("idle");
      return { saved: true };
    } catch (err: any) {
      setDriveStatus("error");
      throw err;
    }
  }, []);

  // ---- Page spec API: set template + settings + images + text in one call ----
  const inlineImage = useCallback(
    async (source: string, warnings: string[]): Promise<string> => {
      if (!/^https?:/i.test(source)) return source;
      try {
        const response = await fetch(source, { mode: "cors" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (!blob.type.startsWith("image/")) {
          throw new Error(`server sent ${blob.type || "an unknown type"}`);
        }
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error ?? new Error("read failed"));
          reader.readAsDataURL(blob);
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        warnings.push(
          `image ${source}: could not inline (${reason}) — used as-is, so printing may fail`,
        );
        return source;
      }
    },
    [],
  );

  const applyPageSpec = useCallback(
    async (input: unknown): Promise<ApplyResult> => {
      const emptyApplied = {
        layoutMode: layoutMode,
        cards: [] as Slot[],
        template: null,
        images: 0,
        texts: 0,
        qrCodes: 0,
      };
      let raw: unknown = input;
      if (typeof raw === "string") {
        try {
          raw = JSON.parse(raw);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          return {
            ok: false,
            errors: [`spec: not valid JSON (${reason})`],
            warnings: [],
            applied: emptyApplied,
          };
        }
      }

      const { page, errors, warnings } = normalizePageSpec(raw, {
        idPrefix: `api-${Date.now()}`,
      });

      let baseLayout: LayoutMode = layoutMode;
      let baseMargins: CanvasMargins = { ...canvasMargins };
      let baseStates: EditorStates = editorStates;
      let usedTemplate: string | null = null;

      if (page.reset) {
        baseStates = {
          "top-left": initialEditorState,
          "top-right": initialEditorState,
          "bottom-left": initialEditorState,
          "bottom-right": initialEditorState,
        };
        baseMargins = { ...DEFAULT_MARGINS };
      }

      if (page.template) {
        const template = comprehensiveTemplates.find(
          (candidate) => candidate.name.toLowerCase() === page.template!.toLowerCase(),
        );
        if (!template) {
          errors.push(
            `template "${page.template}": not found. Known templates: ${comprehensiveTemplates
              .map((candidate) => candidate.name)
              .join(", ")}`,
          );
        } else {
          usedTemplate = template.name;
          baseLayout = template.layoutMode;
          baseMargins = { ...template.canvasMargins };
          // Comprehensive templates never store images; they must come from the spec.
          baseStates = {
            "top-left": { ...template.editorStates["top-left"], imageDataUrl: null },
            "top-right": { ...template.editorStates["top-right"], imageDataUrl: null },
            "bottom-left": { ...template.editorStates["bottom-left"], imageDataUrl: null },
            "bottom-right": { ...template.editorStates["bottom-right"], imageDataUrl: null },
          };
        }
      }

      const layout = page.layoutMode ?? baseLayout;
      const visibleSlots = LAYOUT_SLOTS[layout];
      for (const slot of Object.keys(page.editors) as Slot[]) {
        if (!visibleSlots.includes(slot)) {
          warnings.push(
            `card "${slot}": layout "${layout}" does not show it, so it stays hidden`,
          );
        }
      }

      const resolvedEditors: Partial<Record<Slot, NormalizedEditor>> = {};
      const qrDataUrlsBySlot: Partial<Record<Slot, Record<string, string>>> = {};

      for (const slot of Object.keys(page.editors) as Slot[]) {
        const patch: NormalizedEditor = { ...page.editors[slot]! };
        if (typeof patch.image === "string") {
          patch.image = await inlineImage(patch.image, warnings);
        }
        const qrMap: Record<string, string> = {};
        if (patch.qrCodes) {
          for (const qr of patch.qrCodes) {
            if (qr.dataUrl) {
              qrMap[qr.id] = qr.dataUrl;
              continue;
            }
            if (!qr.content) continue;
            try {
              qrMap[qr.id] = await QRCode.toDataURL(qr.content, {
                errorCorrectionLevel: "H",
                width: 100,
              });
            } catch {
              errors.push(`qr "${qr.content}": could not be encoded`);
            }
          }
        }
        resolvedEditors[slot] = patch;
        qrDataUrlsBySlot[slot] = qrMap;
      }

      const nextStates: EditorStates = { ...baseStates };
      for (const slot of ALL_SLOTS) {
        const patch = resolvedEditors[slot];
        if (!patch) continue;
        nextStates[slot] = mergeEditorState(
          baseStates[slot],
          patch,
          qrDataUrlsBySlot[slot] ?? {},
        );
      }

      const nextMargins: CanvasMargins = {
        ...baseMargins,
        ...(page.canvasMargins ?? {}),
      };

      setLayoutMode(layout);
      setCanvasMargins(nextMargins);
      setEditorStates(nextStates);
      if (layout !== "current") setActiveEditor("top-left");

      const cards = Object.keys(page.editors) as Slot[];
      const images = cards.filter(
        (slot) => typeof resolvedEditors[slot]?.image === "string",
      ).length;
      const texts = cards.reduce(
        (total, slot) => total + (resolvedEditors[slot]?.texts?.length ?? 0),
        0,
      );
      const qrCodes = cards.reduce(
        (total, slot) => total + (resolvedEditors[slot]?.qrCodes?.length ?? 0),
        0,
      );

      const result: ApplyResult = {
        ok: errors.length === 0,
        errors,
        warnings,
        applied: {
          layoutMode: layout,
          cards,
          template: usedTemplate,
          images,
          texts,
          qrCodes,
        },
      };
      console.info("[imagePrinter] apply", result);
      return result;
    },
    [canvasMargins, comprehensiveTemplates, editorStates, inlineImage, layoutMode],
  );

  const currentSpec = useCallback(() => {
    return stateToPageSpec({ layoutMode, canvasMargins, editorStates });
  }, [canvasMargins, editorStates, layoutMode]);

  const buildSpecUrl = useCallback((spec: unknown) => {
    const base = window.location.href.split("?")[0].split("#")[0];
    return `${base}?page=${encodeSpecParam(spec)}`;
  }, []);

  // Expose the API on window so a model, a script, or a console can drive it.
  useEffect(() => {
    const api = {
      version: 1,
      apply: (spec: unknown) => applyPageSpec(spec),
      set: (spec: unknown) => applyPageSpec(spec),
      get: () => currentSpec(),
      toUrl: (spec?: unknown) => buildSpecUrl(spec ?? currentSpec()),
      specFromUrl: (url?: string) => {
        const target = url ? new URL(url, window.location.href) : window.location;
        const source = extractSpecSource(target.search);
        if (!source) return { spec: undefined, error: "no ?page= or ?specUrl= in that URL" };
        if (source.type === "remote") {
          return { spec: undefined, error: `remote spec: fetch ${source.url} and apply the JSON` };
        }
        const decoded = decodeSpecParam(source.raw);
        return decoded.error ? { spec: undefined, error: decoded.error } : { spec: decoded.value };
      },
      listTemplates: () => ({
        comprehensive: comprehensiveTemplates.map((template) => template.name),
        saved: templates.map((template) => template.name),
      }),
      reset: () => applyPageSpec({ reset: true }),
      help: () => {
        console.info(API_HELP);
        return API_HELP;
      },
    };
    (window as unknown as Record<string, unknown>).imagePrinter = api;
    return () => {
      const holder = window as unknown as Record<string, unknown>;
      if (holder.imagePrinter === api) delete holder.imagePrinter;
    };
  }, [applyPageSpec, buildSpecUrl, comprehensiveTemplates, currentSpec, templates]);

  // Load a page spec from the URL once, so a shared link opens ready to print.
  const urlSpecLoaded = useRef(false);
  useEffect(() => {
    if (urlSpecLoaded.current) return;
    urlSpecLoaded.current = true;
    const source = extractSpecSource(window.location.search);
    if (!source) return;
    if (source.type === "inline") {
      const decoded = decodeSpecParam(source.raw);
      if (decoded.error) {
        console.error(`[imagePrinter] ${decoded.error}`);
        return;
      }
      void applyPageSpec(decoded.value);
      return;
    }
    void fetch(source.url)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json() as Promise<unknown>;
      })
      .then((spec) => applyPageSpec(spec))
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        console.error(`[imagePrinter] specUrl ${source.url}: ${reason}`);
      });
  }, [applyPageSpec]);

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
        />
        <SpecPanel
          onApply={applyPageSpec}
          getCurrentSpec={currentSpec}
          buildUrl={buildSpecUrl}
          helpText={API_HELP}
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
    </div>
  );
}

export default App;
