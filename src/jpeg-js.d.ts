// jpeg-js ships no types (MIT, https://github.com/eugeneware/jpeg-js): only the decode path RAISE uses.
declare module 'jpeg-js' {
  export interface JpegDecodeOptions {
    useTArray?: boolean;
    formatAsRGBA?: boolean;
    tolerantDecoding?: boolean;
    maxResolutionInMP?: number;
    maxMemoryUsageInMB?: number;
    colorTransform?: number;
  }
  export interface JpegImage { width: number; height: number; data: Uint8Array; exifBuffer?: Uint8Array }
  export function decode(data: Uint8Array | ArrayBuffer | number[], opts?: JpegDecodeOptions): JpegImage;
  export function encode(rawImageData: { data: Uint8Array | number[]; width: number; height: number }, quality?: number): { data: Uint8Array; width: number; height: number };
}
