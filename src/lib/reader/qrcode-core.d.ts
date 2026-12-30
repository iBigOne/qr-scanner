/** The QR encoder's table of error correction blocks, which the reader's repair step reuses. */
declare module 'qrcode/lib/core/error-correction-code' {
  import type { ErrorCorrectionLevel } from 'qrcode';

  /** Number of error correction blocks. */
  export function getBlocksCount(version: number, level: ErrorCorrectionLevel): number;
  /** Number of error correction codewords, all blocks together. */
  export function getTotalCodewordsCount(version: number, level: ErrorCorrectionLevel): number;
}

/** The encoder's Reed-Solomon encoder, which the tests check the reader's decoder against. */
declare module 'qrcode/lib/core/reed-solomon-encoder' {
  export default class ReedSolomonEncoder {
    constructor(degree: number);
    /** The error correction bytes for `data`. */
    encode(data: Uint8Array): Uint8Array;
  }
}
