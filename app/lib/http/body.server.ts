import "server-only";

export class BodyTooLargeError extends SyntaxError {
  constructor() {
    super("HTTP body exceeds the configured limit.");
  }
}

export async function readBoundedUtf8(
  message: Pick<Request | Response, "body" | "headers">,
  maximumBytes: number,
  signal: AbortSignal,
) {
  if (!message.body) throw new SyntaxError("Missing HTTP body.");
  if (Number(message.headers.get("content-length")) > maximumBytes) {
    void message.body.cancel().catch(() => {});
    throw new BodyTooLargeError();
  }

  const reader = message.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  let bytes = 0;
  let payload = "";

  try {
    signal.throwIfAborted();
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) return payload + decoder.decode();
      bytes += value.byteLength;
      if (bytes > maximumBytes) throw new BodyTooLargeError();
      payload += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    cancel();
    if (error instanceof TypeError && "code" in error && error.code === "ERR_ENCODING_INVALID_ENCODED_DATA") {
      throw new SyntaxError("Invalid UTF-8 HTTP body.");
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
