import { CHECKPOINT, orderedOpticalFiles } from './optical.js';
import { disposeImagery, readImagery } from './imagery.js';

export { reconstructionService as inferenceService } from './services/config.js';
import { errorDetails, isCancellation } from './services/errors.js';

export function initialInference(sceneId = null, connected = false) {
  return { status: connected ? sceneId ? 'ready' : 'awaiting-scene' : 'unavailable', sceneId, runId: null, result: null, error: null, startedAt: null, finishedAt: null };
}
export function reconstructionAvailable(scene, state) {
  return Boolean(scene?.id && state?.status === 'succeeded' && state.sceneId === scene.id && state.runId && state.result?.url && state.result.file && state.result.provenance?.source === 'inference' && state.result.provenance.sceneId === scene.id && state.result.provenance.runId === state.runId && state.result.provenance.checkpoint === CHECKPOINT);
}
export function comparisonIssue(scene, state) {
  if (!reconstructionAvailable(scene, state)) return 'Successful inference for the current scene is required.';
  const result = state.result;
  if (scene.width !== result.width || scene.height !== result.height) return 'Original and reconstructed dimensions differ.';
  if (scene.crs && result.crs && scene.crs !== result.crs) return 'Original and reconstructed coordinate systems differ.';
  if (scene.bbox && result.bbox && scene.bbox.some((value, i) => Math.abs(value - result.bbox[i]) > Math.max(1e-8, Math.abs(value) * 1e-12))) return 'Original and reconstructed spatial extents differ.';
  return null;
}
export function workspaceImage(scene, state, mode) {
  if (mode === 'original') return scene || null;
  if (mode === 'reconstructed') return reconstructionAvailable(scene, state) ? state.result : null;
  if (mode === 'compare') return comparisonIssue(scene, state) ? null : scene;
  return null;
}
export function inferenceStatus(state) {
  const stage = ({ upload: 'Backend upload', validation: 'Model input validation', preprocessing: 'Preprocessing', inference: 'Inference', reconstruction: 'Reconstruction artifact' })[state?.stage];
  return ({ unavailable: 'Inference unavailable · backend not connected', 'awaiting-scene': 'Awaiting uploaded scene', ready: 'Ready for inference · not started', running: stage ? `${stage} · in progress` : 'Inference running', succeeded: 'Inference succeeded', failed: stage ? `${stage} request failed` : 'Inference failed', cancelled: stage ? `${stage} · stopped waiting` : 'Inference cancelled', 'invalid-input': 'Input validation failed · inference not started' })[state?.status] || 'Inference status unavailable';
}
export function formatProcessingTime(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return 'Unavailable';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Calcutta', dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value)) + ' IST';
}
export function disposeInference(state) { disposeImagery(state?.result); }

export async function executeInference({ scene, service, signal, onState = () => {}, onStage = () => {}, decode = readImagery }) {
  const state = initialInference(scene?.id, Boolean(service?.reconstruct));
  if (!service?.reconstruct || !scene?.id) { onState(state); return state; }
  let preview; let running = state; let requested = false; let currentStage = 'validation';
  const emitStage = event => { currentStage = event.stage; if (running.status === 'running') { running = { ...running, stage: event.stage }; onState(running); } onStage(event); };
  try {
    if (signal?.aborted) throw new DOMException('Inference cancelled.', 'AbortError');
    const files = orderedOpticalFiles(scene.bandInputs);
    running = { ...state, status: 'running', startedAt: new Date().toISOString() };
    onState(running);
    requested = true;
    const response = await service.reconstruct({ checkpoint: CHECKPOINT, sceneId: scene.id, files, signal, onStage: emitStage });
    if (signal?.aborted) throw new DOMException('Inference cancelled.', 'AbortError');
    if (response?.status !== 'succeeded' || response.sceneId !== scene.id || response.checkpoint !== CHECKPOINT || typeof response.runId !== 'string' || !response.runId.trim() || !(response.file instanceof Blob)) throw new Error('The backend did not return a successful inference artifact for the current scene and checkpoint.');
    emitStage({ stage: 'reconstruction', status: 'running', message: 'Decoding the actual inference artifact for display.', source: 'local' });
    preview = await decode(response.file);
    if (signal?.aborted) throw new DOMException('Inference cancelled.', 'AbortError');
    if (!preview?.url || !Number.isFinite(preview.width) || preview.width <= 0 || !Number.isFinite(preview.height) || preview.height <= 0) throw new Error('The inference output could not be displayed as raster imagery.');
    const result = { ...preview, file: response.file, backendSceneId: response.backendSceneId || null, artifactId: response.artifactId || null, provenance: { source: 'inference', checkpoint: CHECKPOINT, sceneId: scene.id, runId: response.runId } };
    const succeeded = { ...running, status: 'succeeded', runId: response.runId, result, finishedAt: new Date().toISOString() };
    emitStage({ stage: 'reconstruction', status: 'succeeded', message: 'Actual inference artifact decoded and ready to view.', source: 'local' });
    onState(succeeded); return succeeded;
  } catch (error) {
    disposeImagery(preview);
    onStage({ stage: currentStage, status: isCancellation(error) ? 'cancelled' : 'failed', message: error.message, error: errorDetails(error) });
    const failed = { ...running, stage: currentStage, result: null, status: isCancellation(error) ? 'cancelled' : requested ? 'failed' : 'invalid-input', error: error.message, errorCode: errorDetails(error).code, requestId: errorDetails(error).requestId, finishedAt: requested ? new Date().toISOString() : null };
    onState(failed); return failed;
  }
}
