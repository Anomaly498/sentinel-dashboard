import { createPythonBackend } from './pythonBackend.js';
// Opt in only after your real Python API implements the documented facade.
// VITE_* values are public. Never put model-service secrets here.
const baseUrl = import.meta.env?.VITE_DSEN2_API_BASE_URL?.trim();
let service = null; let error = null;
try { if (baseUrl) service = createPythonBackend({ baseUrl }); } catch (failure) { error = failure.message; }
export const reconstructionService = service;
export const serviceConfigurationError = error;
