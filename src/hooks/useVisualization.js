import { useEffect, useRef, useState } from 'react';
import { defaultDisplaySettings, displayConfirmationKey, scientificDisplayReadiness } from '../display.js';
import { reconstructionAvailable } from '../inference.js';
import { rasterDisplayService } from '../services/displayService.js';

export function useVisualization(scene, processing, service = rasterDisplayService) {
  const [mode, setMode] = useState('enhanced'); const [attempt, setAttempt] = useState(0); const [settings, setSettings] = useState(defaultDisplaySettings);
  const [render, setRender] = useState({ key: null, status: 'idle', pair: null, message: '' });
  const ready = reconstructionAvailable(scene, processing);
  const identity = `${scene?.id || ''}:${processing.runId || ''}`;
  const key = `${mode}:${attempt}:${displayConfirmationKey(scene, processing, settings)}`;
  const keyRef = useRef(key); keyRef.current = key;
  const reason = scientificDisplayReadiness(scene, processing, settings);
  useEffect(() => { setMode('enhanced'); }, [identity]);
  useEffect(() => {
    const controller = new AbortController();
    if (mode !== 'scientific' || reason || !ready) { setRender({ key, status: 'idle', pair: null, message: '' }); return () => controller.abort(); }
    setRender({ key, status: 'running', pair: null, message: 'Rendering fixed reflectance previews locally…' });
    service.scientificPair({ scene, processing, settings, signal: controller.signal }).then(pair => {
      if (!controller.signal.aborted && keyRef.current === key) setRender({ key, status: 'succeeded', pair, message: 'Both images use the same fixed reflectance display range.' });
    }).catch(error => { if (!controller.signal.aborted && keyRef.current === key) setRender({ key, status: 'failed', pair: null, message: error.message }); });
    return () => controller.abort();
  }, [key, reason, ready, service]);
  const current = render.key === key ? render : { status: 'idle', pair: null, message: '' };
  return { mode, setMode, retry: () => setAttempt(value => value + 1), settings, setSettings, readiness: reason, state: current,
    original: mode === 'enhanced' ? scene || null : current.pair?.original || null,
    reconstructed: mode === 'enhanced' ? ready ? processing.result : null : ready ? current.pair?.reconstructed || null : null,
    reset: () => { setMode('enhanced'); setSettings(defaultDisplaySettings()); }
  };
}
