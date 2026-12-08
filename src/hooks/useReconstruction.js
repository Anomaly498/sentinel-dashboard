import { useEffect, useRef, useState } from 'react';
import { initialInference, executeInference, disposeInference } from '../inference.js';
import { initialWorkflow, updateWorkflow } from '../workflow.js';
import { reconstructionService } from '../services/config.js';

export function useReconstruction(scene, service = reconstructionService) {
  const connected = typeof service?.reconstruct === 'function';
  const [processing, setProcessing] = useState(() => initialInference(scene?.id, connected));
  const [workflow, setWorkflow] = useState(() => initialWorkflow(connected));
  const currentScene = useRef(scene?.id); currentScene.current = scene?.id;
  const stateRef = useRef(processing); stateRef.current = processing;
  const task = useRef(null); const epoch = useRef(0);
  useEffect(() => {
    epoch.current++; task.current?.abort(); task.current = null; disposeInference(stateRef.current);
    setProcessing(initialInference(scene?.id, connected)); setWorkflow(initialWorkflow(connected));
    return () => { epoch.current++; task.current?.abort(); task.current = null; disposeInference(stateRef.current); };
  }, [scene?.id, connected, service]);
  const run = async () => {
    if (!scene || scene.previewOnly || !connected || task.current) return null;
    const token = ++epoch.current, controller = new AbortController(); task.current = controller;
    disposeInference(stateRef.current); setWorkflow(initialWorkflow(connected));
    const isCurrent = () => epoch.current === token && currentScene.current === scene.id;
    const state = await executeInference({ scene, service, signal: controller.signal, onState: next => { if (isCurrent()) { stateRef.current = next; setProcessing(next); } }, onStage: event => { if (isCurrent()) setWorkflow(old => updateWorkflow(old, event)); } });
    if (task.current === controller) task.current = null;
    if (!isCurrent()) { disposeInference(state); return null; }
    return state;
  };
  // Mismatched identities are hidden even before effect cleanup runs.
  const active = processing.sceneId === (scene?.id || null) ? processing : initialInference(scene?.id, connected);
  return { connected, processing: active, workflow: processing.sceneId === (scene?.id || null) ? workflow : initialWorkflow(connected), run, cancel: () => task.current?.abort() };
}
