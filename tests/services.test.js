import test from 'node:test';
import assert from 'node:assert/strict';
import { writeArrayBuffer } from 'geotiff';
import { CHECKPOINT, OPTICAL_BANDS } from '../src/optical.js';
import { createHttpClient } from '../src/services/http.js';
import { createPythonBackend, reportedProgress } from '../src/services/pythonBackend.js';
import { localInputService } from '../src/services/localInputs.js';
import { prepareGeoTiffExport } from '../src/services/exportService.js';
import { initialWorkflow, updateWorkflow } from '../src/workflow.js';

// Synthetic fixtures belong only in tests; never exposed as live predictions.
const canonical = [...OPTICAL_BANDS];
const clientSceneId = 'browser-scene', sceneId = 'server-scene', runId = 'server-run';
const identity = { checkpoint: CHECKPOINT, clientSceneId, sceneId };
function file(bands = 13, x = 500000) {
  return new File([writeArrayBuffer(Array(2 * 2 * bands).fill(42), { width: 2, height: 2, SamplesPerPixel: [bands], BitsPerSample: Array(bands).fill(8), SampleFormat: Array(bands).fill(1), GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: 32629, ModelPixelScale: [10, 10, 0], ModelTiepoint: [0, 0, 0, x, 4500000, 0] })], 'output.tif', { type: 'image/tiff' });
}
const files = () => OPTICAL_BANDS.map(band => new File([file(1)], `${band}.tif`));
const artifact = change => ({ id: 'artifact', runId, filename: 'reconstructed.tif', downloadPath: 'v1/artifacts/artifact/download', width: 2, height: 2, bands: 13, crs: 'EPSG:32629', bandOrder: canonical, ...change });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
function job(stage, change = {}) {
  return { ...identity, jobId: `${stage}-job`, stage, status: 'succeeded', result: stage === 'validation' ? { valid: true } : stage === 'preprocessing' ? { preprocessingId: 'preprocessed-id', bandOrder: canonical } : { runId, artifact: artifact() }, ...change };
}
function fixture({ replies = {}, dataFile = file(), wait = async () => {} } = {}) {
  const calls = [], events = [];
  const fetchImpl = async (url, options) => {
    const path = new URL(url).pathname.replace('/api/', ''); calls.push({ path, ...options });
    if (replies[path]) return replies[path](options);
    if (path === 'v1/scenes') return json({ ...identity, status: 'succeeded', bandOrder: canonical });
    if (path.endsWith('/validation')) return json(job('validation'));
    if (path.endsWith('/preprocessing')) return json(job('preprocessing'));
    if (path === 'v1/reconstructions') return json(job('inference'));
    if (path.endsWith('/exports')) return json(job('export'));
    if (path === 'v1/artifacts/artifact/download') return new Response(dataFile);
    throw new Error(`Unexpected test request ${path}`);
  };
  const service = createPythonBackend({ baseUrl: 'https://python.test/api/', fetchImpl, wait });
  return { service, calls, events, run: (change = {}) => service.reconstruct({ checkpoint: CHECKPOINT, sceneId: clientSceneId, files: files(), onStage: event => events.push(event), ...change }) };
}

