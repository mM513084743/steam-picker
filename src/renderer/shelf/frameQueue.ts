type FrameContext = Pick<WebGL2RenderingContext, 'fenceSync' | 'clientWaitSync' | 'deleteSync' |
  'SYNC_GPU_COMMANDS_COMPLETE' | 'TIMEOUT_EXPIRED' | 'WAIT_FAILED'>;

// Detaching the iframe can block on outstanding GPU work, even after the
// fallback timer fires. Start with one frame. Only pipeline a few updates
// when the GPU has demonstrated it can finish a frame in under 100 ms.
export function createShelfFrameQueue(gl: FrameContext, draw: (seconds: number) => (() => void) | undefined) {
  const pending: { fence: WebGLSync; ms: number; complete?: () => void }[] = [];
  let limit = 1;

  function update(ms: number) {
    while (pending.length) {
      const first = pending[0];
      const slow = ms - first.ms >= 100;
      if (slow) limit = 1;
      const status = gl.clientWaitSync(first.fence, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) break;
      pending.shift();
      gl.deleteSync(first.fence);
      if (status === gl.WAIT_FAILED) throw new Error('Shelf frame check failed');
      if (!slow) limit = 3;
      first.complete?.();
    }
    if (pending.length >= limit) return false;

    // A draw can submit the target view before the GPU has finished it.
    const complete = draw(ms / 1000);
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) throw new Error('Shelf frame fence unavailable');
    pending.push({ fence, ms, complete });
    return true;
  }

  function dispose() {
    for (const frame of pending) gl.deleteSync(frame.fence);
    pending.length = 0;
  }

  return { update, dispose };
}
