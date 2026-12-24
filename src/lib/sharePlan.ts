import type {
  BagSpec,
  GearItem,
  PackingStrategy,
  PlacedItem,
  TripDuration,
} from '../types/packing.ts';
import { parseWorkspaceSnapshot, type ParsedWorkspace } from './workspaceStorage.ts';

export interface ShareableTripPayload {
  v: 1;
  savedAt: string;
  tripDuration?: TripDuration;
  strategy: PackingStrategy;
  applyCompression: boolean;
  bag: BagSpec;
  items: GearItem[];
  placements: PlacedItem[];
  unpackedInstanceIds: string[];
  secondaryBag?: {
    bag: BagSpec;
    placements: PlacedItem[];
    unpackedInstanceIds: string[];
    strategy: PackingStrategy;
    applyCompression: boolean;
  };
  packedChecklistIds?: string[];
}

function stripPhotosFromBag(bag: BagSpec): BagSpec {
  return {
    ...bag,
    photoUrl: undefined,
    pockets: bag.pockets.map((p) => ({ ...p, photoUrl: undefined })),
  };
}

function stripPhotosFromItems(items: GearItem[]): GearItem[] {
  return items.map((it) => ({ ...it, photoUrl: undefined }));
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressUtf8(text: string): Promise<{ compressed: boolean; bytes: Uint8Array }> {
  const raw = new TextEncoder().encode(text);
  if (typeof CompressionStream === 'undefined') {
    return { compressed: false, bytes: raw };
  }
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    await writer.write(raw);
    await writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    const out = new Uint8Array(buf);
    if (out.length < raw.length) {
      return { compressed: true, bytes: out };
    }
    return { compressed: false, bytes: raw };
  } catch {
    return { compressed: false, bytes: raw };
  }
}

async function decompressUtf8(bytes: Uint8Array, compressed: boolean): Promise<string> {
  if (!compressed) {
    return new TextDecoder().decode(bytes);
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser cannot decompress shared link');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  await writer.write(copy);
  await writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new TextDecoder().decode(buf);
}

export interface EncodedShareResult {
  url: string;
  hash: string;
  charLength: number;
  qrSafe: boolean;
}

export const QR_MAX_SAFE_CHARS = 2200;

export async function encodeSharePlanUrl(payload: ShareableTripPayload): Promise<EncodedShareResult> {
  const lean: ShareableTripPayload = {
    ...payload,
    bag: stripPhotosFromBag(payload.bag),
    items: stripPhotosFromItems(payload.items),
    secondaryBag: payload.secondaryBag
      ? {
          ...payload.secondaryBag,
          bag: stripPhotosFromBag(payload.secondaryBag.bag),
        }
      : undefined,
  };
  const json = JSON.stringify(lean);
  const { compressed, bytes } = await compressUtf8(json);
  const prefix = compressed ? 'z1.' : 'r1.';
  const hash = `#plan=${prefix}${bytesToBase64Url(bytes)}`;
  const base =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}${window.location.search}`
      : 'https://packform.app/';
  const url = `${base}${hash}`;
  return {
    url,
    hash,
    charLength: url.length,
    qrSafe: url.length <= QR_MAX_SAFE_CHARS,
  };
}

export type DecodedSharedPlan = ParsedWorkspace;

export async function decodeSharePlanHash(hash: string): Promise<DecodedSharedPlan | null> {
  if (!hash.startsWith('#plan=')) return null;
  const body = hash.slice('#plan='.length).trim();
  if (!body) return null;

  let compressed = false;
  let encoded = body;
  if (body.startsWith('z1.')) {
    compressed = true;
    encoded = body.slice(3);
  } else if (body.startsWith('r1.')) {
    compressed = false;
    encoded = body.slice(3);
  }

  try {
    const bytes = base64UrlToBytes(encoded);
    const json = await decompressUtf8(bytes, compressed);
    return parseWorkspaceSnapshot(json);
  } catch {
    return null;
  }
}
