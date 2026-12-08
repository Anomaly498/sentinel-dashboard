import test from 'node:test';
import assert from 'node:assert/strict';
import { writeArrayBuffer } from 'geotiff';
import { CHECKPOINT, OPTICAL_BANDS, assignBandFiles, bandFromName, inspectSingleBand, validateBandGrid, orderedOpticalFiles, opticalMetadata, prepareOpticalScene } from '../src/optical.js';

function raster(name, { bands = 1, width = 2, height = 2, x = 500000, crs = 32629, values } = {}) {
  const pixels = values || Array.from({ length: width * height * bands }, (_, index) => index % 255);
  const bytes = writeArrayBuffer(pixels, { width, height, GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: crs, ModelPixelScale: [10, 10, 0], ModelTiepoint: [0, 0, 0, x, 4500000, 0] });
  return new File([bytes], name, { type: 'image/tiff', lastModified: 1000 });
}
async function scene() {
  const files = OPTICAL_BANDS.map(band => raster(`scene_${band}.tif`));
  const metadata = {};
  for (const file of files) metadata[bandFromName(file.name)] = await inspectSingleBand(file);
  return { files, metadata };
}

test('checkpoint and canonical 13-band contract, including B8A', () => {
  assert.equal(CHECKPOINT, 'model_noSARcarl.hdf5');
  assert.deepEqual(OPTICAL_BANDS, ['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B8A', 'B09', 'B10', 'B11', 'B12']);
});
test('bulk upload identifies labels rather than trusting picker or alphabetical order', async () => {
  const { files } = await scene();
  const assigned = assignBandFiles([...files].reverse());
  const metadata = {};
  for (const [band, file] of Object.entries(assigned)) metadata[band] = await inspectSingleBand(file);
  assert.deepEqual(orderedOpticalFiles(metadata), files);
  assert.equal(orderedOpticalFiles(metadata)[8].name, 'scene_B8A.tif');
});
test('native Sentinel filenames, B08 and B8A stay distinct', () => {
  assert.equal(bandFromName('T29SND_20261206T110000_B8A_20m.TIFF'), 'B8A');
  assert.equal(bandFromName('T29SND_B08_10m.tif'), 'B08');
  assert.equal(bandFromName('image_B013.tif'), null);
  assert.throws(() => bandFromName('B01_B02.tif'), /more than one band/);
});
test('duplicate band labels and more than 13 files are rejected', () => {
  assert.throws(() => assignBandFiles([raster('first_B01.tif'), raster('second_B01.tif')]), /Duplicate B01/);
  assert.throws(() => assignBandFiles(Array.from({ length: 14 }, () => raster('B01.tif'))), /no more than 13/);
});
test('ambiguous bulk names require explicit slots and conflicting labels fail', () => {
  const file = raster('unnamed.tif');
  assert.throws(() => assignBandFiles([file]), /labelled slot/);
  assert.equal(assignBandFiles([file], 'B03').B03, file);
  assert.throws(() => assignBandFiles([raster('B04.tif')], 'B03'), /slot is B03/);
  assert.throws(() => assignBandFiles([file, file], 'B03'), /exactly one file/);
});
test('RGB previews, JP2 and oversized rasters cannot be used as model bands', () => {
  for (const extension of ['png', 'jpg', 'webp', 'jp2']) assert.throws(() => assignBandFiles([new File(['x'], `B01.${extension}`)]), /not supported for model inputs/);
  assert.throws(() => assignBandFiles([{ name: 'B01.tif', size: 151 * 1024 * 1024 }]), /150 MB/);
});
test('real single-band TIFF metadata is decoded', async () => {
  const item = await inspectSingleBand(raster('B01.tif'));
  assert.equal(item.bands, 1); assert.equal(item.width, 2); assert.equal(item.height, 2);
  assert.equal(item.crs, 'EPSG:32629'); assert.deepEqual(item.resolution, [10, 10]);
});
test('single multiband GeoTIFFs are rejected, including 3-band and 13-band files', async () => {
  for (const bands of [3, 13]) await assert.rejects(inspectSingleBand(raster('B01.tif', { bands })), /single-band raster.*multiband GeoTIFF is not supported/);
});
test('corrupt TIFF content is rejected', async () => {
  await assert.rejects(inspectSingleBand(new File(['not TIFF data'], 'B01.tif')), /could not be read/);
});
test('partial sets are permitted as drafts but cannot become model scenes', async () => {
  const { metadata } = await scene(); delete metadata.B10;
  assert.equal(validateBandGrid(metadata, false).length, 12);
  assert.throws(() => orderedOpticalFiles(metadata), /Missing 1 band: B10/);
  assert.throws(() => validateBandGrid({}), /All 13 are required/);
});
test('mismatched raster dimensions are rejected without silent resampling', async () => {
  const { metadata } = await scene(); metadata.B12 = await inspectSingleBand(raster('B12.tif', { width: 3 }));
  assert.throws(() => validateBandGrid(metadata), /different dimensions.*does not resample/);
});
test('different CRS and shifted transforms are rejected even when dimensions match', async () => {
  const { metadata } = await scene(); metadata.B11 = await inspectSingleBand(raster('B11.tif', { crs: 32630 }));
  assert.throws(() => validateBandGrid(metadata), /different or missing CRS/);
  metadata.B11 = await inspectSingleBand(raster('B11.tif', { x: 500010 }));
  assert.throws(() => validateBandGrid(metadata), /different spatial grid/);
});
test('mixed georeferencing and the same file assigned twice are rejected', async () => {
  const { metadata } = await scene();
  const altered = { ...metadata, B09: { ...metadata.B09, transform: null } };
  assert.throws(() => validateBandGrid(altered), /different spatial grid/);
  assert.throws(() => validateBandGrid({ ...metadata, B02: metadata.B01 }), /same raster is assigned/);
});
test('unknown inputs including SAR cannot enter the optical payload', async () => {
  const { metadata } = await scene();
  assert.throws(() => validateBandGrid({ ...metadata, sar: metadata.B01 }), /Unexpected band: sar/);
});
test('metadata manifest retains 13 separate original files in canonical order', async () => {
  const { files, metadata } = await scene(); const manifest = opticalMetadata(metadata);
  assert.equal(manifest.length, 13); assert.deepEqual(manifest.map(item => item.band), OPTICAL_BANDS);
  assert.deepEqual(manifest.map(item => item.name), files.map(file => file.name));
  assert.ok(manifest.every(item => !('file' in item)));
});
test('RGB preview uses separate B04/B03/B02 files and preserves all 13 input files', async () => {
  const { files, metadata } = await scene();
  for (const [band, values] of Object.entries({ B04: [0, 10, 20, 30], B03: [30, 20, 10, 0], B02: [0, 30, 0, 30] })) metadata[band] = await inspectSingleBand(raster(`scene_${band}.tif`, { values }));
  let rendered;
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: data => { rendered = data; } }), toDataURL: () => 'data:image/png;base64,test-preview' }) };
  try {
    const item = await prepareOpticalScene(metadata);
    assert.equal(item.isBandSet, true); assert.equal(item.bands, 13); assert.equal(item.files.length, 13);
    assert.deepEqual(item.files, orderedOpticalFiles(metadata)); assert.deepEqual(item.bandOrder, OPTICAL_BANDS);
    assert.equal(item.alignmentVerified, true); assert.equal('file' in item, false);
    assert.deepEqual([...rendered.data.slice(0, 8)], [0, 255, 0, 255, 85, 170, 255, 255]);
    assert.equal(files.length, 13);
  } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});
