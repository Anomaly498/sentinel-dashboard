export const WORKFLOW_STAGES = Object.freeze(['upload', 'validation', 'preprocessing', 'inference', 'reconstruction', 'evaluation', 'export']);
export const STAGE_LABELS = { upload: 'Backend upload', validation: 'Model input validation', preprocessing: 'Preprocessing', inference: 'Inference', reconstruction: 'Reconstruction', evaluation: 'Evaluation', export: 'GeoTIFF export' };
export function initialWorkflow(connected = false) {
  return Object.fromEntries(WORKFLOW_STAGES.map(stage => [stage, { status: stage === 'evaluation' ? 'idle' : connected ? 'idle' : 'unavailable', message: stage === 'evaluation' ? 'Requires an actual reconstruction and aligned reference.' : connected ? 'Not started.' : 'Python service not configured.', progress: null }]));
}
export function updateWorkflow(state, event) {
  if (!WORKFLOW_STAGES.includes(event?.stage) || !['idle', 'unavailable', 'pending', 'running', 'succeeded', 'failed', 'cancelled'].includes(event.status)) return state;
  const next = { ...event, progress: null };
  const p = event.progress;
  if (p && Number.isFinite(p.completed) && Number.isFinite(p.total) && p.total > 0 && p.completed >= 0 && p.completed <= p.total && typeof p.unit === 'string' && p.unit.trim()) next.progress = { ...p };
  return { ...state, [event.stage]: next };
}
export function stageStatusLabel(status) { return ({ idle: 'Not started', unavailable: 'Unavailable', pending: 'Queued', running: 'In progress', succeeded: 'Succeeded', failed: 'Failed', cancelled: 'Cancelled' })[status] || 'Unknown'; }
