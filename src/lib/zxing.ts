/**
 * QR and barcode decoding, entirely in the browser.
 *
 * Uses zxing-wasm (ZXing-C++ compiled to WebAssembly). The library would
 * normally fetch its .wasm file from a public CDN; here it is served by this
 * app from /vendor (copied there by scripts/copy-zxing-wasm.mjs), so decoding
 * makes no request to any third party. Images are passed in as pixel data and
 * never leave the page.
 */

import type { ReaderOptions, ReadResult } from 'zxing-wasm/reader';

export type DecodableFormat =
  | 'QRCode'
  | 'MicroQRCode'
  | 'DataMatrix'
  | 'Aztec'
  | 'PDF417'
  | 'Code128'
  | 'Code39'
  | 'Code93'
  | 'EAN13'
  | 'EAN8'
  | 'UPCA'
  | 'UPCE'
  | 'ITF';

/**
 * What the camera looks for: QR codes and the barcodes found on labels,
 * packaging and equipment. Codabar and DataBar are left out; they are rare
 * here and the likeliest to be "read" from a pattern that is not a code.
 */
export const CAMERA_FORMATS: DecodableFormat[] = [
  'QRCode',
  'MicroQRCode',
  'DataMatrix',
  'Aztec',
  'PDF417',
  'Code128',
  'Code39',
  'Code93',
  'EAN13',
  'EAN8',
  'UPCA',
  'UPCE',
  'ITF',
];

const FORMAT_NAMES: Record<string, string> = {
  QRCode: 'QR code',
  MicroQRCode: 'Micro QR code',
  RMQRCode: 'rMQR code',
  DataMatrix: 'Data Matrix',
  Code128: 'Code 128',
  Code39: 'Code 39',
  Code93: 'Code 93',
  EAN13: 'EAN-13',
  EAN8: 'EAN-8',
  UPCA: 'UPC-A',
  UPCE: 'UPC-E',
};

/** A decoder format ("EAN13", "EAN-13") as people write it ("EAN-13"). */
export function formatName(format: string): string {
  return FORMAT_NAMES[format.replace(/[^A-Za-z0-9]/g, '')] ?? format;
}

export type DecodedSymbol = {
  format: string;
  /** Text as the decoder rendered it (character set guessed or from ECI). */
  text: string;
  /** Payload bytes exactly as stored in the symbol, before any character-set conversion. */
  bytes: Uint8Array;
  hasECI: boolean;
  ecLevel: string;
  version: string;
  isMirrored: boolean;
  isInverted: boolean;
  contentType: string;
  /** Corner positions in image pixels. */
  position: { topLeft: Pt; topRight: Pt; bottomRight: Pt; bottomLeft: Pt };
};

type Pt = { x: number; y: number };

export const WASM_PATH = '/vendor/zxing_reader.wasm';

let readerModule: Promise<typeof import('zxing-wasm/reader')> | null = null;

function loadReader() {
  if (!readerModule) {
    readerModule = import('zxing-wasm/reader').then((mod) => {
      mod.prepareZXingModule({
        overrides: {
          locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? WASM_PATH : prefix + path),
        },
      });
      return mod;
    });
  }
  return readerModule;
}

export function normalize(r: ReadResult): DecodedSymbol {
  return {
    format: r.format,
    text: r.text,
    bytes: new Uint8Array(r.bytes),
    hasECI: r.hasECI,
    ecLevel: r.ecLevel,
    version: r.version,
    isMirrored: r.isMirrored,
    isInverted: r.isInverted,
    contentType: String(r.contentType),
    position: r.position,
  };
}

export type PixelImage = ImageData | { data: Uint8ClampedArray; width: number; height: number };

export type DecodeOptions = {
  formats?: DecodableFormat[];
  maxSymbols?: number;
  tryHarder?: boolean;
  /** The image is just the code and its margin, upright (faster, stricter). */
  pure?: boolean;
  /** How pixels are split into dark and light. */
  binarizer?: 'LocalAverage' | 'GlobalHistogram';
  /** Smooths away specks before looking for codes. */
  denoise?: boolean;
  /** Tries rotated copies too; QR codes are found at any angle without it. */
  rotate?: boolean;
  /** Skips the rotated, inverted and downscaled retries, for clean upright drawings. */
  quick?: boolean;
};

export function readerOptions(options: DecodeOptions = {}): ReaderOptions {
  return {
    formats: options.formats ?? ['QRCode'],
    maxNumberOfSymbols: options.maxSymbols ?? 16,
    tryHarder: options.tryHarder ?? true,
    tryInvert: !options.quick,
    tryRotate: options.rotate ?? !options.quick,
    tryDownscale: !options.quick,
    tryDenoise: options.denoise ?? false,
    binarizer: options.binarizer ?? 'LocalAverage',
    isPure: options.pure ?? false,
  };
}

export async function decodeImageData(image: PixelImage, options: DecodeOptions = {}): Promise<DecodedSymbol[]> {
  const { readBarcodes } = await loadReader();
  const results = await readBarcodes(image as ImageData, readerOptions(options));
  return results.filter((r) => r.isValid).map(normalize);
}

/** Starts loading the decoder early, so the first decode is quick. */
export function preloadDecoder(): void {
  void loadReader();
}
