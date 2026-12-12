declare module 'heic-decode' {
  export interface HeicDecodeResult {
    width: number;
    height: number;
    data: Uint8Array | Uint8ClampedArray;
  }
  function decode(options: { buffer: Buffer | Uint8Array }): Promise<HeicDecodeResult>;
  export default decode;
}

declare module 'ffprobe-static' {
  const ffprobe: { path: string };
  export default ffprobe;
}
