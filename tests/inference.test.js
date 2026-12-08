import test from 'node:test';
import assert from 'node:assert/strict';
import { writeArrayBuffer } from 'geotiff';
import { CHECKPOINT, OPTICAL_BANDS, inspectSingleBand } from '../src/optical.js';
import { initialInference, reconstructionAvailable, comparisonIssue, workspaceImage, inferenceStatus, executeInference, inferenceService } from '../src/inference.js';

async function scene(id = 'uploaded-scene-1') {
  const bandInputs = {};
  for (const band of OPTICAL_BANDS) {
    const bytes = writeArrayBuffer([0, 10, 20, 30], { width: 2, height: 2 });
    bandInputs[band] = await inspectSingleBand(new File([bytes], `${band}.tif`, { lastModified: 1000 }));
  }
  return { id, bandInputs, name: 'Uploaded Sentinel-2 scene', url: 'data:image/png;base64,uploaded-raster-fixture', width: 2, height: 2, bands: 13, crs: null, bbox: null };
}
function artifact() { return new File([writeArrayBuffer([0, 1, 2, 3], { width: 2, height: 2 })], 'actual-inference.tif', { type: 'image/tiff' }); }
function response(sourceScene, change = {}) { return { status: 'succeeded', checkpoint: CHECKPOINT, sceneId: sourceScene.id, runId: 'backend-run-42', file: artifact(), ...change }; }
function decoded(file) { return { file, name: file.name, width: 2, height: 2, bands: 1, crs: null, bbox: null, url: 'data:image/png;base64,decoded-test-artifact' }; }
async function success(sourceScene) { return executeInference({ scene: sourceScene, service: { reconstruct: async () => response(sourceScene) }, decode: async file => decoded(file) }); }

test('no backend means unavailable, no fake request, progress or artifact', async () => {
  const input = await scene(); const events = [];
  assert.equal(inferenceService, null);
  const state = await executeInference({ scene: input, service: null, onState: next => events.push(next) });
  assert.equal(state.status, 'unavailable'); assert.equal(state.startedAt, null); assert.equal(state.finishedAt, null); assert.equal(state.result, null);
  assert.equal(reconstructionAvailable(input, state), false); assert.equal(events.length, 1);
});
test('Original is the actual uploaded scene and never a fallback poster', async () => {
  const input = await scene(); const state = initialInference(input.id);
  assert.equal(workspaceImage(input, state, 'original'), input);
  assert.equal(workspaceImage(null, state, 'original'), null);
  assert.equal(workspaceImage(input, state, 'reconstructed'), null);
  assert.equal(workspaceImage(input, state, 'compare'), null);
});
test('manually imported imagery cannot unlock Reconstructed', async () => {
  const input = await scene(); const item = decoded(artifact());
  for (const state of [{ ...initialInference(input.id), result: item }, { status: 'succeeded', sceneId: input.id, runId: 'manual', result: { ...item, provenance: { source: 'upload', checkpoint: CHECKPOINT, sceneId: input.id, runId: 'manual' } } }]) {
    assert.equal(reconstructionAvailable(input, state), false); assert.ok(comparisonIssue(input, state));
  }
});
test('running inference stays locked and sends all 13 original files in exact order', async () => {
  const input = await scene(); let release; let request; const events = [];
  const pending = executeInference({ scene: input, service: { reconstruct: args => { request = args; return new Promise(resolve => { release = resolve; }); } }, onState: state => events.push(state), decode: async file => decoded(file) });
  assert.equal(events[0].status, 'running'); assert.equal(reconstructionAvailable(input, events[0]), false);
  assert.equal(request.checkpoint, CHECKPOINT); assert.deepEqual(request.files.map(file => file.name), OPTICAL_BANDS.map(band => `${band}.tif`));
  assert.deepEqual(request.files, OPTICAL_BANDS.map(band => input.bandInputs[band].file));
  release(response(input)); const state = await pending;
  assert.equal(state.status, 'succeeded'); assert.equal(reconstructionAvailable(input, state), true); assert.equal(comparisonIssue(input, state), null);
  assert.equal(workspaceImage(input, state, 'reconstructed'), state.result); assert.equal(workspaceImage(input, state, 'compare'), input);
});
test('successful inference response and readable raster attach scene/run/checkpoint provenance', async () => {
  const input = await scene(); const state = await success(input);
  assert.deepEqual(state.result.provenance, { source: 'inference', checkpoint: CHECKPOINT, sceneId: input.id, runId: 'backend-run-42' });
  assert.equal(state.runId, 'backend-run-42'); assert.ok(state.startedAt); assert.ok(state.finishedAt);
});
test('real decoder is used on a TIFF artifact, not a placeholder URL', async () => {
  const input = await scene(); let pixels; const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: data => { pixels = data.data; } }), toDataURL: () => 'data:image/png;base64,rendered-test-pixels' }) };
  try {
    const state = await executeInference({ scene: input, service: { reconstruct: async () => response(input) } });
    assert.equal(state.status, 'succeeded'); assert.equal(state.result.name, 'actual-inference.tif'); assert.equal(state.result.url, 'data:image/png;base64,rendered-test-pixels');
    assert.deepEqual([...pixels.slice(0, 8)], [0, 0, 0, 255, 85, 85, 85, 255]);
  } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});
