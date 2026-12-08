import { RGB_BANDS, displayCanvas, validateDisplaySettings, scientificDisplayReadiness } from '../display.js';
import { reconstructionAvailable } from '../inference.js';
import { throwIfAborted } from './errors.js';

async function scientificRaster(item, calibration, signal) {
  throwIfAborted(signal);
  const { fromArrayBuffer } = await import('geotiff');
  const factor = Math.min(1, 1400 / Math.max(item.width, item.height));
  const width = Math.max(1, Math.round(item.width * factor)), height = Math.max(1, Math.round(item.height * factor));
  const options = { width, height, resampleMethod: 'nearest' }; const channels = [];
  if (item.isBandSet) {
    for (const band of RGB_BANDS) {
      const file = item.bandInputs?.[band]?.file;
      if (!file) throw new Error(`The uploaded ${band} raster is required for Scientific View.`);
      const tiff = await fromArrayBuffer(await file.arrayBuffer()); throwIfAborted(signal);
      const image = await tiff.getImage();
      if (image.getSamplesPerPixel() !== 1 || image.getWidth() !== item.width || image.getHeight() !== item.height) throw new Error('Original RGB raster metadata changed or does not match the scene.');
      channels.push({ values: (await image.readRasters({ ...options, samples: [0] }))[0], noData: image.getGDALNoData() }); throwIfAborted(signal);
    }
  } else {
    const tiff = await fromArrayBuffer(await item.file.arrayBuffer()); throwIfAborted(signal);
    const image = await tiff.getImage();
    if (image.getSamplesPerPixel() !== 13 || image.getWidth() !== item.width || image.getHeight() !== item.height) throw new Error('Scientific View requires the actual 13-band reconstruction, with matching metadata.');
    const values = await image.readRasters({ ...options, samples: [3, 2, 1] }); throwIfAborted(signal);
    for (const band of values) channels.push({ values: band, noData: image.getGDALNoData() });
  }
  throwIfAborted(signal);
  // Copy only the presentation object; retain exact source File references.
  return { ...item, ...displayCanvas(width, height, channels, { mode: 'scientific', calibration }) };
}
export const rasterDisplayService = {
  async scientificPair({ scene, processing, settings, signal }) {
    if (!reconstructionAvailable(scene, processing)) throw new Error('An actual successful reconstruction is required for Scientific View.');
    const reason = scientificDisplayReadiness(scene, processing, settings); if (reason) throw new Error(reason);
    const config = validateDisplaySettings(settings);
    const original = await scientificRaster(scene, { min: config.min, max: config.max, ...config.original }, signal);
    const reconstructed = await scientificRaster(processing.result, { min: config.min, max: config.max, ...config.reconstructed }, signal);
    throwIfAborted(signal);
    return { original, reconstructed };
  }
};
