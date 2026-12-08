import { displayCanvas } from './display.js';

export const formatBytes = (n) => n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
const MAX_BYTES = 150 * 1024 * 1024;

export async function readImagery(file) {
  if (!file) throw new Error('Choose an image file.');
  if (file.size > MAX_BYTES) throw new Error('This browser preview supports files up to 150 MB. Use a cropped scene or a smaller tile.');
  const ext = file.name.split('.').pop().toLowerCase();
  if (!['tif', 'tiff', 'png', 'jpg', 'jpeg', 'webp'].includes(ext)) throw new Error('Unsupported file. Choose a GeoTIFF, PNG, JPEG, or WebP image.');
  const base = { file, name: file.name, size: formatBytes(file.size), isTiff: ['tif', 'tiff'].includes(ext) };
  if (base.isTiff) {
    try {
      const { fromArrayBuffer } = await import('geotiff');
      const tiff = await fromArrayBuffer(await file.arrayBuffer());
      const image = await tiff.getImage();
      const width = image.getWidth(), height = image.getHeight(), bands = image.getSamplesPerPixel();
      const keys = image.getGeoKeys() ?? {};
      const crs = keys.ProjectedCSTypeGeoKey || keys.GeographicTypeGeoKey;
      let resolution = null, bbox = null;
      try { resolution = image.getResolution().slice(0, 2).map(Math.abs); bbox = image.getBoundingBox(); } catch { /* Non-georeferenced TIFF. */ }
      // The native 13-band Sentinel-2 order uses B04, B03, B02 at indices 3, 2, 1.
      const rgb = bands >= 13 ? [3, 2, 1] : bands >= 3 ? [0, 1, 2] : [0, 0, 0];
      const scale = Math.min(1, 1400 / Math.max(width, height));
      const pw = Math.max(1, Math.round(width * scale)), ph = Math.max(1, Math.round(height * scale));
      const unique = [...new Set(rgb)];
      const raster = await image.readRasters({ samples: unique, width: pw, height: ph });
      const channels = rgb.map(band => ({ values: raster[unique.indexOf(band)], noData: image.getGDALNoData() }));
      const display = displayCanvas(pw, ph, channels, { mode: 'enhanced' });
      return { ...base, width, height, bands, crs: crs && crs !== 32767 ? `EPSG:${crs}` : null, resolution, bbox,
        bandLabel: bands >= 13 ? 'RGB · B04 / B03 / B02' : bands >= 3 ? 'RGB · first 3 bands' : 'Single-band preview', ...display };
    } catch (error) {
      throw new Error(`Could not decode this TIFF. ${error.message.includes('memory') ? 'Try a smaller tile.' : 'Check that it is a valid, supported TIFF file.'}`);
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url; await image.decode();
    return { ...base, width: image.naturalWidth, height: image.naturalHeight, bands: null, crs: null, resolution: null, bbox: null, bandLabel: 'RGB preview · display only', url };
  } catch { URL.revokeObjectURL(url); throw new Error('This image could not be read. Choose a valid image file.'); }
}

export function disposeImagery(item) { if (item?.url?.startsWith('blob:')) URL.revokeObjectURL(item.url); }
export function downloadFile(file) {
  const url = URL.createObjectURL(file); const a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
