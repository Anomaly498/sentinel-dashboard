import { reconstructionAvailable } from '../inference.js';
import { openEvaluationRaster, assertAligned } from '../evaluation.js';
import { throwIfAborted } from './errors.js';

export async function prepareGeoTiffExport({ scene, processing, service, signal, onStage = () => {} }) {
  throwIfAborted(signal);
  if (!reconstructionAvailable(scene, processing)) throw new Error('A successful reconstruction for the current scene is required for export.');
  if (!service?.exportGeoTiff) throw new Error('Python export service is not configured.');
  const file = await service.exportGeoTiff({ scene, processing, signal, onStage });
  throwIfAborted(signal);
  if (!(file instanceof Blob) || !file.size || !/\.tiff?$/i.test(file.name || '')) throw new Error('Export service did not return a GeoTIFF file.');
  onStage({ stage: 'export', status: 'running', message: 'Checking the exported GeoTIFF against the actual reconstruction grid.', source: 'local' });
  const [output, exported] = await Promise.all([openEvaluationRaster(processing.result.file, 13, 'Reconstruction'), openEvaluationRaster(file, 13, 'Export')]);
  assertAligned(output, exported, 'Export'); throwIfAborted(signal);
  return file;
}
