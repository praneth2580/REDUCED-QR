/** Original format: Huffman payload, spare cells filled with repeated copies. */
export const V1_VERSION = 1;
/** Same payload, protected by Reed-Solomon error correction (see ecc.ts). */
export const V2_VERSION = 2;
export const SUPPORTED_VERSIONS = [V1_VERSION, V2_VERSION];
export const VERSION_BITS = 8;
export const GRID_SIZE_BITS = 8;
export const HEADER_LENGTH_BITS = 16;
export const PAYLOAD_LENGTH_BITS = 32;
