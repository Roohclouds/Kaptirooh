declare module 'mux.js' {
  export namespace mp4 {
    export interface TransmuxedSegment {
      initSegment?: Uint8Array;
      data?: Uint8Array;
      type?: string;
    }

    export class Transmuxer {
      constructor(options?: { keepOriginalTimestamps?: boolean; remux?: boolean });
      on(event: 'data', listener: (segment: TransmuxedSegment) => void): void;
      on(event: 'done', listener: () => void): void;
      push(bytes: Uint8Array): void;
      flush(): void;
      dispose?(): void;
    }
  }

  const muxjs: {
    mp4: typeof mp4;
  };
  export default muxjs;
}
