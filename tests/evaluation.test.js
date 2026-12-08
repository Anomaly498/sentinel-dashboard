import test from 'node:test';
import { rasterDisplayService } from '../src/services/displayService.js';
import { displayConfirmationKey, defaultDisplaySettings } from '../src/display.js';
import { readImagery } from '../src/imagery.js';
import { prepareGeoTiffExport } from '../src/services/exportService.js';
import { assertEvaluationReport } from '../src/services/evaluationService.js';
import assert from 'node:assert/strict';
import { writeArrayBuffer } from 'geotiff';
import { CHECKPOINT, OPTICAL_BANDS, inspectSingleBand } from '../src/optical.js';
import { defaultEvaluationSettings, evaluateSample, evaluationReadiness, evaluationKey, formatEvaluationValue, formatPSNR, openEvaluationRaster, validatePixelMask, canonicalPixelTransform, calibrationConfirmationKey, maskConfirmationKey } from '../src/evaluation.js';

// Independent IEEE float fixtures. GeoTIFF.js writes the IFD; its beta writer
// reserves only uint8 payload space, so append the correctly sized float strip.
function raster(name, arrays, { width = 2, height = 2, x = 500000, crs = 32629, noData = null, bandXML = null, georeferenced = true } = {}) {
  const count = arrays.length, bytes = new Uint8Array(width * height * count * 4), view = new DataView(bytes.buffer);
  for (let pixel = 0; pixel < width * height; pixel++) for (let band = 0; band < count; band++) view.setFloat32((pixel * count + band) * 4, arrays[band][pixel], false);
  const header = new Uint8Array(writeArrayBuffer([...bytes], { width, height, BitsPerSample: Array(count).fill(32), SampleFormat: Array(count).fill(3), SamplesPerPixel: [count], StripByteCounts: [bytes.length], GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: crs, ModelPixelScale: georeferenced ? [10, 10, 0] : [], ModelTiepoint: georeferenced ? [0, 0, 0, x, 4500000, 0] : [], ...(noData === null ? {} : { GDAL_NODATA: `${noData}\0` }),  }));
  let payloadOffset = 1000; let xmlBytes;
  if (bandXML) {
    xmlBytes = new TextEncoder().encode(bandXML + '\0'); payloadOffset = 1000 + xmlBytes.length;
    const tags = new DataView(header.buffer); const directory = tags.getUint32(4, false); const entries = tags.getUint16(directory, false);
    for (let index = 0; index < entries; index++) {
      const entry = directory + 2 + index * 12, tag = tags.getUint16(entry, false);
      if (tag === 305) { tags.setUint16(entry, 42112, false); tags.setUint16(entry + 2, 2, false); tags.setUint32(entry + 4, xmlBytes.length, false); tags.setUint32(entry + 8, 1000, false); }
      if (tag === 273) tags.setUint32(entry + 8, payloadOffset, false);
    }
  }
  const complete = new Uint8Array(payloadOffset + bytes.length); complete.set(header.slice(0, 1000)); if (xmlBytes) complete.set(xmlBytes, 1000); complete.set(bytes, payloadOffset);
  return new File([complete], name, { type: 'image/tiff', lastModified: 1000 });
}
const repeated = values => OPTICAL_BANDS.map(() => [...values]);
async function inputs({ cloudy = repeated([14, 24, 34, 44]), reconstructed = repeated([11, 18, 33, 40]), reference = repeated([10, 20, 30, 40]), outputOptions = {}, referenceOptions = {}, noData = null } = {}) {
  const bandInputs = {};
  for (const [index, band] of OPTICAL_BANDS.entries()) bandInputs[band] = await inspectSingleBand(raster(`${band}.tif`, [cloudy[index]], { noData }));
  const scene = { id: 'actual-upload-fixture', name: 'Uploaded scene', bandInputs, bands: 13, width: 2, height: 2 };
  const file = raster('backend-output.tif', reconstructed, { noData, ...outputOptions });
  const processing = { status: 'succeeded', sceneId: scene.id, runId: 'real-run-fixture', result: { bands: 13, width: 2, height: 2, file, url: 'data:image/png;base64,test-only', provenance: { source: 'inference', checkpoint: CHECKPOINT, sceneId: scene.id, runId: 'real-run-fixture' } } };
  const ref = { id: 'reference-fixture', name: 'cloud-free-reference.tif', bands: 13, file: raster('reference.tif', reference, { noData, ...referenceOptions }) };
  const settings = { ...defaultEvaluationSettings(), confirmed: true, dataRange: '100', units: 'calibrated test units' };
  const result = { scene, processing, reference: ref, settings }; settings.confirmedFor = calibrationConfirmationKey(result); return result;
}
function withMask(data, mask) { data.settings.maskConfirmedFor = maskConfirmationKey(mask, data.settings); return { ...data, mask }; }
function near(actual, expected, epsilon = 1e-10) { assert.ok(Math.abs(actual - expected) < epsilon, `${actual} differs from ${expected}`); }

