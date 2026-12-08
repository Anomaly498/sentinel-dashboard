# Backend developer handoff

This ZIP contains the latest React/Vite frontend source, including both collapsible evaluation sections.

## Start locally
Install Node.js 22 or newer, then run:

```sh
npm ci
npm run dev
```

Open http://localhost:3000. Run `npm test` for the tests and `npm run build` for production output.

## Connect your Python backend
Read `docs/API_CONTRACT.md` first, then `README.md`.
The adapter in `src/services/pythonBackend.js` describes an optional HTTP facade; map it to your actual existing Python routes. Configure `VITE_DSEN2_API_BASE_URL` using `.env.example`, then restart/rebuild. No endpoint or secret is configured in this ZIP.

Use your existing model_noSARcarl.hdf5 checkpoint and preprocessing. The model requires 13 separate ordered single-band optical rasters; no SAR is used. Reference and cloud mask are separate evaluation inputs. Scientific display calibration must be confirmed; Enhanced Preview never changes raw TIFF values or metrics.

Model weights, Python implementation, datasets, node_modules, Git history and ChatGPT hosting identity are not included. No inference results are fabricated. Do not put API secrets in public VITE variables.

Source revision: a4e49f338e31b32c2431cfd4bcc02d0502c5bec5
