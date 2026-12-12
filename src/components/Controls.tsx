import React, { useState, useRef, useEffect } from 'react';
import type { ChangeEvent } from 'react';
import { SketchPicker } from 'react-color';
import {
  getServiceAccount,
  setServiceAccount,
  clearServiceAccount,
  getDriveFileId,
  setDriveFileId,
} from '../drive';
import type {
  ComprehensiveTemplate,
  EditorState,
  Template,
} from '../types';
import { LIMITS } from '../types';
import KeyLinkCreator from './KeyLinkCreator';

interface ControlsProps {
  onImageUpload: (imageDataUrl: string) => void;
  onBorderColorChange: (color: string) => void;
  onBorderThicknessTopChange: (thickness: number) => void;
  onBorderThicknessBottomChange: (thickness: number) => void;
  onBorderThicknessLeftChange: (thickness: number) => void;
  onBorderThicknessRightChange: (thickness: number) => void;
  onCornerRadiusChange: (radius: number) => void;
  onScaleChange: (scale: number) => void;
  onRotationChange: (rotation: number) => void;
  onContrastChange: (contrast: number) => void;
  onBrightnessChange: (brightness: number) => void;
  // QR Code handlers
  onAddQrCode: (url: string) => Promise<void>;
  onRemoveQrCode: (id: string) => void;
  // Default text property handlers
  onDefaultTextContentChange: (content: string) => void;
  onDefaultTextFontSizeChange: (size: number) => void;
  onDefaultTextColorChange: (color: string) => void;
  onAddText: (content: string) => void;
  onRemoveText: (id: string) => void;
  onEditText: (id: string, newContent: string) => void;
  onToggleTextBold: (id: string) => void;
  onPrint: () => void;
  layoutMode: 'current' | '2x3' | '4cards' | '4cards-portrait';
  onLayoutChange: (mode: 'current' | '2x3' | '4cards' | '4cards-portrait') => void;
  activeState: EditorState;
  templates: Template[];
  saveTemplate: (name: string) => void;
  loadTemplate: (template: Template) => void;
  deleteTemplate: (name: string) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onRemoveImage: () => void;
  // Canvas margin state and handlers
  canvasMargins: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
  onCanvasMarginTopChange: (margin: number) => void;
  onCanvasMarginBottomChange: (margin: number) => void;
  onCanvasMarginLeftChange: (margin: number) => void;
  onCanvasMarginRightChange: (margin: number) => void;
  onBorderThicknessAllChange: (thickness: number) => void;
  // Comprehensive template handlers
  comprehensiveTemplates: ComprehensiveTemplate[];
  saveComprehensiveTemplate: (name: string) => void;
  loadComprehensiveTemplate: (template: ComprehensiveTemplate) => void;
  deleteComprehensiveTemplate: (name: string) => void;
  // Drive handlers
  onSaveToDrive: (slotName: string) => Promise<void>;
  onLoadFromDrive: () => Promise<{ saved: boolean }>;
  onListDriveSlots?: () => Promise<{ ok: boolean; slots: { name: string; savedAt?: string }[]; error?: string }>;
  onSetLoadSlot?: (name: string) => void;
  driveStatus: "idle" | "saving" | "loading" | "error";
  /** Changes when a key link writes the stored Drive settings. */
  driveConfigVersion: number;
}

