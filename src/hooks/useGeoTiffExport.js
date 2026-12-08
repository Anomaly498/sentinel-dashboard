import { useEffect, useRef, useState } from 'react';
import { reconstructionAvailable } from '../inference.js';
import { reconstructionService } from '../services/config.js';
import { downloadFile } from '../imagery.js';
import { prepareGeoTiffExport } from '../services/exportService.js';
import { errorDetails, isCancellation } from '../services/errors.js';
const initial = connected => ({ stage: 'export', status: connected ? 'idle' : 'unavailable', message: connected ? 'Requires a successful reconstruction.' : 'Python export service not configured.', progress: null });

export function useGeoTiffExport({ scene, processing, service = reconstructionService, save = downloadFile }) {
  const connected = typeof service?.exportGeoTiff === 'function';
  const [state, setState] = useState(() => initial(connected)); const task = useRef(null);
  const key = `${scene?.id || ''}:${processing.runId || ''}:${processing.status}`; const keyRef = useRef(key); keyRef.current = key;
  useEffect(() => { task.current?.abort(); task.current = null; setState(initial(connected)); return () => { task.current?.abort(); task.current = null; }; }, [key, connected, service]);
  const available = connected && reconstructionAvailable(scene, processing);
  const run = async () => {
    if (!available || task.current) return;
    const controller = new AbortController(); task.current = controller;
    const current = () => keyRef.current === key && task.current === controller;
    setState({ stage: 'export', status: 'running', message: 'Requesting a real GeoTIFF export.', progress: null });
    try {
      const file = await prepareGeoTiffExport({ scene, processing, service, signal: controller.signal, onStage: event => { if (current() && event.stage === 'export') setState(event); } });
      if (!current() || controller.signal.aborted) return;
      if (!(file instanceof Blob) || !file.size || !/\.tiff?$/i.test(file.name || '')) throw new Error('Export service did not return a GeoTIFF file.');
      save(file); setState({ stage: 'export', status: 'succeeded', message: 'Validated GeoTIFF received. Browser download requested.', progress: null });
    } catch (error) {
      if (current()) setState({ stage: 'export', status: isCancellation(error) ? 'cancelled' : 'failed', message: error.message, error: errorDetails(error), progress: null });
    } finally { if (task.current === controller) task.current = null; }
  };
  return { state, available, run, cancel: () => task.current?.abort() };
}
