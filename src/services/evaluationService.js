import { evaluateSample, evaluationKey, validateEvaluationSettings, maskConfirmationKey } from '../evaluation.js';
import { CHECKPOINT, OPTICAL_BANDS } from '../optical.js';
// Replaceable, React-independent adapter; no presumed Python evaluation route.
export const rasterEvaluationService = Object.freeze({ kind: 'local-raster', evaluate: evaluateSample });

export function assertEvaluationReport(report, inputs) {
  const fail = () => { throw new Error('The evaluation service returned an invalid or stale report.'); };
  const { scene, processing, reference, mask, settings } = inputs;
  if (report?.key !== evaluationKey(inputs) || report.provenance?.sceneId !== scene.id || report.provenance?.runId !== processing.runId || report.provenance?.checkpoint !== CHECKPOINT || report.provenance?.referenceId !== reference.id || report.provenance?.maskId !== (mask?.id || null)) fail();
  if (report.width !== scene.width || report.height !== scene.height || !Number.isFinite(Date.parse(report.evaluatedAt)) || JSON.stringify(report.bandOrder) !== JSON.stringify(OPTICAL_BANDS)) fail();
  const expected = validateEvaluationSettings(settings), calibration = report.calibration;
  if (!calibration || calibration.units !== expected.units || calibration.dataRange !== expected.dataRange || ['cloudy', 'reconstructed', 'reference'].some(role => calibration[role]?.scale !== expected[role].scale || calibration[role]?.offset !== expected[role].offset)) fail();
  if (!['validated', 'invalid', 'unavailable'].includes(report.maskValidation?.status)) fail();
  const checkMetrics = metric => {
    if (!Number.isSafeInteger(metric?.validBandPixels) || metric.validBandPixels < 0) fail();
    const keys = ['cloudyMAE', 'reconstructedMAE', 'maeImprovement', 'reconstructedRMSE', 'bias'];
    if (!metric.validBandPixels) { if (keys.some(key => metric[key] !== null) || metric.psnr !== null || metric.psnrStatus !== 'unavailable' || metric.improvementPercent !== null) fail(); return; }
    if (keys.some(key => !Number.isFinite(metric[key])) || ['cloudyMAE', 'reconstructedMAE', 'reconstructedRMSE'].some(key => metric[key] < 0) || (metric.improvementPercent !== null && !Number.isFinite(metric.improvementPercent))) fail();
    if (metric.psnrStatus === 'perfect') { if (metric.psnr !== null || metric.reconstructedRMSE !== 0) fail(); }
    else if (metric.psnrStatus !== 'finite' || !Number.isFinite(metric.psnr)) fail();
  };
  for (const [name, label] of [['wholeImage', 'whole-image'], ['cloudRegion', 'cloud-region']]) {
    const scope = report[name];
    if (!scope || scope.scope !== label || !['available', 'unavailable'].includes(scope.status) || !Array.isArray(scope.perBand)) fail();
    if (name === 'cloudRegion' && scope.status === 'unavailable') { if (scope.perBand.length || scope.summary !== null) fail(); continue; }
    if (scope.perBand.length !== 13 || scope.perBand.some((row, i) => row.band !== OPTICAL_BANDS[i])) fail();
    scope.perBand.forEach(checkMetrics); checkMetrics(scope.summary);
    if (scope.summary.validBandPixels !== scope.perBand.reduce((sum, row) => sum + row.validBandPixels, 0) || (scope.status === 'available') !== (scope.summary.validBandPixels > 0)) fail();
  }
  if (report.cloudRegion.status === 'available') {
    if (!mask || !settings.trustMask || settings.maskConfirmedFor !== maskConfirmationKey(mask, settings) || report.maskValidation.status !== 'validated' || !Number.isSafeInteger(report.maskValidation.cloudPixels) || report.maskValidation.cloudPixels <= 0) fail();
    if (report.cloudRegion.perBand.some((row, i) => row.validBandPixels > report.wholeImage.perBand[i].validBandPixels)) fail();
  }
  return report;
}
