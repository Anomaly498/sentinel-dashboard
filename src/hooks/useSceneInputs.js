import { useEffect, useRef, useState } from 'react';
import { localInputService } from '../services/localInputs.js';
import { disposeImagery, readImagery } from '../imagery.js';
import { errorDetails } from '../services/errors.js';
const initial = () => ({ status: 'idle', step: null, message: '', error: null });

export function useSceneInputs({ service = localInputService } = {}) {
  const [files, setFiles] = useState({}); const filesRef = useRef(files);
  const [bandDraft, setBandDraft] = useState({}); const draftRef = useRef(bandDraft);
  const [inputState, setInputState] = useState(initial); const task = useRef(null);
  const commitFiles = next => { filesRef.current = next; setFiles(next); };
  const commitDraft = next => { draftRef.current = next; setBandDraft(next); };
  useEffect(() => () => { task.current?.abort(); task.current = null; Object.values(filesRef.current).forEach(disposeImagery); }, []);
  async function operation(step, message, work, commit) {
    if (task.current) return null;
    const controller = new AbortController(); task.current = controller;
    setInputState({ status: 'running', step, message, error: null });
    try {
      const result = await work(controller.signal, text => { if (task.current === controller) setInputState({ status: 'running', step, message: text, error: null }); });
      if (controller.signal.aborted || task.current !== controller) { disposeImagery(result); return null; }
      commit(result); setInputState({ status: 'succeeded', step, message: step === 'validation' ? 'Selected bands passed local file checks.' : 'Local raster preview is ready. Model preprocessing has not run.', error: null }); return result;
    } catch (error) {
      if (task.current === controller) setInputState({ status: error.name === 'AbortError' ? 'cancelled' : 'failed', step, message: error.message, error: errorDetails(error) });
      return null;
    } finally { if (task.current === controller) task.current = null; }
  }
  const addBands = (selected, slot) => operation('validation', 'Inspecting selected band files locally…', (signal, onProgress) => service.inspectBands({ selected, slot, draft: draftRef.current, signal, onProgress }), commitDraft);
  const confirmBands = () => operation('preview', 'Preparing local B04 / B03 / B02 preview…', signal => service.prepareScene({ bands: draftRef.current, signal }), item => { disposeImagery(filesRef.current.scene); commitFiles({ ...filesRef.current, scene: item }); });
  const importStack = (getFile) => operation('preview', 'Reading the stacked GeoTIFF locally…', async signal => {
    const file = await getFile(signal);
    if (!/\.tiff?$/i.test(file.name)) throw new Error('Choose a .tif or .tiff file.');
    const image = await readImagery(file);
    return { ...image, id: crypto.randomUUID(), previewOnly: true };
  }, item => {
    disposeImagery(filesRef.current.scene);
    commitFiles({ ...filesRef.current, scene: item });
    commitDraft({});
  });
  const importAuxiliary = (role, selected) => operation('preview', 'Reading the evaluation input locally…', signal => {
    if (selected.length !== 1) throw new Error('Choose exactly one file for this input.');
    return service.readAuxiliary({ role, file: selected[0], signal });
  }, item => { disposeImagery(filesRef.current[role]); commitFiles({ ...filesRef.current, [role]: item }); });
  const removeBand = band => { const next = { ...draftRef.current }; delete next[band]; commitDraft(next); setInputState(initial()); };
  const remove = role => { disposeImagery(filesRef.current[role]); const next = { ...filesRef.current }; delete next[role]; commitFiles(next); if (role === 'scene') commitDraft({}); setInputState(initial()); };
  const reset = () => { task.current?.abort(); task.current = null; Object.values(filesRef.current).forEach(disposeImagery); commitFiles({}); commitDraft({}); setInputState(initial()); };
  return { files, filesRef, bandDraft, inputState, busy: inputState.status === 'running', clearInputState: () => { if (!task.current) setInputState(initial()); }, addBands, confirmBands, importStack, importAuxiliary, removeBand, remove, reset };
}
