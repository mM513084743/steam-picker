// Some transports signal cancellation but never settle a pending body read.
// Stop the transport and independently release the caller, including on timeout.
export async function withRequestDeadline<T>(
  timeoutMs: number, owner: AbortSignal | undefined, request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  owner?.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timeout = setTimeout(() => controller.abort(new DOMException('请求超时','TimeoutError')), timeoutMs);
  owner?.addEventListener('abort', cancel, {once:true});
  const {signal} = controller;
  const stopped = new Promise<never>((_,reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once:true});
  });
  try {
    return await Promise.race([stopped, request(signal)]);
  } finally {
    clearTimeout(timeout);
    owner?.removeEventListener('abort', cancel);
  }
}
