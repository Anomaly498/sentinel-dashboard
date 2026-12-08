export class ServiceError extends Error {
  constructor(message, { code = 'SERVICE_ERROR', stage, requestId, httpStatus, cause } = {}) {
    super(message, { cause }); this.name = 'ServiceError'; Object.assign(this, { code, stage, requestId, httpStatus });
  }
}
export function isCancellation(error) { return error?.name === 'AbortError' || error?.code === 'SERVER_CANCELLED'; }
export function throwIfAborted(signal) { if (signal?.aborted) throw new DOMException('Operation cancelled locally. Server work may continue.', 'AbortError'); }
export function errorDetails(error) { return { message: typeof error?.message === 'string' ? error.message : 'The operation failed.', code: error.code || (error.name === 'AbortError' ? 'CANCELLED' : 'CLIENT_ERROR'), requestId: typeof error?.requestId === 'string' ? error.requestId : null }; }
export function abortableDelay(ms, signal) {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const done = () => { signal?.removeEventListener('abort', cancel); resolve(); };
    const timer = setTimeout(done, ms);
    const cancel = () => { clearTimeout(timer); signal.removeEventListener('abort', cancel); reject(new DOMException('Operation cancelled locally. Server work may continue.', 'AbortError')); };
    signal?.addEventListener('abort', cancel, { once: true });
  });
}
