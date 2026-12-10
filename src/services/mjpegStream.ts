const MAX_PART_HEADER_BYTES = 1024;
const MAX_FRAME_BYTES = 2 * 1024 * 1024;

export async function readMjpegFrames(
  body: ReadableStream<Uint8Array>,
  onFrame: (frame: Uint8Array<ArrayBuffer>) => void,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let remaining = new Uint8Array(0);
  let frameLength: number | undefined;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      const bytes = new Uint8Array(remaining.length + value.length);
      bytes.set(remaining);
      bytes.set(value, remaining.length);
      let offset = 0;

      while (offset < bytes.length) {
        if (frameLength === undefined) {
          const header = decoder.decode(bytes.subarray(offset, offset + MAX_PART_HEADER_BYTES));
          const headerEnd = header.indexOf('\r\n\r\n');
          if (headerEnd === -1) {
            if (header.length >= MAX_PART_HEADER_BYTES) throw new Error('Invalid MJPEG part header');
            break;
          }
          const lengthHeader = /(?:^|\r\n)Content-Length:\s*(\d+)\s*$/im.exec(header.slice(0, headerEnd));
          frameLength = Number(lengthHeader?.[1]);
          if (!Number.isSafeInteger(frameLength) || frameLength < 1 || frameLength > MAX_FRAME_BYTES) {
            throw new Error('Invalid MJPEG frame length');
          }
          offset += headerEnd + 4;
        }

        if (bytes.length - offset < frameLength) break;
        onFrame(bytes.slice(offset, offset + frameLength));
        offset += frameLength;
        frameLength = undefined;
      }

      remaining = bytes.slice(offset);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
