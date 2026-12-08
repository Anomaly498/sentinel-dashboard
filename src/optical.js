import { displayCanvas } from './display.js';
import { formatBytes } from './imagery.js';

export const CHECKPOINT = 'model_noSARcarl.hdf5';
export const OPTICAL_BANDS = Object.freeze(['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B8A', 'B09', 'B10', 'B11', 'B12']);
const LIMIT = 150 * 1024 * 1024;

export function assertTiff(file) {
  if (!file || !/\.tiff?$/i.test(file.name)) throw new Error('Choose a single-band TIFF raster (.tif or .tiff). PNG, JPEG and JP2 are not supported for model inputs.');
  if (file.size > LIMIT) throw new Error(`${file.name} exceeds the 150 MB browser preview limit. Prepare a smaller, aligned tile.`);
}
export function bandFromName(name) {
  const matches = [...name.toUpperCase().matchAll(/(?:^|[^A-Z0-9])(B(?:0[1-9]|1[0-2]|8A))(?![A-Z0-9])/g)].map(match => match[1]);
  if (matches.length > 1) throw new Error(`${name} has more than one band label. Rename it or choose an unambiguous file.`);
  return matches[0] || null;
}
export function assignBandFiles(files, slot = null) {
  const list = Array.from(files);
  if (!list.length) throw new Error('Select at least one band raster.');
  if (list.length > OPTICAL_BANDS.length) throw new Error('A scene contains exactly 13 separate band rasters. Select no more than 13 files.');
  if (slot && (list.length !== 1 || !OPTICAL_BANDS.includes(slot))) throw new Error('Choose exactly one file for this band slot.');
  const assigned = {};
  for (const file of list) {
    assertTiff(file);
    const detected = bandFromName(file.name);
    if (slot && detected && detected !== slot) throw new Error(`${file.name} is labelled ${detected}, but this slot is ${slot}. Choose the matching band.`);
    const band = slot || detected;
    if (!band) throw new Error(`Cannot identify the band in ${file.name}. Include B01–B12 or B8A in its name, or assign it using a labelled slot.`);
    if (assigned[band]) throw new Error(`Duplicate ${band} files selected. Keep one single-band raster per band.`);
    assigned[band] = file;
  }
  return assigned;
}
export async function inspectSingleBand(file) {
  assertTiff(file);
  let image;
  try {
    const { fromArrayBuffer } = await import('geotiff');
    const tiff = await fromArrayBuffer(await file.arrayBuffer());
    image = await tiff.getImage();
  } catch { throw new Error(`${file.name} could not be read as a TIFF raster. Check the file and try again.`); }
  if (image.getSamplesPerPixel() !== 1) throw new Error(`${file.name} has ${image.getSamplesPerPixel()} bands. This input requires a single-band raster; a single multiband GeoTIFF is not supported as a model scene.`);
  const width = image.getWidth(), height = image.getHeight();
  if (!width || !height) throw new Error(`${file.name} has invalid raster dimensions.`);
  const keys = image.getGeoKeys() || {};
  const code = keys.ProjectedCSTypeGeoKey || keys.GeographicTypeGeoKey;
  const crs = code && code !== 32767 ? `EPSG:${code}` : null;
  let resolution = null, bbox = null, transform = null;
  const directory = image.getFileDirectory();
  if (directory.ModelTransformation?.length === 16) transform = Array.from(directory.ModelTransformation);
  else if (directory.ModelPixelScale?.length === 3 && directory.ModelTiepoint?.length >= 6) transform = [...directory.ModelPixelScale, ...directory.ModelTiepoint];
  if (transform && transform.some(value => !Number.isFinite(value))) throw new Error(`${file.name} has an invalid spatial transform.`);
  try { resolution = image.getResolution().slice(0, 2).map(Math.abs); bbox = image.getBoundingBox(); } catch { /* Plain TIFF: spatial alignment cannot be established here. */ }
  return { file, name: file.name, size: formatBytes(file.size), width, height, bands: 1, crs, resolution, bbox, transform };
}
function equivalent(a, b) {
  return a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) <= Math.max(1e-9, Math.abs(value) * 1e-12));
}
export function validateBandGrid(bands, complete = true) {
  const unknown = Object.keys(bands).filter(key => !OPTICAL_BANDS.includes(key));
  if (unknown.length) throw new Error(`Unexpected band: ${unknown.join(', ')}.`);
  const missing = OPTICAL_BANDS.filter(key => !bands[key]);
  if (complete && missing.length) throw new Error(`Missing ${missing.length} band${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. All 13 are required.`);
  const ordered = OPTICAL_BANDS.filter(key => bands[key]).map(key => ({ band: key, ...bands[key] }));
  const first = ordered[0];
  const identities = new Set();
  for (const item of ordered) {
    const identity = `${item.file.name}\u0000${item.file.size}\u0000${item.file.lastModified}`;
    if (identities.has(identity)) throw new Error('The same raster is assigned to multiple bands. Choose a distinct file for each band.');
    identities.add(identity);
    if (item.bands !== 1) throw new Error(`${item.band} must contain exactly one raster band.`);
    if (item.width !== first.width || item.height !== first.height) throw new Error(`${item.band} has different dimensions. Co-register and resample all bands to the same grid before uploading; this form does not resample model inputs.`);
    if (item.crs !== first.crs) throw new Error(`${item.band} has a different or missing CRS. All bands must use the same coordinate system.`);
    if (Boolean(item.transform) !== Boolean(first.transform) || (item.transform && !equivalent(item.transform, first.transform))) throw new Error(`${item.band} is on a different spatial grid. Align all 13 rasters before uploading.`);
  }
  return ordered;
}
export function orderedOpticalFiles(bands) { return validateBandGrid(bands).map(item => item.file); }
export function opticalMetadata(bands) {
  return validateBandGrid(bands).map(({ band, file, width, height, crs }) => ({ band, name: file.name, bytes: file.size, width, height, crs }));
}
export async function prepareOpticalScene(bands) {
  const ordered = validateBandGrid(bands);
  const first = ordered[0];
  const scale = Math.min(1, 1400 / Math.max(first.width, first.height));
  const width = Math.max(1, Math.round(first.width * scale)), height = Math.max(1, Math.round(first.height * scale));
  const channels = [];
  const { fromArrayBuffer } = await import('geotiff');
  for (const band of ['B04', 'B03', 'B02']) {
    const tiff = await fromArrayBuffer(await bands[band].file.arrayBuffer());
    const image = await tiff.getImage();
    const raster = (await image.readRasters({ samples: [0], width, height }))[0];
    channels.push({ values: raster, noData: image.getGDALNoData() });
  }
  const display = displayCanvas(width, height, channels, { mode: 'enhanced' });
  return { name: 'Sentinel-2 · 13 optical bands', files: orderedOpticalFiles(bands), opticalBands: opticalMetadata(bands), bandInputs: { ...bands }, bandOrder: [...OPTICAL_BANDS], isBandSet: true, bands: 13, width: first.width, height: first.height, crs: first.crs, resolution: first.resolution, bbox: first.bbox, alignmentVerified: Boolean(first.crs && first.transform), bandLabel: 'RGB · B04 / B03 / B02', ...display };
}
