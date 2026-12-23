import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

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
          offsetX: { type: 'number', description: 'Center X offset in cm from bag center (0 for centered)' },
          offsetY: { type: 'number', description: 'Pocket bottom height from bag floor in cm (>=1)' },
          offsetZ: { type: 'number', description: 'Center Z offset in cm (-back, +front)' },
          color: { type: 'string', description: 'Distinct hex accent color for CAD wireframe' },
          accessPriority: { type: 'number', description: '1=quick outer access, 5=deep main' },
          description: { type: 'string' },
        },
        required: ['name', 'type', 'width', 'height', 'depth', 'offsetX', 'offsetY', 'offsetZ', 'color', 'accessPriority'],
      },
    },
  },
  required: ['name', 'style', 'width', 'height', 'depth', 'emptyWeightG', 'maxWeightG', 'shellColor', 'material', 'pockets'],
};

const pocketSchema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    type: { type: 'string', enum: ['main', 'laptop', 'front', 'side', 'top', 'mesh', 'shoe'] },
    width: { type: 'number', description: 'Estimated interior width in cm' },
    height: { type: 'number', description: 'Estimated interior height in cm' },
    depth: { type: 'number', description: 'Estimated interior depth in cm' },
    color: { type: 'string', description: 'Hex color' },
    accessPriority: { type: 'number', description: '1=quick outer access, 5=deep main' },
    description: { type: 'string' },
  },
  required: ['name', 'type', 'width', 'height', 'depth', 'color', 'accessPriority'],
};

const itemsSchema = {
  type: 'array',
  description: 'One or more distinct packable items detected in the photo',
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Short clear item name' },
      category: {
        type: 'string',
        enum: ['apparel', 'electronics', 'toiletries', 'footwear', 'accessories', 'liquids', 'documents', 'camera', 'gear'],
      },
      shape: { type: 'string', enum: ['box', 'cylinder', 'capsule', 'flat'] },
      width: { type: 'number', description: 'Width in cm (X)' },
      height: { type: 'number', description: 'Height in cm (Y)' },
      depth: { type: 'number', description: 'Depth/thickness in cm (Z)' },
      weightG: { type: 'number', description: 'Estimated weight in grams' },
      color: { type: 'string', description: 'Dominant item color as hex' },
      allowRotation: { type: 'boolean' },
      keepUpright: { type: 'boolean' },
      fragile: { type: 'boolean' },
      compressible: { type: 'boolean' },
      compressionRatio: { type: 'number', description: '0 if rigid, up to 0.3 for soft fabric' },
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
    ],
  },
};

