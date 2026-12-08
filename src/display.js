// Display derivatives only. Never write into source arrays or create a model TIFF.
export const RGB_BANDS = Object.freeze(['B04', 'B03', 'B02']);
export const DISPLAY_MODES = Object.freeze(['enhanced', 'scientific']);
export const defaultDisplaySettings = () => ({ min: '0', max: '1', originalScale: '', originalOffset: '0', reconstructedScale: '', reconstructedOffset: '0', confirmedFor: null });
export function displayConfirmationKey(scene, processing, settings) {
  return JSON.stringify([scene?.id || null, processing?.runId || null, ...['min', 'max', 'originalScale', 'originalOffset', 'reconstructedScale', 'reconstructedOffset'].map(key => settings[key])]);
}
export function validateDisplaySettings(settings) {
  const read = key => { if (settings?.[key] === '' || settings?.[key] == null || !Number.isFinite(Number(settings[key]))) throw new Error('Set finite reflectance display limits, scales and offsets.'); return Number(settings[key]); };
  const min = read('min'), max = read('max');
  if (max <= min || !Number.isFinite(max - min)) throw new Error('The shared reflectance maximum must exceed its minimum.');
  const roles = {};
  for (const role of ['original', 'reconstructed']) {
    const scale = read(`${role}Scale`), offset = read(`${role}Offset`);
    if (scale <= 0) throw new Error('Raw-to-reflectance scales must be positive.');
    roles[role] = { scale, offset };
  }
  return { min, max, ...roles };
}
export function scientificDisplayReadiness(scene, processing, settings) {
  if (!scene?.id || processing?.status !== 'succeeded' || processing.sceneId !== scene.id || !processing.runId || !processing.result?.file) return 'Successful inference for the current scene is required for Scientific View.';
  if (processing.result.bands !== 13) return 'Scientific View requires the actual 13-band optical reconstruction.';
  try { validateDisplaySettings(settings); } catch (error) { return error.message; }
  if (settings.confirmedFor !== displayConfirmationKey(scene, processing, settings)) return 'Confirm raw-to-reflectance scaling and the shared display range for this scene and run.';
  return null;
}
const valid = (value, noData) => Number.isFinite(value) && value !== noData;
export function percentileLimits(values, noData) {
  const sample = [], stride = Math.max(1, Math.floor(values.length / 20000));
  for (let i = 0; i < values.length; i += stride) if (valid(values[i], noData)) sample.push(values[i]);
  sample.sort((a, b) => a - b); // Sorts a new array, never source pixels.
  return sample.length ? { low: sample[Math.floor(sample.length * .02)], high: sample[Math.floor(sample.length * .98)] } : null;
}
export function composeDisplayRgb(channels, { mode = 'enhanced', calibration } = {}) {
  if (!DISPLAY_MODES.includes(mode) || channels?.length !== 3 || channels.some(c => !c?.values || c.values.length !== channels[0].values.length)) throw new Error('Three equally sized RGB display channels are required.');
  if (mode === 'scientific' && (!calibration || !Number.isFinite(calibration.min) || !Number.isFinite(calibration.max) || calibration.max <= calibration.min || !Number.isFinite(calibration.max - calibration.min) || !Number.isFinite(calibration.scale) || calibration.scale <= 0 || !Number.isFinite(calibration.offset))) throw new Error('Scientific display requires an explicit fixed reflectance range and raw-to-reflectance calibration.');
  const limits = mode === 'enhanced' ? channels.map(c => percentileLimits(c.values, c.noData)) : null;
  const data = new Uint8ClampedArray(channels[0].values.length * 4);
  for (let i = 0; i < channels[0].values.length; i++) {
    let opaque = true;
    channels.forEach((channel, index) => {
      const raw = channel.values[i];
      if (!valid(raw, channel.noData)) { opaque = false; return; }
      if (mode === 'enhanced') {
        const range = limits[index];
        data[i * 4 + index] = range ? Math.max(0, Math.min(255, (raw - range.low) / (range.high - range.low || 1) * 255)) : 0;
      } else {
        const reflectance = raw * calibration.scale + calibration.offset;
        if (!Number.isFinite(reflectance)) throw new Error('Reflectance display scaling produced a non-finite value. Check the display settings.');
        data[i * 4 + index] = Math.max(0, Math.min(255, (reflectance - calibration.min) / (calibration.max - calibration.min) * 255));
      }
    });
    data[i * 4 + 3] = opaque ? 255 : 0;
  }
  return { data, mode, limits }; // New RGBA8 buffer; source spectral arrays stay untouched.
}
export function displayCanvas(width, height, channels, options) {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d'); if (!context) throw new Error('The browser could not create a display preview.');
  const image = context.createImageData(width, height), composed = composeDisplayRgb(channels, options);
  if (composed.data.length !== image.data.length) throw new Error('Display dimensions do not match the RGB channels.');
  image.data.set(composed.data); context.putImageData(image, 0, 0);
  return { url: canvas.toDataURL('image/png'), displayMode: composed.mode, displayLimits: composed.limits };
}
