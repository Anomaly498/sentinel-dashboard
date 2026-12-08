import { ServiceError, throwIfAborted } from './errors.js';

// Explicitly configured API prefix. No credential is embedded in the public bundle.
export function createHttpClient({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = 120000, credentials = 'omit' }) {
  const base = new URL(baseUrl, globalThis.location?.origin || 'http://localhost');
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error('Use an HTTP(S) API base URL without credentials, query or fragment.');
  base.pathname = base.pathname.replace(/\/$/, '') + '/';
  const urlFor = path => {
    if (typeof path !== 'string' || !path || path.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(path) || path.includes('\\')) throw new ServiceError('The API returned an unsafe artifact path.', { code: 'INVALID_RESPONSE' });
    const url = new URL(path, base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname) || url.hash) throw new ServiceError('The API returned an artifact outside the configured API prefix.', { code: 'INVALID_RESPONSE' });
    return url.href;
  };
  return async function request(path, { method = 'GET', body, signal, stage, binary = false, idempotencyKey } = {}) {
    throwIfAborted(signal);
    const controller = new AbortController(); let timedOut = false;
    const cancel = () => controller.abort(); signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
      const headers = { Accept: binary ? 'image/tiff, application/octet-stream' : 'application/json' };
      if (body && !multipart) headers['Content-Type'] = 'application/json';
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
      const response = await fetchImpl(urlFor(path), { method, body: body ? multipart ? body : JSON.stringify(body) : undefined, headers, credentials, redirect: 'error', signal: controller.signal });
      const requestId = response.headers.get('X-Request-ID');
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        throw new ServiceError(detail?.error?.message || `The service returned HTTP ${response.status}.`, { code: detail?.error?.code || 'HTTP_ERROR', requestId: detail?.error?.requestId || requestId, httpStatus: response.status, stage });
      }
      if (binary) {
        const blob = await response.blob();
        if (!blob.size) throw new ServiceError('The service returned an empty raster artifact.', { code: 'INVALID_ARTIFACT', stage, requestId });
        return blob;
      }
      try { return await response.json(); } catch { throw new ServiceError('Expected a JSON service response.', { code: 'INVALID_RESPONSE', stage, requestId }); }
    } catch (error) {
      if (signal?.aborted) throw new DOMException('Operation cancelled locally. Server work may continue.', 'AbortError');
      if (timedOut) throw new ServiceError('The service request timed out. Check the backend before retrying; server work may continue.', { code: 'TIMEOUT', stage, cause: error });
      if (error instanceof ServiceError) throw error;
      throw new ServiceError('Cannot reach the Python service. Check the API URL, connectivity and CORS configuration.', { code: 'NETWORK_ERROR', stage, cause: error });
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
  };
}
