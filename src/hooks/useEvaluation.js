import { useEffect, useRef, useState } from 'react';
import { defaultEvaluationSettings, evaluationKey, evaluationReadiness } from '../evaluation.js';
import { rasterEvaluationService, assertEvaluationReport } from '../services/evaluationService.js';
import { errorDetails, isCancellation } from '../services/errors.js';

export function useEvaluation({ scene, processing, reference, mask, onReportChange, onStatusChange, service = rasterEvaluationService }) {
  const [settings, setSettings] = useState(defaultEvaluationSettings);
  const [report, setReport] = useState(null); const [state, setState] = useState({ status: 'idle', message: '', error: null });
  const controller = useRef(null); const key = evaluationKey({ scene, processing, reference, mask, settings });
  const keyRef = useRef(key); keyRef.current = key;
  useEffect(() => { controller.current?.abort(); controller.current = null; setReport(null); setState({ status: 'idle', message: '', error: null }); onReportChange(null); onStatusChange?.({ stage: 'evaluation', status: 'idle', message: 'Requires an actual reconstruction, an aligned reference and confirmed calibration.' }); }, [key, onReportChange, onStatusChange]);
  useEffect(() => () => controller.current?.abort(), []);
  const readiness = evaluationReadiness({ scene, processing, reference, settings }) || (!service?.evaluate ? 'Evaluation service unavailable.' : null);
  const publish = next => { setState(next); onStatusChange?.({ stage: 'evaluation', ...next, source: service.kind || 'evaluation-service' }); };
  const evaluate = async () => {
    if (readiness || controller.current) return null;
    const abort = new AbortController(); controller.current = abort;
    setReport(null); onReportChange(null); publish({ status: 'running', message: 'Reading actual raster values…', error: null });
    const valid = () => keyRef.current === key && controller.current === abort;
    try {
      const result = await service.evaluate({ scene, processing, reference, mask, settings, signal: abort.signal, onProgress: message => { if (valid()) publish({ status: 'running', message, error: null }); } });
      if (!valid() || abort.signal.aborted) return null;
      assertEvaluationReport(result, { scene, processing, reference, mask, settings });
      setReport(result); onReportChange(result); publish({ status: 'succeeded', message: 'Evaluation completed from actual aligned raster values.', error: null }); return result;
    } catch (error) {
      if (valid()) publish({ status: isCancellation(error) ? 'cancelled' : 'failed', message: error.message, error: errorDetails(error) }); return null;
    } finally { if (controller.current === abort) controller.current = null; }
  };
  return { settings, setSettings, report: report?.key === key ? report : null, state, readiness, evaluate, cancel: () => controller.current?.abort() };
}