test('failed/pending responses, wrong scenes, wrong checkpoints and absent artifacts stay locked', async () => {
  const input = await scene();
  for (const change of [{ status: 'failed' }, { status: 'running' }, { sceneId: 'another-scene' }, { checkpoint: 'other-model.h5' }, { runId: '' }, { file: null }]) {
    const state = await executeInference({ scene: input, service: { reconstruct: async () => response(input, change) }, decode: async file => decoded(file) });
    assert.equal(state.status, 'failed'); assert.equal(state.result, null); assert.equal(reconstructionAvailable(input, state), false);
  }
});
test('service errors and unreadable artifacts do not create a result', async () => {
  const input = await scene();
  const failed = await executeInference({ scene: input, service: { reconstruct: async () => { throw new Error('Backend unavailable'); } } });
  assert.equal(failed.status, 'failed'); assert.equal(failed.error, 'Backend unavailable'); assert.ok(failed.startedAt); assert.equal(failed.result, null);
  const broken = await executeInference({ scene: input, service: { reconstruct: async () => response(input) }, decode: async () => { throw new Error('Corrupt output'); } });
  assert.equal(broken.status, 'failed'); assert.equal(broken.result, null);
});
test('cancellation before or after the request never exposes a late result', async () => {
  const input = await scene(); const controller = new AbortController(); let calls = 0; controller.abort();
  const first = await executeInference({ scene: input, signal: controller.signal, service: { reconstruct: async () => { calls++; return response(input); } } });
  assert.equal(first.status, 'cancelled'); assert.equal(calls, 0); assert.equal(first.result, null);
  const secondController = new AbortController();
  const second = await executeInference({ scene: input, signal: secondController.signal, service: { reconstruct: async () => { secondController.abort(); return response(input); } }, decode: async file => decoded(file) });
  assert.equal(second.status, 'cancelled'); assert.equal(second.result, null);
});
test('replacing or removing a scene invalidates a previously successful result', async () => {
  const original = await scene('first-scene'); const state = await success(original);
  const replacement = { ...original, id: 'replacement-scene' };
  assert.equal(reconstructionAvailable(replacement, state), false); assert.equal(reconstructionAvailable(null, state), false);
  assert.equal(workspaceImage(replacement, state, 'reconstructed'), null); assert.ok(comparisonIssue(replacement, state));
});
test('Compare also checks actual dimensions and available spatial metadata', async () => {
  const input = await scene(); const state = await success(input);
  assert.match(comparisonIssue({ ...input, width: 3 }, state), /dimensions differ/);
  assert.match(comparisonIssue({ ...input, crs: 'EPSG:4326' }, { ...state, result: { ...state.result, crs: 'EPSG:32629' } }), /coordinate systems differ/);
  assert.match(comparisonIssue({ ...input, bbox: [0, 0, 2, 2] }, { ...state, result: { ...state.result, bbox: [1, 0, 3, 2] } }), /spatial extents differ/);
});
test('invalid optical inputs do not fabricate a running backend request', async () => {
  const input = await scene(); delete input.bandInputs.B12; let calls = 0; const events = [];
  const state = await executeInference({ scene: input, service: { reconstruct: async () => { calls++; return response(input); } }, onState: next => events.push(next) });
  assert.equal(calls, 0); assert.equal(state.status, 'invalid-input'); assert.equal(state.startedAt, null); assert.equal(state.result, null);
  assert.ok(events.every(event => event.status !== 'running'));
});
test('status strings explicitly distinguish missing backend from actual processing', () => {
  assert.match(inferenceStatus(initialInference()), /unavailable.*not connected/);
  assert.equal(inferenceStatus({ status: 'running' }), 'Inference running');
  assert.equal(inferenceStatus({ status: 'succeeded' }), 'Inference succeeded');
});
