import { assertTiff, assignBandFiles, inspectSingleBand, validateBandGrid, prepareOpticalScene } from '../optical.js';
import { readImagery, disposeImagery } from '../imagery.js';
import { throwIfAborted } from './errors.js';

export const localInputService = {
  async inspectBands({ selected, slot, draft, signal, onProgress = () => {} }) {
    throwIfAborted(signal);
    const assignments = assignBandFiles(selected, slot), pending = {}, entries = Object.entries(assignments);
    for (const [index, [band, file]] of entries.entries()) {
      throwIfAborted(signal); onProgress(`Checking ${band} (${index + 1} / ${entries.length})`);
      pending[band] = await inspectSingleBand(file);
    }
    throwIfAborted(signal); const next = { ...draft, ...pending }; validateBandGrid(next, false); return next;
  },
  async prepareScene({ bands, signal }) {
    throwIfAborted(signal); const scene = await prepareOpticalScene(bands);
    if (signal?.aborted) { disposeImagery(scene); throwIfAborted(signal); }
    return { ...scene, id: crypto.randomUUID() };
  },
  async readAuxiliary({ role, file, signal }) {
    throwIfAborted(signal); assertTiff(file);
    if (!['reference', 'mask'].includes(role)) throw new Error('Unknown evaluation input role.');
    if (role === 'mask') await inspectSingleBand(file);
    const item = await readImagery(file);
    if (signal?.aborted) { disposeImagery(item); throwIfAborted(signal); }
    return { ...item, id: crypto.randomUUID() };
  }
};