const Controls: React.FC<ControlsProps> = ({
  onImageUpload,
  onBorderColorChange,
  onBorderThicknessTopChange,
  onBorderThicknessBottomChange,
  onBorderThicknessLeftChange,
  onBorderThicknessRightChange,
  onCornerRadiusChange,
  onScaleChange,
  onRotationChange,
  onContrastChange,
  onBrightnessChange,
  onAddQrCode,
  onRemoveQrCode,
  onDefaultTextContentChange,
  onDefaultTextFontSizeChange,
  onDefaultTextColorChange,
  onAddText,
  onRemoveText,
  onEditText,
  onToggleTextBold,
  onPrint,
  layoutMode,
  onLayoutChange,
  activeState,
  templates,
  saveTemplate,
  loadTemplate,
  deleteTemplate,
  fileInputRef,
  onRemoveImage,
  canvasMargins,
  onCanvasMarginTopChange,
  onCanvasMarginBottomChange,
  onCanvasMarginLeftChange,
  onCanvasMarginRightChange,
  onBorderThicknessAllChange,
  // Comprehensive template handlers
  comprehensiveTemplates,
  saveComprehensiveTemplate,
  loadComprehensiveTemplate,
  deleteComprehensiveTemplate,
  // Drive handlers
  onSaveToDrive,
  onLoadFromDrive,
  onListDriveSlots,
  onSetLoadSlot,
  driveStatus,
  driveConfigVersion,
}) => {
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    layout: true,
    imageUpload: true,
    imageControls: false,
    qrCode: false,
    border: false,
    margins: false,
    text: true,
    print: true,
    templates: false,
    comprehensive: false,
    drive: true,
  });

  const toggleSection = (section: string) => {
    setExpandedSections(prev => ({ ...prev, [section]: !prev[section] }));
  };

  const renderHeader = (title: string, sectionKey: string) => (
    <h3 
      onClick={() => toggleSection(sectionKey)} 
      style={{ cursor: 'pointer', userSelect: 'none' }}
      className={expandedSections[sectionKey] ? 'expanded' : 'collapsed'}
    >
      {title}
      <span className="toggle-icon">{expandedSections[sectionKey] ? '−' : '+'}</span>
    </h3>
  );

  const [newTemplateName, setNewTemplateName] = useState<string>('');
  const [newComprehensiveTemplateName, setNewComprehensiveTemplateName] = useState<string>('');
  const [qrCodeUrlInput, setQrCodeUrlInput] = useState<string>('');
  const [showIndividualBorders, setShowIndividualBorders] = useState<boolean>(false);
  const [driveResult, setDriveResult] = useState<string>('');
  const [showDriveConfig, setShowDriveConfig] = useState<boolean>(!getServiceAccount());
  const [saJsonInput, setSaJsonInput] = useState<string>('');
  const [fileIdInput, setFileIdInput] = useState<string>(getDriveFileId());
  // A key link can write the stored file ID while this panel is mounted.
  useEffect(() => {
    setFileIdInput(getDriveFileId());
  }, [driveConfigVersion]);
  const [configMsg, setConfigMsg] = useState<string>('');
  const [saveSlotName, setSaveSlotName] = useState<string>(
    localStorage.getItem('imagePrinter.lastSaveSlot') || 'default'
  );
  const [showLoadModal, setShowLoadModal] = useState<boolean>(false);
  const [loadSlots, setLoadSlots] = useState<{ name: string; savedAt?: string }[]>([]);
  const [loadModalError, setLoadModalError] = useState<string>('');

  const saFileInputRef = useRef<HTMLInputElement>(null);

  const handleServiceAccountFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      if (typeof e.target?.result === 'string') {
        const r = setServiceAccount(e.target.result);
        setConfigMsg(r.ok ? 'Saved service account' : `Error: ${r.error}`);
      }
      event.target.value = ''; // allow re-selecting the same file
    };
    reader.readAsText(file);
  };

  const handleImageChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files[0]) {
      const reader = new FileReader();
      reader.onload = (e) => {
        if (e.target?.result) {
          onImageUpload(e.target.result as string);
        }
      };
      reader.readAsDataURL(event.target.files[0]);
    }
  };

  const handleAddText = () => {
    onAddText(activeState.defaultTextContent);
  };

  return (
    <div>
      <div className="control-group">
        {renderHeader('Google Drive', 'drive')}
        {expandedSections.drive && (
          <>
            <div style={{ marginBottom: '10px', padding: '8px', border: '1px solid #444', borderRadius: '4px' }}>
              <div
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
                onClick={() => setShowDriveConfig(!showDriveConfig)}
              >
                <span style={{ fontWeight: 'bold' }}>
                  {getServiceAccount() ? '✓ Configured' : '⚠ Not configured'}
                </span>
                <span style={{ fontSize: '0.85em', color: '#888' }}>{showDriveConfig ? '▼ Hide' : '▶ Show'}</span>
              </div>
              {showDriveConfig && (
                <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <label style={{ fontSize: '0.85em' }}>
                    Service Account JSON (paste full contents, stored in browser localStorage):
                  </label>
                  <textarea
                    value={saJsonInput}
                    onChange={(e) => setSaJsonInput(e.target.value)}
                    placeholder='{"type":"service_account","project_id":"...","...}'
                    rows={4}
                    style={{ fontFamily: 'monospace', fontSize: '0.75em', width: '100%' }}
                  />
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      onClick={() => {
                        const r = setServiceAccount(saJsonInput);
                        if (r.ok) {
                          setConfigMsg('Saved service account');
                          setSaJsonInput('');
                        } else {
                          setConfigMsg(`Error: ${r.error}`);
                        }
                      }}
                      style={{ flex: 1 }}
                    >
                      Save Key
                    </button>
                    <button
                      onClick={() => {
                        clearServiceAccount();
                        setSaJsonInput('');
                        setConfigMsg('Cleared');
                      }}
                      style={{ flex: 1 }}
                    >
                      Clear Key
                    </button>
                  </div>
                  <button
                    onClick={() => saFileInputRef.current?.click()}
                    style={{ width: '100%' }}
                  >
                    Upload JSON file
                  </button>
                  <input
                    ref={saFileInputRef}
                    type="file"
                    accept=".json,application/json,text/plain"
                    onChange={handleServiceAccountFile}
                    style={{ display: 'none' }}
                  />
                  <label style={{ fontSize: '0.85em' }}>Drive File ID:</label>
                  <input
                    type="text"
                    value={fileIdInput}
                    onChange={(e) => setFileIdInput(e.target.value)}
                    placeholder="e.g. 1aBcD3fGhIjKlMnOpQrStUvWxYz"
                    style={{ fontFamily: 'monospace', fontSize: '0.85em', width: '100%' }}
                  />
                  <button
                    onClick={() => {
                      setDriveFileId(fileIdInput);
                      setConfigMsg('Saved file ID');
                    }}
                  >
                    Save File ID
                  </button>
                  {configMsg && (
                    <div style={{
                      fontSize: '0.8em',
                      color: configMsg.startsWith('Error') ? '#ef4444' : '#22c55e',
                      fontStyle: 'italic',
                    }}>
                      {configMsg}
                    </div>
                  )}
                  {getServiceAccount() && <KeyLinkCreator slotName={saveSlotName} />}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: '10px', marginBottom: '10px' }}>
            </div>
            <label style={{ fontSize: '0.85em', display: 'block', marginTop: '8px' }}>
              Save slot:
            </label>
            <input
              type="text"
              value={saveSlotName}
              onChange={(e) => setSaveSlotName(e.target.value)}
              placeholder="slot name, e.g. project-a"
              style={{ fontSize: '0.85em', width: '100%' }}
            />
            <div style={{ display: 'flex', gap: '10px', margin: '10px 0' }}>
              <button
                onClick={async () => {
                  const slot = saveSlotName.trim();
                  if (!slot) { setDriveResult('Error: enter a slot name'); return; }
                  localStorage.setItem('imagePrinter.lastSaveSlot', slot);
                  setDriveResult('Saving...');
                  try {
                    await onSaveToDrive(slot);
                    setDriveResult(`Saved "${slot}" at ${new Date().toLocaleTimeString()}`);
                  } catch (e: any) {
                    setDriveResult(`Error: ${e.message}`);
                  }
                }}
                disabled={driveStatus === 'saving'}
                style={{ flex: 1 }}
              >
                {driveStatus === 'saving' ? 'Saving…' : 'Save to Drive'}
              </button>
              <button
                onClick={async () => {
                  setLoadModalError('');
                  setShowLoadModal(true);
                  try {
                    const res = onListDriveSlots ? await onListDriveSlots() : { ok: false as const, slots: [], error: 'unavailable' };
                    if (!res.ok) { setLoadModalError(res.error || 'Failed to list saves'); setLoadSlots([]); return; }
                    setLoadSlots(res.slots);
                  } catch (e: any) {
                    setLoadModalError(e.message);
                  }
                }}
                disabled={driveStatus === 'loading'}
                style={{ flex: 1 }}
              >
                Load from Drive
              </button>
            </div>

            {showLoadModal && (
              <div
                role="dialog"
                aria-label="Select a save to load"
                onClick={() => setShowLoadModal(false)}
                style={{
                  position: 'fixed',
                  inset: 0,
                  background: 'rgba(0,0,0,0.6)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 1000,
                }}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    background: '#2b2b2b',
                    color: '#eee',
                    borderRadius: '8px',
                    padding: '16px',
                    minWidth: '320px',
                    maxWidth: '480px',
                    maxHeight: '70vh',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    border: '1px solid #555',
                  }}
                >
                  <div style={{ fontWeight: 'bold', marginBottom: '4px' }}>Select a save to load</div>
                  {loadModalError && (
                    <div style={{ color: '#ef4444', fontSize: '0.85em' }}>{loadModalError}</div>
                  )}
                  {!loadModalError && loadSlots.length === 0 && (
                    <div style={{ color: '#888', fontStyle: 'italic' }}>No saves found in Drive.</div>
                  )}
                  <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {loadSlots.map((slot) => (
                      <button
                        key={slot.name}
                        onClick={async () => {
                          onSetLoadSlot?.(slot.name);
                          setDriveResult('Loading...');
                          setShowLoadModal(false);
                          try {
                            const result = await onLoadFromDrive();
                            setDriveResult(
                              result.saved
                                ? `Loaded "${slot.name}"`
                                : `No data found for "${slot.name}"`,
                            );
                          } catch (e: any) {
                            setDriveResult(`Error: ${e.message}`);
                          }
                        }}
                        style={{
                          textAlign: 'left',
                          padding: '8px 10px',
                          background: '#3a3a3a',
                          border: '1px solid #555',
                          borderRadius: '4px',
                          cursor: 'pointer',
                          color: 'inherit',
                        }}
                      >
                        <div>{slot.name}</div>
                        {slot.savedAt && (
                          <div style={{ fontSize: '0.75em', color: '#999' }}>
                            {new Date(slot.savedAt).toLocaleString()}
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                  <button onClick={() => setShowLoadModal(false)} style={{ marginTop: '4px' }}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {driveResult && (
              <div style={{
                fontSize: '0.85em',
                color: driveResult.startsWith('Error') ? '#ef4444' : '#22c55e',
                fontStyle: 'italic',
              }}>
                {driveResult}
              </div>
            )}
          </>
        )}
      </div>

      <div className="control-group">
        {renderHeader('Layout', 'layout')}
        {expandedSections.layout && (
          <div className="button-group" style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button className="layout-btn" onClick={() => onLayoutChange('current')} disabled={layoutMode === 'current'}>Single</button>
            <button className="layout-btn" onClick={() => onLayoutChange('2x3')} disabled={layoutMode === '2x3'}>2x3 Split</button>
            <button className="layout-btn" onClick={() => onLayoutChange('4cards')} disabled={layoutMode === '4cards'}>4 Cards</button>
            <button className="layout-btn" onClick={() => onLayoutChange('4cards-portrait')} disabled={layoutMode === '4cards-portrait'}>4 Cards Portrait</button>
          </div>
        )}
      </div>

      <div className="control-group">
        {renderHeader('Image Upload', 'imageUpload')}
        {expandedSections.imageUpload && (
          <>
            <label>{layoutMode === '2x3' ? 'Active Image Upload' : 'Image Upload'}</label>
            <input ref={fileInputRef} type="file" accept="image/*" onChange={handleImageChange} />
            {activeState.imageDataUrl && (
              <button 
                onClick={onRemoveImage} 
                style={{ marginTop: '10px', backgroundColor: '#dc3545' }}
              >
                Remove Image
              </button>
            )}
          </>
        )}
      </div>

      <div className="control-group">
        {renderHeader('Image Controls', 'imageControls')}
        {expandedSections.imageControls && (
          <>
            <div>
              <label>Scale: {Math.round(activeState.scale * 100)}%</label>
              <input
                type="range"
                data-limit="scale"
                min={LIMITS.scale.min}
                max={LIMITS.scale.max}
                step={LIMITS.scale.step}
                value={activeState.scale}
                onChange={(e) => onScaleChange(Number(e.target.value))}
              />
            </div>
            <div>
              <label>Rotation: {activeState.rotation}°</label>
              <input
                type="range"
                data-limit="rotation"
                min={LIMITS.rotation.min}
                max={LIMITS.rotation.max}
                step={LIMITS.rotation.step}
                value={activeState.rotation}
                onChange={(e) => onRotationChange(Number(e.target.value))}
              />
              <div className="button-group">
                <button className="layout-btn" onClick={() => onRotationChange(0)}>0°</button>
                <button className="layout-btn" onClick={() => onRotationChange(90)}>90°</button>
                <button className="layout-btn" onClick={() => onRotationChange(180)}>180°</button>
                <button className="layout-btn" onClick={() => onRotationChange(270)}>270°</button>
              </div>
            </div>
            <div>
              <label>Contrast: {activeState.contrast}</label>
              <input
                type="range"
                data-limit="contrast"
                min={LIMITS.contrast.min}
                max={LIMITS.contrast.max}
                step={LIMITS.contrast.step}
                value={activeState.contrast}
                onChange={(e) => onContrastChange(Number(e.target.value))}
              />
            </div>
            <div>
              <label>Brightness: {activeState.brightness.toFixed(2)}</label>
              <input
                type="range"
                data-limit="brightness"
                min={LIMITS.brightness.min}
                max={LIMITS.brightness.max}
                step={LIMITS.brightness.step}
                value={activeState.brightness}
                onChange={(e) => onBrightnessChange(Number(e.target.value))}
              />
            </div>
          </>
        )}
      </div>

      <div className="control-group">
        {renderHeader('QR Code Controls', 'qrCode')}
        {expandedSections.qrCode && (
          <>
            <div>
              <label>URL for QR Code:</label>
              <input
                type="text"
                value={qrCodeUrlInput}
                onChange={(e) => setQrCodeUrlInput(e.target.value)}
                placeholder="Enter URL"
              />
              <button onClick={() => onAddQrCode(qrCodeUrlInput)} style={{ marginTop: '10px' }}>Generate QR Code</button>
            </div>
            {activeState.qrCodes.length > 0 && (
              <div style={{ marginTop: '15px' }}>
                <label>Added QR Codes:</label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginTop: '5px' }}>
                  {activeState.qrCodes.map((qr, index) => (
                    <div 
                      key={qr.id} 
                      style={{ 
                        display: 'flex', 
                        justifyContent: 'space-between', 
                        alignItems: 'center',
                        padding: '5px 10px',
                        backgroundColor: '#f5f5f5',
                        borderRadius: '4px',
                        fontSize: '0.9em'
                      }}
                    >
                      <span>QR Code {index + 1}</span>
                      <button
                        onClick={() => onRemoveQrCode(qr.id)}
                        style={{ 
                          width: 'auto', 
                          padding: '2px 8px', 
                          fontSize: '0.8em',
                          backgroundColor: '#dc3545'
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <div className="control-group">
        {renderHeader('Border Controls', 'border')}
        {expandedSections.border && (
          <>
            <div>
              <label>All Borders: {
                Math.round(
                  (activeState.borderThicknessTop +
                   activeState.borderThicknessBottom +
                   activeState.borderThicknessLeft +
                   activeState.borderThicknessRight) / 4
                )
              }px</label>
              <input
                type="range"
                data-limit="borderThickness"
                min={LIMITS.borderThickness.min}
                max={LIMITS.borderThickness.max}
                step={LIMITS.borderThickness.step}
                value={Math.round(
                  (activeState.borderThicknessTop +
                   activeState.borderThicknessBottom +
                   activeState.borderThicknessLeft +
                   activeState.borderThicknessRight) / 4
                )}
                onChange={(e) => onBorderThicknessAllChange(Number(e.target.value))}
              />
            </div>
            <button
              onClick={() => setShowIndividualBorders(!showIndividualBorders)}
              style={{ marginTop: '10px', marginBottom: '10px', width: 'auto' }}
            >
              {showIndividualBorders ? 'Hide' : 'Adjust'} Individual Borders
            </button>
            {showIndividualBorders && (
              <>
                <div>
                  <label>Top Thickness: {activeState.borderThicknessTop}px</label>
                  <input
                    type="range"
                    data-limit="borderThickness"
                    min={LIMITS.borderThickness.min}
                    max={LIMITS.borderThickness.max}
                    step={LIMITS.borderThickness.step}
                    value={activeState.borderThicknessTop}
                    onChange={(e) => onBorderThicknessTopChange(Number(e.target.value))}
                  />
                </div>
                <div>
                  <label>Bottom Thickness: {activeState.borderThicknessBottom}px</label>
                  <input
                    type="range"
                    data-limit="borderThickness"
                    min={LIMITS.borderThickness.min}
                    max={LIMITS.borderThickness.max}
                    step={LIMITS.borderThickness.step}
                    value={activeState.borderThicknessBottom}
                    onChange={(e) => onBorderThicknessBottomChange(Number(e.target.value))}
                  />
                </div>
                <div>
                  <label>Left Thickness: {activeState.borderThicknessLeft}px</label>
                  <input
                    type="range"
                    data-limit="borderThickness"
                    min={LIMITS.borderThickness.min}
                    max={LIMITS.borderThickness.max}
                    step={LIMITS.borderThickness.step}
                    value={activeState.borderThicknessLeft}
                    onChange={(e) => onBorderThicknessLeftChange(Number(e.target.value))}
                  />
                </div>
                <div>
                  <label>Right Thickness: {activeState.borderThicknessRight}px</label>
                  <input
                    type="range"
                    data-limit="borderThickness"
                    min={LIMITS.borderThickness.min}
                    max={LIMITS.borderThickness.max}
                    step={LIMITS.borderThickness.step}
                    value={activeState.borderThicknessRight}
                    onChange={(e) => onBorderThicknessRightChange(Number(e.target.value))}
                  />
                </div>
              </>
            )}
            <div>
              <label>Corner Radius: {activeState.cornerRadius}px</label>
              <input
                type="range"
                data-limit="cornerRadius"
                min={LIMITS.cornerRadius.min}
                max={LIMITS.cornerRadius.max}
                step={LIMITS.cornerRadius.step}
                value={activeState.cornerRadius}
                onChange={(e) => onCornerRadiusChange(Number(e.target.value))}
              />
            </div>
            <div>
              <label>Color:</label>
              <SketchPicker
                color={activeState.borderColor}
                onChange={(color) => onBorderColorChange(color.hex)}
              />
            </div>
          </>
        )}
      </div>

      <div className="control-group">
        {renderHeader('Canvas Margin Controls', 'margins')}
        {expandedSections.margins && (
          <>
            <div>
              <label>Top: {canvasMargins.top}px</label>
              <input
                type="range"
                data-limit="canvasMargins"
                min={LIMITS.canvasMargins.min}
                max={LIMITS.canvasMargins.max}
                step={LIMITS.canvasMargins.step}
                value={canvasMargins.top}
                onChange={(e) => onCanvasMarginTopChange(Number(e.target.value))}
              />
            </div>
            <div>
              <label>Bottom: {canvasMargins.bottom}px</label>
              <input
                type="range"
                data-limit="canvasMargins"
                min={LIMITS.canvasMargins.min}
                max={LIMITS.canvasMargins.max}
                step={LIMITS.canvasMargins.step}
                value={canvasMargins.bottom}
                onChange={(e) => onCanvasMarginBottomChange(Number(e.target.value))}
              />
            </div>
            <div>
              <label>Left: {canvasMargins.left}px</label>
              <input
                type="range"
                data-limit="canvasMargins"
                min={LIMITS.canvasMargins.min}
                max={LIMITS.canvasMargins.max}
                step={LIMITS.canvasMargins.step}
                value={canvasMargins.left}
                onChange={(e) => onCanvasMarginLeftChange(Number(e.target.value))}
              />
            </div>
            <div>
              <label>Right: {canvasMargins.right}px</label>
              <input
                type="range"
                data-limit="canvasMargins"
                min={LIMITS.canvasMargins.min}
                max={LIMITS.canvasMargins.max}
                step={LIMITS.canvasMargins.step}
                value={canvasMargins.right}
                onChange={(e) => onCanvasMarginRightChange(Number(e.target.value))}
              />
            </div>
          </>
        )}
      </div>

      <div className="control-group">
        {renderHeader('Text Controls', 'text')}
        {expandedSections.text && (
          <>
            <div>
              <label>Content:</label>
              <textarea
                value={activeState.defaultTextContent}
                onChange={(e) => onDefaultTextContentChange(e.target.value)}
                placeholder="Enter text (use Shift+Enter for new line)"
                rows={3}
                style={{ width: '100%', resize: 'vertical' }}
              />
            </div>
            <div>
              <label>Font Size: {activeState.defaultTextFontSize}px</label>
              <input
                type="range"
                data-limit="textFontSize"
                min={LIMITS.textFontSize.min}
                max={LIMITS.textFontSize.max}
                step={LIMITS.textFontSize.step}
                value={activeState.defaultTextFontSize}
                onChange={(e) => onDefaultTextFontSizeChange(Number(e.target.value))}
              />
            </div>
            <div>
              <label>Color:</label>
              <SketchPicker
                color={activeState.defaultTextColor}
                onChange={(color) => onDefaultTextColorChange(color.hex)}
              />
            </div>
            <button onClick={handleAddText} style={{ marginTop: '10px' }}>Add Text</button>
            {activeState.texts.length > 0 && (
              <div style={{ marginTop: '15px' }}>
                <label>Added Text Elements:</label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginTop: '5px' }}>
                  {activeState.texts.map((text: any) => (
                  <div
                      key={text.id}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '5px',
                        padding: '8px 10px',
                        backgroundColor: '#f5f5f5',
                        borderRadius: '4px',
                        fontSize: '0.9em'
                      }}
                    >
                      <textarea
                        value={text.content}
                        onChange={(e) => onEditText(text.id, e.target.value)}
                        style={{
                          width: '100%',
                          padding: '4px 8px',
                          border: '1px solid #ccc',
                          borderRadius: '3px',
                          fontSize: '0.9em',
                          resize: 'vertical',
                          minHeight: '60px'
                        }}
                        rows={2}
                      />
                      <div style={{ display: 'flex', gap: '5px', justifyContent: 'space-between' }}>
                        <button
                          onClick={() => onToggleTextBold(text.id)}
                          style={{
                            width: 'auto',
                            padding: '2px 8px',
                            fontSize: '0.8em',
                            backgroundColor: text.fontStyle === 'bold' ? '#007bff' : '#6c757d',
                            flex: 1
                          }}
                        >
                          {text.fontStyle === 'bold' ? 'Bold ✓' : 'Bold'}
                        </button>
                        <button
                          onClick={() => onRemoveText(text.id)}
                          style={{
                            width: 'auto',
                            padding: '2px 8px',
                            fontSize: '0.8em',
                            backgroundColor: '#dc3545',
                            flex: 1
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <div className="control-group">
        {renderHeader('Print', 'print')}
        {expandedSections.print && (
          <button onClick={onPrint}>Print Image</button>
        )}
      </div>

      <div className="control-group">
        {renderHeader('Templates', 'templates')}
        {expandedSections.templates && (
          <>
            <div>
              <label>Template Name:</label>
              <input
                type="text"
                value={newTemplateName}
                onChange={(e) => setNewTemplateName(e.target.value)}
                placeholder="Enter template name"
              />
              <button onClick={() => saveTemplate(newTemplateName)} style={{ marginTop: '10px' }}>Save Template</button>
            </div>
            <div style={{ marginTop: '20px' }}>
              <label>Saved Templates:</label>
              <div className="template-thumbnail-grid">
                {templates.map(t => (
                  <div
                    key={t.name}
                    className="template-thumbnail-item"
                    // On click, load the template
                    onClick={() => loadTemplate(t)}
                    title={t.name}
                  >
                    {t.thumbnailDataUrl ? (
                      <img src={t.thumbnailDataUrl} alt={t.name} />
                    ) : (
                      <div className="no-thumbnail">No Preview</div>
                    )}
                    <span className="template-name">{t.name}</span>
                    {/* Delete button for each template */}
                    {!t.isDefault && (
                      <button
                        className="delete-template-btn"
                        onClick={(e) => {
                          e.stopPropagation(); // Prevent loading template when deleting
                          deleteTemplate(t.name);
                        }}
                        title={`Delete ${t.name}`}
                      >
                        &times;
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      <div className="control-group">
        {renderHeader('Comprehensive Templates', 'comprehensive')}
        {expandedSections.comprehensive && (
          <>
            <div>
              <label>Template Name:</label>
              <input
                type="text"
                value={newComprehensiveTemplateName}
                onChange={(e) => setNewComprehensiveTemplateName(e.target.value)}
                placeholder="Enter comprehensive template name"
              />
              <button 
                onClick={() => saveComprehensiveTemplate(newComprehensiveTemplateName)} 
                style={{ marginTop: '10px' }}
              >
                Save Everything
              </button>
            </div>
            <div style={{ marginTop: '20px' }}>
              <label>Saved Comprehensive Templates:</label>
              <div className="template-thumbnail-grid">
                {comprehensiveTemplates.map(t => (
                  <div
                    key={t.name}
                    className="template-thumbnail-item"
                    onClick={() => loadComprehensiveTemplate(t)}
                    title={`${t.name} (${t.layoutMode}) - ${new Date(t.createdAt).toLocaleDateString()}`}
                  >
                    {t.thumbnailDataUrl ? (
                      <img src={t.thumbnailDataUrl} alt={t.name} />
                    ) : (
                      <div className="no-thumbnail">No Preview</div>
                    )}
                    <span className="template-name">{t.name}</span>
                    <span className="template-info" style={{ fontSize: '0.7em', color: '#666' }}>
                      {t.layoutMode}
                    </span>
                    {!t.isDefault && (
                      <button
                        className="delete-template-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteComprehensiveTemplate(t.name);
                        }}
                        title={`Delete ${t.name}`}
                      >
                        &times;
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default Controls;