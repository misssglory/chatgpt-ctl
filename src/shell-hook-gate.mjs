// A shell FIFO head must not start while the hook workflow is unsettled.
export async function waitForShellHook({check, valid, signal, pause = () => new Promise(resolve => setTimeout(resolve, 350))}) {
  for (;;) {
    if (signal?.aborted) throw new Error('Queued execution cancelled');
    if (!valid()) throw new Error('Shell or conversation changed before queued execution');
    const reason = await check();
    if (signal?.aborted) throw new Error('Queued execution cancelled');
    if (!valid()) throw new Error('Shell or conversation changed before queued execution');
    if (!reason) return;
    await pause();
  }
}