function sanitizeBase64Payload(imageBase64: string, mimeType: string): { data: string; mime: string } {
  const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  let cleanData = imageBase64.trim();
  let cleanMime = mimeType.toLowerCase();

  const match = /^data:([^;]+);base64,(.+)$/.exec(cleanData);
  if (match) {
    cleanMime = match[1].toLowerCase();
    cleanData = match[2];
  }
  if (!allowed.has(cleanMime)) {
    cleanMime = 'image/jpeg';
  }
  return { data: cleanData, mime: cleanMime };
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n * 10) / 10));
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/analyze-photo', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY is not configured in server environment. Add it in Settings > Secrets.',
        });
      }

      const { mode, imageBase64, mimeType = 'image/jpeg', contextHint = '' } = req.body ?? {};
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        return res.status(400).json({ error: 'Missing imageBase64 payload.' });
      }
      if (mode !== 'bag' && mode !== 'pocket' && mode !== 'items') {
        return res.status(400).json({ error: 'Invalid mode. Expected bag, pocket, or items.' });
      }

      const { data, mime } = sanitizeBase64Payload(imageBase64, String(mimeType));
      if (data.length < 100) {
        return res.status(400).json({ error: 'Uploaded image data appears empty or corrupt.' });
      }
      if (data.length > 12_000_000) {
        return res.status(413).json({ error: 'Image is too large. Please upload a smaller image (under 8 MB).' });
      }

      let prompt = '';
      let schema: Record<string, unknown> = itemsSchema;

      if (mode === 'bag') {
        prompt = `Analyze this photo of a bag, backpack, suitcase, or duffel. Estimate realistic physical dimensions in centimeters (cm), empty weight in grams, max carry weight, dominant shell hex color, likely material, and infer its 3 to 5 practical compartments/pockets positioned cleanly relative to the bag interior (origin is bag bottom-center: offsetX left-/right+, offsetY >= 1 from bottom floor, offsetZ back-/front+). Ensure pockets do not drastically overlap each other and fit plausibly around the outer shell dimensions. Optional user note: ${String(contextHint).slice(0, 200)}`;
        schema = bagSchema;
      } else if (mode === 'pocket') {
        prompt = `Analyze this photo of a bag pocket, organizer compartment, sleeve, or pouch. Estimate its interior packing dimensions in centimeters (width X, height Y, depth Z), pick its closest pocket type (main, laptop, front, side, top, mesh, shoe), accessPriority (1=outer quick access, 5=deep main), hex color, and a short usage description. Optional user note: ${String(contextHint).slice(0, 200)}`;
        schema = pocketSchema;
      } else {
        prompt = `Analyze this photo of travel gear / personal item(s). Detect EVERY distinct packable item visible (if it is a flat-lay of multiple items, list each separately up to 10 items). For each item, estimate realistic bounding box dimensions in centimeters (width, height, depth), weight in grams, best 3D primitive shape (box, cylinder, capsule, flat), dominant hex color, and physical packing flags (allowRotation, keepUpright for bottles/liquids, fragile for electronics/glass/camera, compressible and compressionRatio 0..0.3 for clothes/soft pouches). Optional user note: ${String(contextHint).slice(0, 200)}`;
        schema = itemsSchema;
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an industrial design and travel gear measurement expert. Always return realistic, physically accurate metric estimates in centimeters and grams suitable for 3D bin packing CAD simulation.',
        input: [
          {
            type: 'image',
            mime_type: mime,
            data,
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

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(502).json({ error: 'Vision model returned an empty response.' });
      }

      const parsed = JSON.parse(rawText);

      // Light numeric sanitization for safe 3D rendering
      if (mode === 'bag' && parsed && typeof parsed === 'object') {
        parsed.width = clamp(Number(parsed.width), 14, 90);
        parsed.height = clamp(Number(parsed.height), 14, 95);
        parsed.depth = clamp(Number(parsed.depth), 8, 45);
        parsed.emptyWeightG = Math.round(clamp(Number(parsed.emptyWeightG), 150, 8000));
        parsed.maxWeightG = Math.round(clamp(Number(parsed.maxWeightG), 2000, 35000));
        if (Array.isArray(parsed.pockets)) {
          parsed.pockets = parsed.pockets.slice(0, 8).map((p: Record<string, unknown>) => ({
            ...p,
            width: clamp(Number(p.width), 4, parsed.width),
            height: clamp(Number(p.height), 4, parsed.height),
            depth: clamp(Number(p.depth), 2, parsed.depth),
            offsetX: clamp(Number(p.offsetX), -parsed.width * 0.7, parsed.width * 0.7),
            offsetY: clamp(Number(p.offsetY), 0.5, parsed.height - 4),
            offsetZ: clamp(Number(p.offsetZ), -parsed.depth * 0.8, parsed.depth * 0.8),
            accessPriority: Math.round(clamp(Number(p.accessPriority), 1, 5)),
          }));
        }
      } else if (mode === 'pocket' && parsed && typeof parsed === 'object') {
        parsed.width = clamp(Number(parsed.width), 4, 60);
        parsed.height = clamp(Number(parsed.height), 4, 60);
        parsed.depth = clamp(Number(parsed.depth), 2, 35);
        parsed.accessPriority = Math.round(clamp(Number(parsed.accessPriority), 1, 5));
      } else if (mode === 'items' && Array.isArray(parsed)) {
        for (const it of parsed) {
          it.width = clamp(Number(it.width), 2, 60);
          it.height = clamp(Number(it.height), 1.5, 60);
          it.depth = clamp(Number(it.depth), 0.8, 40);
          it.weightG = Math.round(clamp(Number(it.weightG), 10, 12000));
          it.compressionRatio = clamp(Number(it.compressionRatio ?? 0), 0, 0.35);
        }
      }

      return res.json({ ok: true, mode, result: parsed });
    } catch (err: unknown) {
      console.error('[analyze-photo] error:', err);
      const message =
        err instanceof Error ? err.message : 'Unexpected server error during photo analysis.';
      return res.status(500).json({ error: message });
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
