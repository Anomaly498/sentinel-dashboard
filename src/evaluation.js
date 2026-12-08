import { CHECKPOINT, OPTICAL_BANDS, validateBandGrid } from './optical.js';
import { reconstructionAvailable } from './inference.js';

export const defaultEvaluationSettings = () => ({ dataRange: '', units: '', cloudyScale: '1', cloudyOffset: '0', reconstructedScale: '1', reconstructedOffset: '0', referenceScale: '1', referenceOffset: '0', confirmed: false, confirmedFor: null, trustMask: false, maskConfirmedFor: null, cloudValue: '1' });
export function evaluationKey({ scene, processing, reference, mask, settings }) {
  return JSON.stringify([scene?.id || null, processing?.status, processing?.runId || null, reference?.id || null, mask?.id || null, settings]);
}
export function calibrationConfirmationKey({ scene, processing, reference, settings }) {
  return JSON.stringify([scene?.id || null, processing?.runId || null, reference?.id || null, settings.units, settings.dataRange, ...['cloudy', 'reconstructed', 'reference'].flatMap(role => [settings[`${role}Scale`], settings[`${role}Offset`]])]);
}
export function maskConfirmationKey(mask, settings) { return JSON.stringify([mask?.id || null, settings.cloudValue]); }
export function validateEvaluationSettings(settings) {
  if (!settings?.confirmed) throw new Error('Confirm the canonical band order, calibrated units and scaling before evaluation.');
  const range = Number(settings.dataRange);
  if (!Number.isFinite(range) || range <= 0) throw new Error('Set a positive calibrated data range for PSNR. The range is not inferred from the preview or image contrast.');
  if (!settings.units?.trim()) throw new Error('Specify the common calibrated units used by all three rasters.');
  const factors = {};
  for (const role of ['cloudy', 'reconstructed', 'reference']) {
    const scale = Number(settings[`${role}Scale`]), offset = Number(settings[`${role}Offset`]);
    if (settings[`${role}Scale`] === '' || settings[`${role}Offset`] === '' || !Number.isFinite(scale) || scale <= 0 || !Number.isFinite(offset)) throw new Error(`Set a positive scale and a finite offset for ${role} values.`);
    factors[role] = { scale, offset };
  }
  return { dataRange: range, units: settings.units.trim(), ...factors };
}
export function evaluationReadiness({ scene, processing, reference, settings }) {
  if (!scene) return 'Upload the 13-band cloudy Sentinel-2 scene first.';
  try { validateBandGrid(scene.bandInputs); } catch (error) { return error.message; }
  if (!reconstructionAvailable(scene, processing)) return 'A successful inference output for the current scene is required.';
  if (!reference) return 'An aligned cloud-free reference is required for every evaluation scope.';
  if (reference.bands !== 13) return 'The cloud-free reference must contain all 13 spectral bands; an RGB or single-band preview is insufficient.';
  if (processing.result.bands !== 13) return 'The backend must return a full 13-band raster for evaluation; a display-only output cannot be scored.';
  try { validateEvaluationSettings(settings); } catch (error) { return error.message; }
  if (settings.confirmedFor !== calibrationConfirmationKey({ scene, processing, reference, settings })) return 'Reconfirm band order and calibration for the current scene, inference run, reference and settings.';
  return null;
}
const closeNumbers = (a, b) => a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) <= Math.max(1e-9, Math.abs(value) * 1e-12));
export function assertAligned(a, b, label) {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`${label} dimensions do not match the cloudy scene. Evaluation does not resample pixels.`);
  if (!a.crs || !b.crs || !a.transform || !b.transform) throw new Error(`${label} alignment cannot be established: matching CRS and pixel-level raster transforms are required.`);
  if (a.crs !== b.crs || !closeNumbers(a.transform, b.transform)) throw new Error(`${label} is not aligned to the cloudy scene (CRS or pixel grid differs).`);
}
export function canonicalPixelTransform(directory, keys) {
  const kind = keys.GTRasterTypeGeoKey || 1;
  if (![1, 2].includes(kind)) throw new Error('Unknown raster pixel interpretation; alignment cannot be verified.');
  let affine = null;
  if (directory.ModelTransformation?.length === 16) {
    const matrix = directory.ModelTransformation;
    if (matrix[12] !== 0 || matrix[13] !== 0 || matrix[15] !== 1) throw new Error('Non-affine raster transforms are not supported for evaluation.');
    affine = [matrix[0], matrix[1], matrix[3], matrix[4], matrix[5], matrix[7]];
  } else if (directory.ModelPixelScale?.length === 3 && directory.ModelTiepoint?.length >= 6) {
    const [sx, sy] = directory.ModelPixelScale, tie = directory.ModelTiepoint;
    if (sx <= 0 || sy <= 0) throw new Error('Invalid raster pixel scale.');
    affine = [sx, 0, tie[3] - tie[0] * sx, 0, -sy, tie[4] + tie[1] * sy];
  }
  if (affine && kind === 1) { affine[2] += (affine[0] + affine[1]) / 2; affine[5] += (affine[3] + affine[4]) / 2; }
  return affine;
}
export async function openEvaluationRaster(file, expectedBands, label) {
  if (!file || !/\.tiff?$/i.test(file.name)) throw new Error(`${label} must be a TIFF raster, not a display preview.`);
  const { fromBlob, fromArrayBuffer } = await import('geotiff');
  let image;
  try {
    const tiff = typeof FileReader === 'function' ? await fromBlob(file) : await fromArrayBuffer(await file.arrayBuffer());
    image = await tiff.getImage();
  } catch { throw new Error(`${label} could not be decoded as a TIFF raster.`); }
  const count = image.getSamplesPerPixel();
  if (count !== expectedBands) throw new Error(`${label} requires ${expectedBands} spectral band${expectedBands === 1 ? '' : 's'}; found ${count}.`);
  const directory = image.getFileDirectory(), keys = image.getGeoKeys() || {};
  const code = keys.ProjectedCSTypeGeoKey || keys.GeographicTypeGeoKey;
  const transform = canonicalPixelTransform(directory, keys);
  if (transform && transform.some(value => !Number.isFinite(value))) throw new Error(`${label} contains an invalid spatial transform.`);
  if (count === 13) {
    for (let index = 0; index < 13; index++) {
      const metadata = image.getGDALMetadata(index) || {};
      const text = metadata.BAND_NAME || metadata.BANDNAME || metadata.DESCRIPTION || '';
      const match = text.toUpperCase().match(/(?:^|[^A-Z0-9])(B(?:0[1-9]|1[0-2]|8A))(?![A-Z0-9])/);
      if (match && match[1] !== OPTICAL_BANDS[index]) throw new Error(`${label} band labels disagree with the required order at ${OPTICAL_BANDS[index]}.`);
    }
  }
  return { image, file, width: image.getWidth(), height: image.getHeight(), bands: count, crs: code && code !== 32767 ? `EPSG:${code}` : null, transform, noData: image.getGDALNoData() };
}
const validRaw = (value, noData) => Number.isFinite(value) && (noData === null || noData === undefined || value !== noData);
function checkAbort(signal) { if (signal?.aborted) throw new DOMException('Evaluation cancelled.', 'AbortError'); }
async function pixels(raster, band, window) { return (await raster.image.readRasters({ samples: [band], window }))[0]; }

