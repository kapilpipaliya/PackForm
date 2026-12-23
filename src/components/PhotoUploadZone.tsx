import React, { useRef, useState } from 'react';
import { AlertCircle, Camera, Loader2, Upload } from 'lucide-react';
import { readImageAsDataUrl } from '../lib/imageUtils';

interface PhotoUploadZoneProps {
  title: string;
  subtitle: string;
  buttonLabel: string;
  hintPlaceholder?: string;
  busy?: boolean;
  error?: string | null;
  onImageReady: (dataUrl: string, hint: string) => void;
  compact?: boolean;
}

const SCALE_REFERENCES = [
  { id: '', label: 'Scale reference in photo (optional)' },
  { id: 'credit-card', label: 'Credit card (8.56 × 5.4 cm)', hint: 'Scale ref: standard credit card (8.56 x 5.4 cm) visible.' },
  { id: 'phone', label: 'Smartphone (~15 cm)', hint: 'Scale ref: standard smartphone (~15 x 7.2 cm) visible.' },
  { id: 'a4', label: 'A4 paper (29.7 × 21 cm)', hint: 'Scale ref: A4 sheet (29.7 x 21 cm) visible.' },
  { id: 'bottle-750', label: '750 ml bottle (~24 cm)', hint: 'Scale ref: 750 ml bottle (~24 x 7.4 cm) visible.' },
  { id: 'coin', label: 'Coin / Quarter (~2.4 cm)', hint: 'Scale ref: US quarter (~2.4 cm diameter) visible.' },
];

export const PhotoUploadZone: React.FC<PhotoUploadZoneProps> = ({
  title,
  subtitle,
  buttonLabel,
  hintPlaceholder,
  busy = false,
  error = null,
  onImageReady,
  compact = false,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hint, setHint] = useState('');
  const [scaleRef, setScaleRef] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setLocalError(null);
    try {
      const dataUrl = await readImageAsDataUrl(file, 960, 0.84);
      const refObj = SCALE_REFERENCES.find((r) => r.id === scaleRef);
      const combinedHint = [refObj?.hint ?? '', hint.trim()].filter(Boolean).join(' ');
      onImageReady(dataUrl, combinedHint);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to process image.');
    } finally {
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const shownError = localError || error;

  return (
    <div className="space-y-2">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files?.[0];
          void handleFile(file);
        }}
        className={`rounded-xl border border-dashed transition-colors ${
          compact ? 'p-3' : 'p-4'
        } ${
          dragging
            ? 'border-[#EA580C] bg-[#EA580C]/5'
            : 'border-slate-300 bg-slate-50/70 hover:border-slate-400'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />

        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-600 shrink-0">
            {busy ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#EA580C]" />
            ) : compact ? (
              <Camera className="w-4 h-4" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold text-slate-900 leading-snug">{title}</div>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{subtitle}</p>
          </div>
        </div>

        <select
          value={scaleRef}
          onChange={(e) => setScaleRef(e.target.value)}
          disabled={busy}
          aria-label="Scale reference in photo"
          className="mt-2.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none focus:border-[#EA580C]"
        >
          {SCALE_REFERENCES.map((ref) => (
            <option key={ref.id || 'none'} value={ref.id}>
              {ref.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[10px] text-slate-400 leading-snug">
          Improves AI estimates; does not guarantee calibrated measurements.
        </p>

        {hintPlaceholder && (
          <input
            type="text"
            value={hint}
            onChange={(e) => setHint(e.target.value)}
            placeholder={hintPlaceholder}
            disabled={busy}
            className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#EA580C]"
          />
        )}

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {busy ? 'Analyzing photo…' : buttonLabel}
          </button>
          <span className="text-[11px] text-slate-400 truncate">JPG, PNG, or WebP</span>
        </div>
      </div>

      {shownError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span className="leading-snug">{shownError}</span>
        </div>
      )}
    </div>
  );
};