test('whole-image metrics are calculated from actual 13-band TIFF pixels', async () => {
  const data = await inputs(); const report = await evaluateSample(data); const b = report.wholeImage.perBand[0];
  assert.deepEqual(report.bandOrder, OPTICAL_BANDS); assert.equal(report.wholeImage.perBand.length, 13);
  near(b.cloudyMAE, 4); near(b.reconstructedMAE, 1.5); near(b.maeImprovement, 2.5); near(b.improvementPercent, 62.5);
  near(b.reconstructedRMSE, Math.sqrt(3.5)); near(b.psnr, 10 * Math.log10(10000 / 3.5)); near(b.bias, .5);
  assert.equal(b.validBandPixels, 4); assert.equal(report.wholeImage.summary.validBandPixels, 52); assert.equal(report.provenance.runId, 'real-run-fixture');
});
test('absent mask never produces cloud-region numbers or silently reuses whole-image metrics', async () => {
  const report = await evaluateSample(await inputs());
  assert.equal(report.wholeImage.status, 'available'); assert.equal(report.cloudRegion.status, 'unavailable'); assert.equal(report.cloudRegion.summary, null); assert.deepEqual(report.cloudRegion.perBand, []);
});
test('uploaded mask is insufficient without confirmed trust and pixel semantics', async () => {
  const data = await inputs(); const report = await evaluateSample(withMask(data, { id: 'mask', file: raster('mask.tif', [[1, 0, 1, 0]]) }));
  assert.equal(report.maskValidation.status, 'unavailable'); assert.equal(report.cloudRegion.summary, null); near(report.wholeImage.summary.reconstructedMAE, 1.5);
});
test('validated pixel mask selects cloud pixels only, without changing whole-image metrics', async () => {
  const data = await inputs(); data.settings.trustMask = true;
  const report = await evaluateSample(withMask(data, { id: 'binary-mask', file: raster('mask.tif', [[1, 0, 1, 0]]) }));
  assert.equal(report.maskValidation.status, 'validated'); assert.equal(report.maskValidation.cloudPixels, 2); assert.equal('selection' in report.maskValidation, false);
  const row = report.cloudRegion.perBand[0]; near(row.cloudyMAE, 4); near(row.reconstructedMAE, 2); near(row.maeImprovement, 2); near(row.reconstructedRMSE, Math.sqrt(5)); near(row.bias, 2);
  assert.equal(report.cloudRegion.summary.validBandPixels, 26); assert.equal(report.wholeImage.summary.validBandPixels, 52); near(report.wholeImage.summary.reconstructedMAE, 1.5);
});
test('255 cloud encoding is explicit and incompatible binary encodings are rejected', async () => {
  const data = await inputs(); data.settings.trustMask = true; data.settings.cloudValue = '255';
  let report = await evaluateSample(withMask(data, { id: 'mask', file: raster('mask.tif', [[255, 0, 255, 0]]) }));
  assert.equal(report.cloudRegion.status, 'available');
  data.settings.cloudValue = '1'; report = await evaluateSample(withMask(data, { id: 'mask', file: raster('mask.tif', [[255, 0, 255, 0]]) }));
  assert.equal(report.maskValidation.status, 'invalid'); assert.equal(report.cloudRegion.summary, null); assert.equal(report.wholeImage.status, 'available');
});
test('low-resolution, shifted, class-valued and non-pixel masks never unlock cloud scoring', async () => {
  const data = await inputs(); data.settings.trustMask = true;
  for (const file of [raster('small.tif', [[1]], { width: 1, height: 1 }), raster('shifted.tif', [[1, 0, 1, 0]], { x: 500010 }), raster('classes.tif', [[1, 2, 0, 0]]), raster('percentage.tif', [[63.5]], { width: 1, height: 1 }), raster('rgb-mask.tif', repeated([1, 0, 1, 0]))]) {
    const report = await evaluateSample(withMask(data, { id: file.name, file }));
    assert.equal(report.maskValidation.status, 'invalid'); assert.equal(report.cloudRegion.summary, null); near(report.wholeImage.summary.cloudyMAE, 4);
  }
});
test('empty cloud selection is unavailable, not a fabricated zero error', async () => {
  const data = await inputs(); data.settings.trustMask = true;
  const report = await evaluateSample(withMask(data, { id: 'clear-mask', file: raster('mask.tif', [[0, 0, 0, 0]]) }));
  assert.equal(report.maskValidation.status, 'validated'); assert.equal(report.maskValidation.cloudPixels, 0); assert.equal(report.cloudRegion.summary, null); assert.match(report.cloudRegion.reason, /no cloud pixels/);
});
test('aligned cloud-free reference is mandatory for both scopes', async () => {
  const data = await inputs(); await assert.rejects(evaluateSample({ ...data, reference: null }), /aligned cloud-free reference is required/);
  const shifted = await inputs({ referenceOptions: { x: 500010 } }); await assert.rejects(evaluateSample(shifted), /not aligned/);
  const differentCRS = await inputs({ referenceOptions: { crs: 32630 } }); await assert.rejects(evaluateSample(differentCRS), /not aligned/);
  const missingGrid = await inputs({ referenceOptions: { georeferenced: false } }); await assert.rejects(evaluateSample(missingGrid), /alignment cannot be established/);
});
test('mismatched dimensions and shifted backend output block every metric', async () => {
  const data = await inputs({ outputOptions: { x: 500010 } }); await assert.rejects(evaluateSample(data), /Reconstructed output is not aligned/);
  const original = await inputs(); original.reference.file = raster('reference.tif', repeated([10, 20]), { width: 1, height: 2 }); await assert.rejects(evaluateSample(original), /dimensions do not match/);
});
test('RGB reference/output and manually uploaded results cannot stand in for full backend data', async () => {
  let data = await inputs(); data.reference.bands = 3; assert.match(evaluationReadiness(data), /reference must contain all 13/);
  data = await inputs(); data.processing.result.bands = 3; assert.match(evaluationReadiness(data), /full 13-band/);
  data = await inputs(); data.processing.result.provenance.source = 'upload'; await assert.rejects(evaluateSample(data), /successful inference output/);
  data = await inputs(); data.reference.file = raster('rgb.tif', [[1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4]]); await assert.rejects(evaluateSample(data), /requires 13 spectral bands; found 3/);
});
test('missing calibration and unknown PSNR range never generate guessed scores', async () => {
  const data = await inputs();
  for (const settings of [defaultEvaluationSettings(), { ...data.settings, dataRange: '' }, { ...data.settings, dataRange: '-1' }, { ...data.settings, units: '' }, { ...data.settings, cloudyScale: '0' }]) await assert.rejects(evaluateSample({ ...data, settings }));
});
test('raw-value affine scaling is used instead of preview contrast or display pixels', async () => {
  const data = await inputs(); data.settings.cloudyScale = '.1'; data.settings.reconstructedScale = '.1'; data.settings.referenceScale = '.1'; data.settings.cloudyOffset = '-10'; data.settings.reconstructedOffset = '-10'; data.settings.referenceOffset = '-10'; data.settings.dataRange = '10';
  data.settings.confirmedFor = calibrationConfirmationKey(data);
  const report = await evaluateSample(data); const row = report.wholeImage.perBand[0];
  near(row.cloudyMAE, .4); near(row.reconstructedMAE, .15); near(row.reconstructedRMSE, Math.sqrt(.035)); near(row.bias, .05); near(row.psnr, 10 * Math.log10(100 / .035));
});
test('NoData and non-finite values are excluded jointly per band', async () => {
  const cloudy = repeated([14, 24, 34, 44]), reference = repeated([10, 20, 30, 40]), reconstructed = repeated([11, 18, 33, 40]);
  cloudy[0][0] = -9999; reference[0][1] = NaN; reconstructed[0][2] = Infinity;
  const report = await evaluateSample(await inputs({ cloudy, reference, reconstructed, noData: -9999 }));
  assert.equal(report.wholeImage.perBand[0].validBandPixels, 1); assert.equal(report.wholeImage.summary.validBandPixels, 49); assert.equal(report.wholeImage.perBand[0].psnrStatus, 'perfect');
});
test('zero valid pixels produce unavailable metrics instead of zeroes', async () => {
  const data = await inputs({ reference: repeated([-9999, -9999, -9999, -9999]), noData: -9999 });
  const report = await evaluateSample(data); assert.equal(report.wholeImage.status, 'unavailable'); assert.equal(report.wholeImage.summary.reconstructedMAE, null); assert.equal(report.wholeImage.summary.validBandPixels, 0);
});
test('sample RMSE/PSNR pool residuals rather than averaging per-band scores', async () => {
  const reconstructed = repeated([11, 18, 33, 40]); reconstructed[0] = [10, 20, 30, 40];
  const report = await evaluateSample(await inputs({ reconstructed }));
  near(report.wholeImage.summary.reconstructedRMSE, Math.sqrt(168 / 52)); near(report.wholeImage.summary.psnr, 10 * Math.log10(10000 / (168 / 52)));
  assert.equal(report.wholeImage.perBand[0].psnrStatus, 'perfect'); assert.equal(formatPSNR(report.wholeImage.perBand[0]), '∞');
});
test('negative MAE improvement and signed bias are retained honestly', async () => {
  const report = await evaluateSample(await inputs({ reconstructed: repeated([20, 30, 40, 50]) })); const row = report.wholeImage.perBand[0];
  near(row.maeImprovement, -6); near(row.bias, 10); assert.equal(formatEvaluationValue(row.maeImprovement, { signed: true }), '-6'); assert.equal(formatEvaluationValue(row.bias, { signed: true }), '+10');
});
test('zero cloudy MAE has no defined relative percentage, even for perfect reconstruction', async () => {
  const same = repeated([10, 20, 30, 40]); const report = await evaluateSample(await inputs({ cloudy: same, reference: same, reconstructed: same }));
  assert.equal(report.wholeImage.summary.improvementPercent, null); assert.equal(report.wholeImage.summary.maeImprovement, 0); assert.equal(formatPSNR(report.wholeImage.summary), '∞'); assert.doesNotThrow(() => JSON.stringify(report));
});
test('mask NoData cannot be mistaken for cloud pixels', async () => {
  const data = await inputs(); const grid = await openEvaluationRaster(data.scene.bandInputs.B01.file, 1, 'B01');
  const validation = await validatePixelMask({ file: raster('mask.tif', [[1, 0, 1, 0]], { noData: 1 }), grid, trusted: true, cloudValue: '1' });
  assert.equal(validation.status, 'invalid'); assert.match(validation.reason, /also the mask NoData/);
});
test('changes to scene, inference, reference, mask or settings invalidate report identity', async () => {
  const data = await inputs(); const key = evaluationKey(data);
  for (const next of [{ ...data, scene: { ...data.scene, id: 'new-scene' } }, { ...data, processing: { ...data.processing, runId: 'new-run' } }, { ...data, reference: { ...data.reference, id: 'new-reference' } }, { ...data, mask: { id: 'new-mask' } }, { ...data, settings: { ...data.settings, dataRange: '200' } }]) assert.notEqual(evaluationKey(next), key);
});
test('actual known band metadata contradicting canonical order blocks evaluation', async () => {
  const xml = '<GDALMetadata><Item name="BAND_NAME" sample="0">B02</Item></GDALMetadata>';
  const data = await inputs({ referenceOptions: { bandXML: xml } }); await assert.rejects(evaluateSample(data), /band labels disagree/);
});
test('cancelled evaluation returns no partial report', async () => {
  const data = await inputs(); const abort = new AbortController(); abort.abort(); await assert.rejects(evaluateSample({ ...data, signal: abort.signal }), { name: 'AbortError' });
});