export async function validatePixelMask({ file, grid, trusted, cloudValue, signal }) {
  if (!file) return { status: 'unavailable', reason: 'No pixel-level cloud mask has been uploaded.' };
  if (!trusted) return { status: 'unavailable', reason: 'Mask provenance and cloud-pixel semantics must be confirmed before cloud-region evaluation.' };
  const value = Number(cloudValue);
  if (![1, 255].includes(value)) return { status: 'invalid', reason: 'Choose an explicit binary cloud value: 1 or 255, with 0 representing clear pixels.' };
  try {
    const raster = await openEvaluationRaster(file, 1, 'Cloud mask'); assertAligned(grid, raster, 'Cloud mask');
    if (raster.noData === value) throw new Error('The chosen cloud value is also the mask NoData value. Cloud pixels cannot be identified reliably.');
    const selection = new Uint8Array(grid.width * grid.height); let cloudPixels = 0, noDataPixels = 0;
    for (let top = 0; top < grid.height; top += 128) {
      checkAbort(signal); const bottom = Math.min(grid.height, top + 128);
      const raw = await pixels(raster, 0, [0, top, grid.width, bottom]);
      for (let index = 0; index < raw.length; index++) {
        if (!validRaw(raw[index], raster.noData)) { noDataPixels++; continue; }
        if (raw[index] !== 0 && raw[index] !== value) throw new Error(`Cloud mask contains a non-binary value (${raw[index]}). Supply pixel labels 0 / ${value}; scalar cloud-cover percentages and class masks are not accepted.`);
        if (raw[index] === value) { selection[top * grid.width + index] = 1; cloudPixels++; }
      }
    }
    return { status: 'validated', reason: cloudPixels ? null : 'The validated mask contains no cloud pixels.', cloudValue: value, clearValue: 0, cloudPixels, noDataPixels, width: grid.width, height: grid.height, selection };
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    return { status: 'invalid', reason: error.message };
  }
}
const accumulator = () => ({ count: 0, cloudyAbs: 0, reconstructedAbs: 0, squared: 0, signed: 0 });
function add(total, cloudy, reconstructed, reference) {
  total.count++; total.cloudyAbs += Math.abs(cloudy - reference); const difference = reconstructed - reference;
  const squared = difference * difference;
  if (difference !== 0 && squared === 0) throw new Error('Numeric underflow occurred. Choose suitable calibrated units for evaluation.');
  total.reconstructedAbs += Math.abs(difference); total.squared += squared; total.signed += difference;
  if (!Number.isFinite(total.cloudyAbs) || !Number.isFinite(total.reconstructedAbs) || !Number.isFinite(total.squared) || !Number.isFinite(total.signed)) throw new Error('Numeric overflow occurred during evaluation. Verify raster scaling and valid-pixel definitions.');
}
function merge(total, band) { for (const key of Object.keys(total)) { total[key] += band[key]; if (!Number.isFinite(total[key])) throw new Error('Numeric overflow occurred while pooling band metrics. Check calibrated units.'); } }
export function finishMetrics(total, dataRange) {
  if (!total.count) return { validBandPixels: 0, cloudyMAE: null, reconstructedMAE: null, maeImprovement: null, improvementPercent: null, reconstructedRMSE: null, psnr: null, psnrStatus: 'unavailable', bias: null };
  const cloudyMAE = total.cloudyAbs / total.count, reconstructedMAE = total.reconstructedAbs / total.count, mse = total.squared / total.count;
  return { validBandPixels: total.count, cloudyMAE, reconstructedMAE, maeImprovement: cloudyMAE - reconstructedMAE, improvementPercent: cloudyMAE === 0 ? null : (cloudyMAE - reconstructedMAE) / cloudyMAE * 100, reconstructedRMSE: Math.sqrt(mse), psnr: mse === 0 ? null : 20 * Math.log10(dataRange) - 10 * Math.log10(mse), psnrStatus: mse === 0 ? 'perfect' : 'finite', bias: total.signed / total.count };
}
export async function evaluateSample({ scene, processing, reference, mask, settings, signal, onProgress = () => {} }) {
  const reason = evaluationReadiness({ scene, processing, reference, settings }); if (reason) throw new Error(reason);
  const calibration = validateEvaluationSettings(settings);
  checkAbort(signal); onProgress('Checking full-resolution output and reference alignment…');
  const output = await openEvaluationRaster(processing.result.file, 13, 'Reconstructed output');
  const groundTruth = await openEvaluationRaster(reference.file, 13, 'Cloud-free reference');
  const first = await openEvaluationRaster(scene.bandInputs.B01.file, 1, 'Cloudy B01');
  assertAligned(first, output, 'Reconstructed output'); assertAligned(first, groundTruth, 'Cloud-free reference');
  onProgress('Validating the optional pixel-level cloud mask…');
  const maskCheck = await validatePixelMask({ file: mask?.file, grid: first, trusted: settings.trustMask && settings.maskConfirmedFor === maskConfirmationKey(mask, settings), cloudValue: settings.cloudValue, signal });
  const whole = [], cloud = [], wholeTotal = accumulator(), cloudTotal = accumulator();
  for (const [index, band] of OPTICAL_BANDS.entries()) {
    checkAbort(signal); onProgress(`Reading and evaluating ${band} (${index + 1} / 13)…`);
    const original = index === 0 ? first : await openEvaluationRaster(scene.bandInputs[band].file, 1, `Cloudy ${band}`);
    assertAligned(first, original, `Cloudy ${band}`);
    const wholeBand = accumulator(), cloudBand = accumulator();
    for (let top = 0; top < first.height; top += 128) {
      checkAbort(signal); const bottom = Math.min(first.height, top + 128), window = [0, top, first.width, bottom];
      const [cloudyValues, outputValues, referenceValues] = await Promise.all([pixels(original, 0, window), pixels(output, index, window), pixels(groundTruth, index, window)]);
      for (let pixel = 0; pixel < cloudyValues.length; pixel++) {
        if (!validRaw(cloudyValues[pixel], original.noData) || !validRaw(outputValues[pixel], output.noData) || !validRaw(referenceValues[pixel], groundTruth.noData)) continue;
        const cloudy = cloudyValues[pixel] * calibration.cloudy.scale + calibration.cloudy.offset;
        const reconstructed = outputValues[pixel] * calibration.reconstructed.scale + calibration.reconstructed.offset;
        const target = referenceValues[pixel] * calibration.reference.scale + calibration.reference.offset;
        if (!Number.isFinite(cloudy) || !Number.isFinite(reconstructed) || !Number.isFinite(target)) throw new Error('Scaling produced non-finite values. Check evaluation settings.');
        add(wholeBand, cloudy, reconstructed, target);
        if (maskCheck.status === 'validated' && maskCheck.selection[top * first.width + pixel] === 1) add(cloudBand, cloudy, reconstructed, target);
      }
    }
    whole.push({ band, ...finishMetrics(wholeBand, calibration.dataRange) }); merge(wholeTotal, wholeBand);
    if (maskCheck.status === 'validated') { cloud.push({ band, ...finishMetrics(cloudBand, calibration.dataRange) }); merge(cloudTotal, cloudBand); }
    // Yield between bands so cancellation and the actual read-status label remain responsive.
    if (typeof window !== 'undefined') await new Promise(resolve => setTimeout(resolve, 0));
  }
  checkAbort(signal);
  const { selection, ...maskValidation } = maskCheck;
  return { key: evaluationKey({ scene, processing, reference, mask, settings }), evaluatedAt: new Date().toISOString(), provenance: { source: 'actual-inference-raster', checkpoint: CHECKPOINT, sceneId: scene.id, runId: processing.runId, referenceId: reference.id, referenceName: reference.name, maskId: mask?.id || null }, calibration, width: first.width, height: first.height, bandOrder: [...OPTICAL_BANDS], maskValidation,
    wholeImage: { scope: 'whole-image', status: wholeTotal.count ? 'available' : 'unavailable', reason: wholeTotal.count ? null : 'No shared valid pixels exist across cloudy, reconstructed and reference rasters.', perBand: whole, summary: finishMetrics(wholeTotal, calibration.dataRange) },
    cloudRegion: maskCheck.status === 'validated' && cloudTotal.count ? { scope: 'cloud-region', status: 'available', reason: null, perBand: cloud, summary: finishMetrics(cloudTotal, calibration.dataRange) } : { scope: 'cloud-region', status: 'unavailable', reason: maskCheck.reason || 'No shared valid cloud pixels exist in the validated mask.', perBand: [], summary: null } };
}
export function formatEvaluationValue(value, { signed = false, digits = 6 } = {}) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const number = Object.is(value, -0) ? 0 : value;
  return `${signed && number > 0 ? '+' : ''}${number.toLocaleString('en-IN', { maximumSignificantDigits: digits })}`;
}
export function formatPSNR(metrics) { return metrics?.psnrStatus === 'perfect' ? '∞' : formatEvaluationValue(metrics?.psnr, { digits: 5 }); }
