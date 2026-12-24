import "server-only";
import { SessionFailure } from "./store";

/**
 * Reads a request body without ever buffering more than `max` bytes. A body
 * can only be read once: keep the result when a request may be sent again.
 */
export async function readBodyLimited(
  request: Request,
  max: number,
  { optional = false } = {},
): Promise<Buffer> {
  if (Number(request.headers.get("content-length") ?? 0) > max)
    throw new SessionFailure(413);
  const reader = request.body?.getReader();
  if (!reader) {
    if (optional) return Buffer.alloc(0);
    throw new SessionFailure(400);
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    length += value.byteLength;
    if (length > max) {
      await reader.cancel();
      throw new SessionFailure(413);
    }
    chunks.push(value);
  }
}
