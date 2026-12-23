import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createConcurrencyGuard, resolveTrustedClientIp } from './src/lib/serverGuards.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Rate limiting & concurrency guard for public API protection
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 20;
const MAX_CONCURRENT_REQUESTS = 4;
const MODEL_TIMEOUT_MS = 25_000;
const TRUST_PROXY_HOPS =
  process.env.TRUST_PROXY_HOPS !== undefined &&
  Number.isFinite(Number(process.env.TRUST_PROXY_HOPS)) &&
  Number(process.env.TRUST_PROXY_HOPS) >= 0
    ? Math.floor(Number(process.env.TRUST_PROXY_HOPS))
    : 1;

const rateBuckets = new Map<string, number[]>();
const concurrencyGuard = createConcurrencyGuard(MAX_CONCURRENT_REQUESTS);

function checkRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const prev = rateBuckets.get(clientKey) ?? [];
  const active = prev.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (active.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(clientKey, active);
    return false;
  }
  active.push(now);
  rateBuckets.set(clientKey, active);
  if (rateBuckets.size > 500) {
    for (const [k, list] of rateBuckets.entries()) {
      const kept = list.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (kept.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, kept);
    }
  }
  return true;
}

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_BAG_STYLES = new Set(['backpack', 'carryon', 'duffel', 'sling']);
const ALLOWED_POCKET_TYPES = new Set(['main', 'laptop', 'front', 'side', 'top', 'mesh', 'shoe']);
const ALLOWED_ITEM_SHAPES = new Set(['box', 'cylinder', 'capsule', 'flat']);
const ALLOWED_CATEGORIES = new Set([
  'apparel',
  'electronics',
  'toiletries',
  'footwear',
  'accessories',
  'liquids',
  'documents',
  'camera',
  'gear',
]);

function detectImageSignatureMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  // GIF: GIF87a / GIF89a
  if (
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38
  ) {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function validateAndParseBase64Image(
  imageBase64: string,
  declaredMime: string
): { data: string; mime: string } | { error: string } {
  let cleanData = imageBase64.trim();
  let mime = declaredMime.toLowerCase();

  const match = /^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(cleanData);
  if (match) {
    mime = match[1].toLowerCase();
    cleanData = match[2].replace(/\s+/g, '');
  } else {
    cleanData = cleanData.replace(/\s+/g, '');
  }

  if (!ALLOWED_MIMES.has(mime)) {
    return { error: 'Unsupported image format. Please upload a JPEG, PNG, WebP, or GIF image.' };
  }
  if (cleanData.length < 100) {
    return { error: 'Uploaded image data appears empty or corrupt.' };
  }
  if (cleanData.length > 10_500_000) {
    return { error: 'Image is too large. Please upload a smaller image (under 7.5 MB).' };
  }

  const buffer = Buffer.from(cleanData, 'base64');
  const detectedMime = detectImageSignatureMime(buffer);
  if (!detectedMime) {
    return { error: 'File contents do not match a valid image signature.' };
  }
  if (!ALLOWED_MIMES.has(detectedMime)) {
    return { error: 'Unsupported image signature detected.' };
  }

  return { data: cleanData, mime: detectedMime };
}

function requireFiniteRange(
  value: unknown,
  field: string,
  min: number,
  max: number
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid measurement for ${field}: expected a finite number.`);
  }
  if (num < min || num > max) {
    throw new Error(
      `Out-of-range measurement for ${field}: ${num} (expected ${min} to ${max}).`
    );
  }
  return Math.round(num * 10) / 10;
}

function requireHexColor(value: unknown, fallback = '#64748B'): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
}

const bagSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Concise bag model or style name' },
    style: { type: 'string', enum: ['backpack', 'carryon', 'duffel', 'sling'] },
    width: { type: 'number', description: 'Outer width in centimeters (10-90)' },
    height: { type: 'number', description: 'Outer height in centimeters (15-95)' },
    depth: { type: 'number', description: 'Outer depth in centimeters (8-45)' },
    emptyWeightG: { type: 'number', description: 'Estimated empty bag weight in grams' },
    maxWeightG: { type: 'number', description: 'Suggested max carry weight in grams' },
    shellColor: { type: 'string', description: 'Dominant hex color like #374151' },
    material: { type: 'string', description: 'Likely material e.g. Ballistic Nylon, Ripstop' },
    confidence: { type: 'number', description: 'Confidence score from 0.1 to 0.95' },
    pockets: {
      type: 'array',
      description: '3 to 6 realistic internal and external pockets visible or standard for this bag',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          type: { type: 'string', enum: ['main', 'laptop', 'front', 'side', 'top', 'mesh', 'shoe'] },
          width: { type: 'number', description: 'Interior width in cm' },
          height: { type: 'number', description: 'Interior height in cm' },
          depth: { type: 'number', description: 'Interior depth in cm' },
          offsetX: { type: 'number', description: 'Center X offset in cm from bag center' },
          offsetY: { type: 'number', description: 'Pocket bottom height from bag floor in cm (>=1)' },
          offsetZ: { type: 'number', description: 'Center Z offset in cm (-back, +front)' },
          color: { type: 'string', description: 'Distinct hex accent color' },
          accessPriority: { type: 'number', description: '1=quick outer access, 5=deep main' },
          description: { type: 'string' },
        },
        required: [
          'name',
          'type',
          'width',
          'height',
          'depth',
          'offsetX',
          'offsetY',
          'offsetZ',
          'color',
          'accessPriority',
        ],
      },
    },
  },
  required: [
    'name',
    'style',
    'width',
    'height',
    'depth',
    'emptyWeightG',
    'maxWeightG',
    'shellColor',
    'material',
    'confidence',
    'pockets',
  ],
};

const pocketSchema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    type: { type: 'string', enum: ['main', 'laptop', 'front', 'side', 'top', 'mesh', 'shoe'] },
    width: { type: 'number' },
    height: { type: 'number' },
    depth: { type: 'number' },
    color: { type: 'string' },
    accessPriority: { type: 'number' },
    description: { type: 'string' },
    confidence: { type: 'number' },
  },
  required: ['name', 'type', 'width', 'height', 'depth', 'color', 'accessPriority', 'confidence'],
};

const itemsSchema = {
  type: 'array',
  description: 'One or more distinct packable items detected in the photo',
  items: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      category: {
        type: 'string',
        enum: [
          'apparel',
          'electronics',
          'toiletries',
          'footwear',
          'accessories',
          'liquids',
          'documents',
          'camera',
          'gear',
        ],
      },
      shape: { type: 'string', enum: ['box', 'cylinder', 'capsule', 'flat'] },
      width: { type: 'number' },
      height: { type: 'number' },
      depth: { type: 'number' },
      weightG: { type: 'number' },
      color: { type: 'string' },
      allowRotation: { type: 'boolean' },
      keepUpright: { type: 'boolean' },
      fragile: { type: 'boolean' },
      compressible: { type: 'boolean' },
      compressionRatio: { type: 'number' },
      confidence: { type: 'number' },
      notes: { type: 'string' },
    },
    required: [
      'name',
      'category',
      'shape',
      'width',
      'height',
      'depth',
      'weightG',
      'color',
      'allowRotation',
      'keepUpright',
      'fragile',
      'compressible',
      'compressionRatio',
      'confidence',
    ],
  },
};

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('MODEL_TIMEOUT')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function createApp() {
  const app = express();
  // Trust only the configured rightmost reverse-proxy hops (avoids spoofed X-Forwarded-For)
  app.set('trust proxy', TRUST_PROXY_HOPS > 0 ? TRUST_PROXY_HOPS : false);
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/analyze-photo', async (req, res) => {
    const clientIp = resolveTrustedClientIp({
      remoteAddress: req.socket.remoteAddress,
      xForwardedFor: req.headers['x-forwarded-for'],
      trustProxyHops: TRUST_PROXY_HOPS,
    });
    if (!checkRateLimit(clientIp)) {
      return res.status(429).json({
        error: 'Too many photo scans in a short period. Please wait a few minutes and try again.',
      });
    }

    const releaseSlot = concurrencyGuard.tryAcquire();
    if (!releaseSlot) {
      return res.status(503).json({
        error: 'Photo analysis service is busy right now. Please retry in a moment.',
      });
    }

    let slotDelegatedToPromise = false;

    if (!process.env.GEMINI_API_KEY) {
      releaseSlot();
      return res.status(500).json({
        error: 'Photo analysis is not configured on the server yet.',
      });
    }

    const { mode, imageBase64, mimeType = 'image/jpeg', contextHint = '' } = req.body ?? {};
    if (!imageBase64 || typeof imageBase64 !== 'string') {
      releaseSlot();
      return res.status(400).json({ error: 'Missing image payload.' });
    }
    if (mode !== 'bag' && mode !== 'pocket' && mode !== 'items') {
      releaseSlot();
      return res.status(400).json({ error: 'Invalid mode. Expected bag, pocket, or items.' });
    }

    const validatedImg = validateAndParseBase64Image(imageBase64, String(mimeType));
    if ('error' in validatedImg) {
      releaseSlot();
      return res.status(400).json({ error: validatedImg.error });
    }

    const safeHint = typeof contextHint === 'string' ? contextHint.trim().slice(0, 200) : '';

    try {
      let prompt = '';
      let schema: Record<string, unknown> = itemsSchema;

      if (mode === 'bag') {
        prompt = `Analyze this photo of a bag, backpack, suitcase, or duffel. Estimate realistic physical dimensions in centimeters (cm), empty weight in grams, max carry weight, dominant shell hex color, likely material, an honest confidence score (0.1 to 0.95 — single images have depth uncertainty), and infer 3 to 5 practical compartments positioned cleanly relative to the bag interior (origin is bottom-center). Keep non-external pockets strictly inside the bag shell (outer - width/2 + 0.5 to width/2 - 0.5). Avoid overlapping pockets. Optional user note: ${safeHint}`;
        schema = bagSchema;
      } else if (mode === 'pocket') {
        prompt = `Analyze this photo of a bag pocket, organizer compartment, sleeve, or pouch. Estimate interior packing dimensions in cm (width, height, depth), closest pocket type, accessPriority (1=outer quick access, 5=deep main), hex color, short description, and an honest confidence score (0.1 to 0.95). Optional user note: ${safeHint}`;
        schema = pocketSchema;
      } else {
        prompt = `Analyze this photo of travel gear / personal item(s). Detect each distinct packable item (up to 10 items). Estimate bounding box dimensions in cm, weight in grams, closest 3D shape (box, cylinder, capsule, flat), dominant hex color, physical packing flags (fragile items must have compressible=false and compressionRatio=0), and an honest confidence score (0.1 to 0.95). Optional user note: ${safeHint}`;
        schema = itemsSchema;
      }

      // Bind concurrency slot release strictly to the underlying model promise settlement
      // so a timed-out HTTP response never frees the slot while the request is still running.
      const modelPromise = ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an industrial design measurement estimator. Return realistic metric estimates in cm and g with honest confidence scores. Never invent impossible dimensions.',
        input: [
          {
            type: 'image',
            mime_type: validatedImg.mime,
            data: validatedImg.data,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
        store: false,
      });
      slotDelegatedToPromise = true;
      modelPromise.then(
        () => releaseSlot(),
        () => releaseSlot()
      );

      const interaction = await withTimeout(modelPromise, MODEL_TIMEOUT_MS);

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(502).json({ error: 'Vision analysis returned an empty response.' });
      }

      const parsed = JSON.parse(rawText);

      // Strict validation (reject invalid/non-finite/out-of-range outputs instead of clamping)
      if (mode === 'bag') {
        if (!parsed || typeof parsed !== 'object') {
          throw new Error('Malformed bag response.');
        }
        const width = requireFiniteRange(parsed.width, 'bag.width', 12, 95);
        const height = requireFiniteRange(parsed.height, 'bag.height', 12, 100);
        const depth = requireFiniteRange(parsed.depth, 'bag.depth', 6, 50);
        const emptyWeightG = Math.round(
          requireFiniteRange(parsed.emptyWeightG, 'bag.emptyWeightG', 100, 10000)
        );
        const maxWeightG = Math.round(
          requireFiniteRange(parsed.maxWeightG, 'bag.maxWeightG', 1000, 40000)
        );
        const confidence = requireFiniteRange(parsed.confidence ?? 0.65, 'bag.confidence', 0.05, 1);

        if (!Array.isArray(parsed.pockets) || parsed.pockets.length === 0) {
          throw new Error('Bag estimate did not include any compartments.');
        }

        const pockets = parsed.pockets.slice(0, 8).map((p: Record<string, unknown>, idx: number) => {
          const type = typeof p.type === 'string' && ALLOWED_POCKET_TYPES.has(p.type) ? p.type : 'main';
          return {
            name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 60) : `Pocket ${idx + 1}`,
            type,
            width: requireFiniteRange(p.width, `pocket[${idx}].width`, 3, width + 15),
            height: requireFiniteRange(p.height, `pocket[${idx}].height`, 3, height + 5),
            depth: requireFiniteRange(p.depth, `pocket[${idx}].depth`, 1.5, depth + 10),
            offsetX: requireFiniteRange(p.offsetX, `pocket[${idx}].offsetX`, -width, width),
            offsetY: requireFiniteRange(p.offsetY, `pocket[${idx}].offsetY`, 0, height),
            offsetZ: requireFiniteRange(p.offsetZ, `pocket[${idx}].offsetZ`, -depth, depth),
            color: requireHexColor(p.color, '#3B82F6'),
            accessPriority: Math.round(
              requireFiniteRange(p.accessPriority, `pocket[${idx}].accessPriority`, 1, 5)
            ),
            description: typeof p.description === 'string' ? p.description.slice(0, 160) : undefined,
            confidence,
          };
        });

        return res.json({
          ok: true,
          mode,
          result: {
            name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 80) : 'Scanned Bag',
            style: typeof parsed.style === 'string' && ALLOWED_BAG_STYLES.has(parsed.style) ? parsed.style : 'backpack',
            width,
            height,
            depth,
            emptyWeightG,
            maxWeightG,
            shellColor: requireHexColor(parsed.shellColor, '#374151'),
            material: typeof parsed.material === 'string' ? parsed.material.slice(0, 60) : 'Fabric',
            confidence,
            source: 'ai_estimate',
            pockets,
          },
        });
      }

      if (mode === 'pocket') {
        if (!parsed || typeof parsed !== 'object') {
          throw new Error('Malformed pocket response.');
        }
        const confidence = requireFiniteRange(parsed.confidence ?? 0.65, 'pocket.confidence', 0.05, 1);
        return res.json({
          ok: true,
          mode,
          result: {
            name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 60) : 'Scanned Pocket',
            type: typeof parsed.type === 'string' && ALLOWED_POCKET_TYPES.has(parsed.type) ? parsed.type : 'front',
            width: requireFiniteRange(parsed.width, 'pocket.width', 3, 70),
            height: requireFiniteRange(parsed.height, 'pocket.height', 3, 70),
            depth: requireFiniteRange(parsed.depth, 'pocket.depth', 1.5, 40),
            color: requireHexColor(parsed.color, '#0D9488'),
            accessPriority: Math.round(requireFiniteRange(parsed.accessPriority, 'pocket.accessPriority', 1, 5)),
            description: typeof parsed.description === 'string' ? parsed.description.slice(0, 160) : undefined,
            confidence,
            source: 'ai_estimate',
          },
        });
      }

      // mode === 'items'
      if (!Array.isArray(parsed) || parsed.length === 0) {
        return res.status(422).json({ error: 'No packable items were detected in the image.' });
      }

      const items = parsed.slice(0, 10).map((it: Record<string, unknown>, idx: number) => {
        const fragile = Boolean(it.fragile);
        const compressible = !fragile && Boolean(it.compressible);
        return {
          name: typeof it.name === 'string' && it.name.trim() ? it.name.trim().slice(0, 60) : `Item ${idx + 1}`,
          category:
            typeof it.category === 'string' && ALLOWED_CATEGORIES.has(it.category)
              ? it.category
              : 'gear',
          shape:
            typeof it.shape === 'string' && ALLOWED_ITEM_SHAPES.has(it.shape)
              ? it.shape
              : 'box',
          width: requireFiniteRange(it.width, `item[${idx}].width`, 1, 80),
          height: requireFiniteRange(it.height, `item[${idx}].height`, 0.5, 80),
          depth: requireFiniteRange(it.depth, `item[${idx}].depth`, 0.5, 60),
          weightG: Math.round(requireFiniteRange(it.weightG, `item[${idx}].weightG`, 5, 15000)),
          color: requireHexColor(it.color, '#475569'),
          allowRotation: Boolean(it.allowRotation),
          keepUpright: Boolean(it.keepUpright),
          fragile,
          compressible,
          compressionRatio: compressible
            ? requireFiniteRange(it.compressionRatio ?? 0.2, `item[${idx}].compressionRatio`, 0, 0.35)
            : 0,
          confidence: requireFiniteRange(it.confidence ?? 0.65, `item[${idx}].confidence`, 0.05, 1),
          source: 'ai_estimate',
          notes: typeof it.notes === 'string' ? it.notes.slice(0, 160) : undefined,
        };
      });

      return res.json({ ok: true, mode, result: items });
    } catch (err: unknown) {
      // Detailed diagnostics stay on the server; clients receive sanitized actionable errors
      console.error('[analyze-photo] error:', err);
      const isTimeout = err instanceof Error && err.message === 'MODEL_TIMEOUT';
      const isValidation =
        err instanceof Error &&
        (err.message.startsWith('Invalid measurement') ||
          err.message.startsWith('Out-of-range measurement') ||
          err.message.startsWith('Malformed ') ||
          err.message.includes('did not include any compartments'));

      if (isTimeout) {
        return res.status(504).json({ error: 'Photo analysis timed out. Please try a clearer photo.' });
      }
      if (isValidation) {
        return res.status(422).json({
          error: 'Could not verify realistic dimensions from this photo. Try adding a scale hint or enter dimensions manually.',
        });
      }
      return res.status(502).json({
        error: 'Photo analysis could not be completed right now. Please try again shortly.',
      });
    } finally {
      if (!slotDelegatedToPromise) {
        releaseSlot();
      }
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`PackForm server listening on http://localhost:${port}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