test('HTTP adapter sends all 13 original files, excluding reference and mask; routes dependencies in order', async () => {
  const f = fixture(); const originals = files(); const result = await f.run({ files: originals });
  const body = f.calls[0].body;
  assert.ok(body instanceof FormData); assert.deepEqual([...body.keys()], ['manifest', ...OPTICAL_BANDS.map(b => `band_${b}`)]);
  assert.deepEqual(JSON.parse(body.get('manifest')), { checkpoint: CHECKPOINT, clientSceneId, bandOrder: canonical });
  for (const [i, band] of OPTICAL_BANDS.entries()) { const sent = body.get(`band_${band}`); assert.equal(sent.name, originals[i].name); assert.deepEqual(new Uint8Array(await sent.arrayBuffer()), new Uint8Array(await originals[i].arrayBuffer())); }
  assert.deepEqual(f.calls.map(x => x.path), ['v1/scenes', 'v1/scenes/server-scene/validation', 'v1/scenes/server-scene/preprocessing', 'v1/reconstructions', 'v1/artifacts/artifact/download']);
  assert.deepEqual(JSON.parse(f.calls[3].body), { ...identity, preprocessingId: 'preprocessed-id' });
  assert.equal(f.calls[0].headers['Content-Type'], undefined); assert.equal(f.calls[0].credentials, 'omit');
  assert.ok(f.calls.slice(0, 4).every(x => x.headers['Idempotency-Key']));
  assert.equal(result.status, 'succeeded'); assert.equal(result.sceneId, clientSceneId); assert.equal(result.backendSceneId, sceneId); assert.equal(result.runId, runId); assert.equal(result.file.size, file().size);
  assert.ok(f.events.every(e => e.progress === null));
});
test('real queued/running job responses are polled; counters are rendered only if reported', async () => {
  let count = 0;
  const f = fixture({ replies: {
    'v1/scenes/server-scene/preprocessing': () => json(job('preprocessing', { status: 'pending', result: undefined })),
    'v1/jobs/preprocessing-job': () => json(job('preprocessing', ++count === 1 ? { status: 'running', progress: { completed: 2, total: 8, unit: 'tiles' }, result: undefined } : {}))
  } });
  await f.run(); assert.equal(count, 2);
  assert.ok(f.events.some(e => e.status === 'pending'));
  assert.deepEqual(f.events.find(e => e.progress)?.progress, { completed: 2, total: 8, unit: 'tiles' });
});
test('failed validation stops preprocessing, inference and artifacts and retains service error', async () => {
  const f = fixture({ replies: { 'v1/scenes/server-scene/validation': () => json(job('validation', { status: 'failed', error: { code: 'INVALID_GRID', message: 'Band grid mismatch', requestId: 'request-17' } })) } });
  await assert.rejects(f.run(), error => error.code === 'INVALID_GRID' && error.requestId === 'request-17');
  assert.equal(f.calls.length, 2); assert.equal(f.events.at(-1).stage, 'validation'); assert.equal(f.events.at(-1).status, 'failed');
});
test('preprocessing failure never submits inference', async () => {
  const f = fixture({ replies: { 'v1/scenes/server-scene/preprocessing': () => json({ error: { code: 'MODEL_PREPROCESSING', message: 'Calibration missing' } }, 422) } });
  await assert.rejects(f.run(), /Calibration missing/); assert.equal(f.calls.length, 3); assert.equal(f.events.at(-1).stage, 'preprocessing');
});
test('wrong checkpoint, scene or band-order receipts cannot authorize dependent stages', async () => {
  for (const change of [{ checkpoint: 'another.h5' }, { clientSceneId: 'other' }, { sceneId: '' }, { bandOrder: canonical.toReversed() }, { status: 'pending' }]) {
    const f = fixture({ replies: { 'v1/scenes': () => json({ ...identity, status: 'succeeded', bandOrder: canonical, ...change }) } });
    await assert.rejects(f.run()); assert.equal(f.calls.length, 1); assert.equal(f.events.at(-1).status, 'failed');
  }
});
test('mismatched job identity, stage, ID or invalid state is rejected', async () => {
  for (const change of [{ sceneId: 'wrong' }, { clientSceneId: 'wrong' }, { stage: 'inference' }, { jobId: '' }, { status: 'finished' }]) {
    const f = fixture({ replies: { 'v1/scenes/server-scene/validation': () => json(job('validation', change)) } });
    await assert.rejects(f.run()); assert.equal(f.calls.length, 2);
  }
});
test('polling rejects an unexpected job ID and server cancellation stays a failure/cancellation response', async () => {
  const f = fixture({ replies: { 'v1/scenes/server-scene/validation': () => json(job('validation', { status: 'pending' })), 'v1/jobs/validation-job': () => json(job('validation', { jobId: 'other' })) } });
  await assert.rejects(f.run(), /mismatched job/);
  const cancelled = fixture({ replies: { 'v1/scenes/server-scene/validation': () => json(job('validation', { status: 'cancelled' })) } });
  await assert.rejects(cancelled.run(), e => e.code === 'SERVER_CANCELLED'); assert.equal(cancelled.events.at(-1).status, 'cancelled');
});
test('missing preprocessing/inference receipts do not create success artifacts', async () => {
  for (const [path, data] of [['v1/scenes/server-scene/validation', job('validation', { result: {} })], ['v1/scenes/server-scene/preprocessing', job('preprocessing', { result: {} })], ['v1/reconstructions', job('inference', { result: {} })]]) {
    const f = fixture({ replies: { [path]: () => json(data) } }); await assert.rejects(f.run());
    assert.ok(f.calls.every(call => !call.path.includes('artifacts')));
  }
});
test('artifact metadata, band order and run identity must be valid', async () => {
  for (const change of [{ runId: 'wrong-run' }, { bands: 3 }, { bandOrder: canonical.toReversed() }, { width: 0 }, { crs: '' }, { filename: 'poster.png' }]) {
    const f = fixture({ replies: { 'v1/reconstructions': () => json(job('inference', { result: { runId, artifact: artifact(change) } })) } });
    await assert.rejects(f.run()); assert.equal(f.calls.length, 4);
  }
});
test('actual corrupt/RGB/unreferenced/wrong-dimension output bytes cannot become a reconstruction', async () => {
  const unreferenced = new File([writeArrayBuffer(Array(52).fill(1), { width: 2, height: 2, SamplesPerPixel: [13] })], 'output.tif');
  for (const dataFile of [new File(['not-tiff'], 'output.tif'), file(3), unreferenced]) await assert.rejects(fixture({ dataFile }).run());
  const f = fixture({ replies: { 'v1/reconstructions': () => json(job('inference', { result: { runId, artifact: artifact({ width: 3 }) } })) } });
  await assert.rejects(f.run(), /do not match/);
});
test('unsafe artifact URLs never receive a fetch or credentials', async () => {
  for (const downloadPath of ['https://other.test/file.tif', '//other.test/f', '/outside/file', '../outside', 'v1/../../outside', 'v1\\file']) {
    const f = fixture({ replies: { 'v1/reconstructions': () => json(job('inference', { result: { runId, artifact: artifact({ downloadPath }) } })) } });
    await assert.rejects(f.run()); assert.equal(f.calls.length, 4);
  }
});
test('pre-aborted and mid-job cancellation return no reconstruction and stop downstream calls', async () => {
  const controller = new AbortController(); controller.abort(); const f = fixture();
  await assert.rejects(f.run({ signal: controller.signal }), e => e.name === 'AbortError'); assert.equal(f.calls.length, 0);
  const c = new AbortController(); const g = fixture({ replies: { 'v1/scenes/server-scene/preprocessing': () => { c.abort(); return json(job('preprocessing')); } } });
  await assert.rejects(g.run({ signal: c.signal }), e => e.name === 'AbortError'); assert.equal(g.calls.length, 3);
});
test('bounded job waiting yields an unknown-final-status error without submitting later stages', async () => {
  const f = fixture({ replies: { 'v1/scenes/server-scene/validation': () => json(job('validation', { status: 'pending' })) } });
  // Separate adapter to use a zero wait budget, not a fake UI progress clock.
  const service = createPythonBackend({ baseUrl: 'https://python.test/api/', fetchImpl: async (url, opts) => { f.calls.push(url); return json(url.endsWith('/scenes') ? { ...identity, status: 'succeeded', bandOrder: canonical } : job('validation', { status: 'pending' })); }, jobTimeoutMs: 0 });
  await assert.rejects(service.reconstruct({ checkpoint: CHECKPOINT, sceneId: clientSceneId, files: files() }), e => e.code === 'JOB_TIMEOUT');
  assert.equal(f.calls.length, 2);
});
test('invalid progress cannot fabricate percentages, including NaN, overshoot or absent units', () => {
  for (const value of [null, { completed: 1, total: 0, unit: 'tiles' }, { completed: 4, total: 3, unit: 'tiles' }, { completed: NaN, total: 3, unit: 'tiles' }, { completed: 1, total: 3 }]) assert.equal(reportedProgress(value), null);
  let state = initialWorkflow(false); assert.equal(state.inference.status, 'unavailable'); assert.equal(state.inference.progress, null);
  state = updateWorkflow(state, { stage: 'upload', status: 'running', progress: { completed: 4, total: 3, unit: 'files' } }); assert.equal(state.upload.progress, null); assert.equal(state.inference.status, 'unavailable');
  assert.equal(updateWorkflow(state, { stage: 'fake', status: 'succeeded' }), state);
});
test('HTTP errors, invalid JSON, network failure and empty binaries remain distinguishable', async () => {
  const cases = [[async () => json({ error: { code: 'FORBIDDEN', message: 'Denied', requestId: 'r1' } }, 403), 'FORBIDDEN'], [async () => new Response('html'), 'INVALID_RESPONSE'], [async () => { throw Error('offline'); }, 'NETWORK_ERROR'], [async () => new Response(''), 'INVALID_ARTIFACT']];
  for (const [fetchImpl, code] of cases) {
    const request = createHttpClient({ baseUrl: 'https://python.test/api/', fetchImpl });
    await assert.rejects(request('v1/test', { binary: code === 'INVALID_ARTIFACT' }), error => error.code === code);
  }
});
test('HTTP timeout and user abort have distinct states and no automatic mutation retry', async () => {
  let calls = 0;
  const fetchImpl = (url, options) => { calls++; return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))); };
  const request = createHttpClient({ baseUrl: 'https://python.test/api/', fetchImpl, timeoutMs: 5 });
  await assert.rejects(request('v1/test', { method: 'POST', body: {} }), e => e.code === 'TIMEOUT'); assert.equal(calls, 1);
  const c = new AbortController(); const pending = request('v1/test', { signal: c.signal }); c.abort();
  await assert.rejects(pending, e => e.name === 'AbortError'); assert.equal(calls, 2);
});
test('export submits only the real run and returns actual TIFF bytes', async () => {
  const f = fixture(); const scene = { id: clientSceneId }, processing = { runId, result: { backendSceneId: sceneId } };
  const result = await f.service.exportGeoTiff({ scene, processing }); assert.equal(result.size, file().size);
  assert.equal(f.calls[0].path, 'v1/reconstructions/server-run/exports'); assert.deepEqual(JSON.parse(f.calls[0].body), { ...identity, format: 'GTiff' });
});
function exportInput(output = file()) { return { scene: { id: clientSceneId }, processing: { status: 'succeeded', sceneId: clientSceneId, runId, result: { file: output, url: 'data:fixture', provenance: { source: 'inference', checkpoint: CHECKPOINT, sceneId: clientSceneId, runId } } } }; }
test('export wrapper requires real provenance and validates the bytes/grid before download', async () => {
  const input = exportInput(), service = { exportGeoTiff: async () => file() };
  assert.equal((await prepareGeoTiffExport({ ...input, service })).size, file().size);
  await assert.rejects(prepareGeoTiffExport({ ...input, scene: { id: 'replaced' }, service }), /successful reconstruction/);
  await assert.rejects(prepareGeoTiffExport({ ...input, service: null }), /not configured/);
  await assert.rejects(prepareGeoTiffExport({ ...input, service: { exportGeoTiff: async () => file(13, 500010) } }), /not aligned/);
  await assert.rejects(prepareGeoTiffExport({ ...input, service: { exportGeoTiff: async () => file(3) } }), /13 spectral bands/);
  await assert.rejects(prepareGeoTiffExport({ ...input, service: { exportGeoTiff: async () => new File(['bad'], 'export.tif') } }), /decoded/);
});
test('local input inspection stays separate from model preprocessing and honors aborts', async () => {
  const draft = await localInputService.inspectBands({ selected: files(), draft: {} }); assert.deepEqual(Object.keys(draft), canonical);
  const c = new AbortController(); c.abort();
  await assert.rejects(localInputService.inspectBands({ selected: files(), draft: {}, signal: c.signal }), e => e.name === 'AbortError');
  await assert.rejects(localInputService.readAuxiliary({ role: 'reference', file: new File(['png'], 'poster.png') }), /TIFF/);
  await assert.rejects(localInputService.readAuxiliary({ role: 'mask', file: file(3) }), /single-band/);
});
