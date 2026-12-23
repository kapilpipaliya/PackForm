import type {
  AnalyzedBagResponse,
  AnalyzedItemResponse,
  AnalyzedPocketResponse,
} from '../types/packing';

/**
 * Resize and compress an uploaded image file client-side to a crisp JPEG data URL
 * so both localStorage previews and Gemini Vision API uploads remain fast.
 */
export async function readImageAsDataUrl(file: File, maxDim = 960, quality = 0.82): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPEG, PNG, or WebP).');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read the selected image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode the selected image.'));
    el.src = rawDataUrl;
  });

  const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
  const targetW = Math.max(1, Math.round(img.width * scale));
  const targetH = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return rawDataUrl;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);
  return canvas.toDataURL('image/jpeg', quality);
}

export async function analyzePhotoWithAI(
  mode: 'bag',
  imageDataUrl: string,
  contextHint?: string
): Promise<AnalyzedBagResponse>;
export async function analyzePhotoWithAI(
  mode: 'pocket',
  imageDataUrl: string,
  contextHint?: string
): Promise<AnalyzedPocketResponse>;
export async function analyzePhotoWithAI(
  mode: 'items',
  imageDataUrl: string,
  contextHint?: string
): Promise<AnalyzedItemResponse[]>;
export async function analyzePhotoWithAI(
  mode: 'bag' | 'pocket' | 'items',
  imageDataUrl: string,
  contextHint?: string
): Promise<AnalyzedBagResponse | AnalyzedPocketResponse | AnalyzedItemResponse[]> {
  const res = await fetch('/api/analyze-photo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode,
      imageBase64: imageDataUrl,
      mimeType: 'image/jpeg',
      contextHint: contextHint ?? '',
    }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload.ok) {
    throw new Error(payload.error || `Photo analysis failed (HTTP ${res.status}).`);
  }
  return payload.result;
}