test('equivalent affine representations align at pixel centers; point/area offsets do not silently match', () => {
  const scale = canonicalPixelTransform({ ModelPixelScale: [10, 10, 0], ModelTiepoint: [0, 0, 0, 500000, 4500000, 0] }, {});
  const matrix = canonicalPixelTransform({ ModelTransformation: [10, 0, 0, 500000, 0, -10, 0, 4500000, 0, 0, 1, 0, 0, 0, 0, 1] }, {});
  assert.deepEqual(scale, matrix);
  const point = canonicalPixelTransform({ ModelPixelScale: [10, 10, 0], ModelTiepoint: [0, 0, 0, 500000, 4500000, 0] }, { GTRasterTypeGeoKey: 2 });
  assert.notDeepEqual(point, scale);
});


test('a calibration confirmation cannot be reused after replacing the reference or changing units', async () => {
  const data = await inputs();
  await assert.rejects(evaluateSample({ ...data, reference: { ...data.reference, id: 'replacement-reference' } }), /Reconfirm band order and calibration/);
  await assert.rejects(evaluateSample({ ...data, settings: { ...data.settings, referenceScale: '0.1' } }), /Reconfirm band order and calibration/);
});
test('mask trust cannot be reused for a different mask or binary encoding', async () => {
  const data = await inputs(); data.settings.trustMask = true;
  const original = { id: 'first-mask', file: raster('mask.tif', [[1, 0, 1, 0]]) }; data.settings.maskConfirmedFor = maskConfirmationKey(original, data.settings);
  const changed = { ...original, id: 'replacement-mask' };
  const report = await evaluateSample({ ...data, mask: changed });
  assert.equal(report.wholeImage.status, 'available'); assert.equal(report.maskValidation.status, 'unavailable'); assert.equal(report.cloudRegion.summary, null);
});


test('evaluation service boundary accepts actual calculated reports and rejects stale/malformed payloads', async () => {
  const data = await inputs(); const report = await evaluateSample(data);
  assert.equal(assertEvaluationReport(report, data), report);
  for (const change of [r => { r.provenance.maskId = 'other-mask'; }, r => { r.provenance.runId = 'other-run'; }, r => { r.wholeImage.perBand.pop(); }, r => { r.wholeImage.summary.reconstructedMAE = NaN; }, r => { r.calibration.units = 'wrong'; }, r => { r.wholeImage.summary.validBandPixels++; }]) {
    const altered = structuredClone(report); change(altered); assert.throws(() => assertEvaluationReport(altered, data), /invalid or stale/);
  }
});
test('a claimed regional report cannot cross the service boundary without the current trusted mask', async () => {
  const data = await inputs(); const report = await evaluateSample(data); report.cloudRegion = { ...structuredClone(report.wholeImage), scope: 'cloud-region' }; report.maskValidation = { status: 'validated', cloudPixels: 4 };
  assert.throws(() => assertEvaluationReport(report, data), /invalid or stale/);
});


test('enhanced/scientific rendering leaves every spectral file, evaluation metric and GeoTIFF export unchanged', async () => {
  const data = await inputs(); data.scene.isBandSet = true;
  const before = await evaluateSample(data), sourceFile = data.processing.result.file, refFile = data.reference.file;
  const sourceBytes = await sourceFile.arrayBuffer(), originalBytes = await Promise.all(OPTICAL_BANDS.map(band => data.scene.bandInputs[band].file.arrayBuffer()));
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({ createImageData: (w,h) => ({data:new Uint8ClampedArray(w*h*4)}), putImageData: () => {} }), toDataURL: () => 'data:image/png;base64,display-derivative-test-only' }) };
  try {
    const enhanced = await readImagery(sourceFile);
    const settings = {...defaultDisplaySettings(),originalScale:'1',reconstructedScale:'1',max:'100'};
    settings.confirmedFor = displayConfirmationKey(data.scene,data.processing,settings);
    const scientific = await rasterDisplayService.scientificPair({...data,settings});
    assert.equal(enhanced.file,sourceFile); assert.equal(scientific.reconstructed.file,sourceFile); assert.equal(data.reference.file,refFile);
    const after = await evaluateSample(data);
    assert.deepEqual({...after,evaluatedAt:null},{...before,evaluatedAt:null});
    const exported = await prepareGeoTiffExport({...data,service:{exportGeoTiff:async ({processing})=>{ assert.equal(processing,data.processing);return processing.result.file; }}});
    assert.equal(exported,sourceFile); assert.deepEqual(await exported.arrayBuffer(),sourceBytes);
    for(const [i,band] of OPTICAL_BANDS.entries()) assert.deepEqual(await data.scene.bandInputs[band].file.arrayBuffer(),originalBytes[i]);
  } finally {if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});
