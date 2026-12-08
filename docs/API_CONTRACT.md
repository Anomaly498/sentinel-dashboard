# DSen2-CR frontend / Python integration contract

## Scope and status

This repository contains the frontend only. No Python backend, checkpoint, model architecture, normalization routine, training code or weights have been replaced or implemented here. The checkpoint remains **model_noSARcarl.hdf5** and uses **no SAR**. No real service endpoint or credentials were provided. The published build is intentionally disconnected.

The HTTP routes below are an **optional integration facade implemented by the frontend adapter**, not a claim about your existing backend. Either wrap your existing Python functions with this facade or translate their actual routes/responses in `src/services/pythonBackend.js`. Do not change the model to fit a UI response schema. No mock mode or synthetic predictions ship in the app.

## Configuration and architecture

Set `VITE_DSEN2_API_BASE_URL` to the real API prefix (for example a reverse-proxied `/api/`) in your build environment and rebuild. Leave it unset to disable model requests. See `.env.example`. A configured URL means configured, not healthy or model loaded; failures are shown when requested.

- `src/App.jsx`, `BandUpload.jsx`, `EvaluationPanel.jsx`, `WorkflowStatus.jsx`: presentation and user actions.
- `src/hooks/useSceneInputs.js`, `useReconstruction.js`, `useEvaluation.js`, `useGeoTiffExport.js`: React state, cancellation, lifetime and stale-result guards.
- `src/services/config.js`: explicit service configuration/injection boundary.
- `src/services/http.js`: fetch, JSON/binary responses, aborts, timeout, structured errors. No model logic.
- `src/services/pythonBackend.js`: optional Python HTTP facade translation and real job polling.
- `src/services/localInputs.js`: actual browser TIFF inspection and preview. These are not model preprocessing.
- `src/services/evaluationService.js`: replaceable evaluator; defaults to the existing full-resolution local raw-raster calculator.
- `src/services/exportService.js`: validates an export against the actual reconstruction grid before requesting a browser download.
- `src/optical.js`, `src/inference.js`, `src/evaluation.js`: raster, provenance and scientific validation/calculation; independent of React.

The hooks accept an injected service object so an existing Python API can use a custom adapter without changing components. Required adapter signatures:

```js
reconstruct({ checkpoint, sceneId, files, signal, onStage })
// Resolves ONLY after real inference and artifact retrieval:
// { status: 'succeeded', checkpoint, sceneId, runId, file: File,
//   backendSceneId, artifactId }

exportGeoTiff({ scene, processing, signal, onStage }) // resolves File

evaluate({ scene, processing, reference, mask, settings, signal, onProgress })
// resolves the report defined below; local raw-raster evaluator is default
```

`files` is the 13 original File objects in canonical order, never stretched preview pixels. `sceneId` is the browser's input identity; `backendSceneId` is a separate server identifier. `runId` is issued by the real backend. Adapter events have `{stage, status, message, progress?, source?}`. `stage` is upload, validation, preprocessing, inference, reconstruction, evaluation or export; `status` is idle, unavailable, pending, running, succeeded, failed or cancelled. Only emit completion after real completion. Optional `progress` is `{completed, total, unit}` with finite `0 <= completed <= total`, positive total and meaningful unit; it must come from actual work counters. Omit when unknown. No timer-derived progress.

## Input rasters

Scene model input is exactly **13 separate single-band TIFF / GeoTIFF files**, in this order:

`B01, B02, B03, B04, B05, B06, B07, B08, B8A, B09, B10, B11, B12`.

A single multiband scene GeoTIFF, RGB PNG/JPEG, JP2 or radar file is not supported by this frontend. Files must be distinct, have matching pixel dimensions, CRS and grid. Browser preview limit is 150 MiB per file. The backend must enforce its own per-file/total limits and validate decoded content. Native Sentinel-2 resolutions differ: prepare aligned tiles before selecting files. Plain TIFFs can be previewed with an explicit unverified alignment state; the backend must reject inputs whose alignment cannot be established for inference.

Server validation must independently check band identity/order, raster values, NoData, alignment, calibration, tile shape, model constraints and permissions. Client checks are not a substitute. Preprocessing must call your existing checkpoint-specific routines (scaling, clipping, normalization, padding, tiling and inverse transforms as applicable). This frontend intentionally assumes no numerical preprocessing constants and never sends display-stretched RGB to the model. Return validation failures instead of silently guessing calibration or reordering bands.

Evaluation inputs remain separate and never enter the optical model payload:

- **Reference:** cloud-free 13-band TIFF in canonical order; required for all quantitative evaluation, optional for reconstruction. Same dimensions, known CRS, affine pixel grid and compatible calibrated units as the output.
- **Mask:** optional trustworthy single-band binary pixel mask; 0 clear, explicitly selected 1 or 255 cloud. Upload alone is not validation. Confirm provenance/semantics, then validate actual dimensions, CRS, grid, labels and NoData. A scalar cloud fraction, probability raster or unconverted class map cannot unlock regional metrics.

## Optional HTTP facade

All paths are relative to the configured prefix. HTTPS is required for a remote API from the HTTPS public site. JSON uses camelCase. Replies echo `checkpoint`, `clientSceneId` and server `sceneId`; every reply is checked against the active request. All successful nonbinary replies use JSON. An artifact download returns actual TIFF bytes, never an HTML page, poster, preview URL or JSON score object.

| Request | Body | Required result |
| --- | --- | --- |
| `POST v1/scenes` | multipart described below | completed upload receipt |
| `POST v1/scenes/{sceneId}/validation` | `{checkpoint, clientSceneId}` | validation job |
| `POST v1/scenes/{sceneId}/preprocessing` | `{checkpoint, clientSceneId}` | preprocessing job |
| `POST v1/reconstructions` | `{checkpoint, clientSceneId, sceneId, preprocessingId}` | inference job |
| `GET v1/jobs/{jobId}` | none | same job identity and latest actual status |
| `GET {artifact.downloadPath}` | none | TIFF bytes |
| `POST v1/reconstructions/{runId}/exports` | `{checkpoint, clientSceneId, sceneId, format: 'GTiff'}` | export job |

### Upload

Browser creates FormData and lets fetch set the multipart boundary. A `manifest` text field contains JSON `{checkpoint, clientSceneId, bandOrder}`. There is exactly one file field per optical band: `band_B01`, `band_B02`, ... `band_B08`, `band_B8A`, ... `band_B12`. Python should construct its ordered input list from the declared canonical order, not multipart or filesystem ordering. Reference/mask are not included.

A successful receipt contains `{status: 'succeeded', checkpoint, clientSceneId, sceneId, bandOrder}`. This acknowledges storage of all 13 files only; it does not imply valid/preprocessed inputs or inference success. Upload is indeterminate until this receipt; no upload percentage is estimated.

### Jobs

Submission returns HTTP 200 or 202 with the full job envelope; 202 without a JSON envelope is invalid. Polling uses the **same** jobId and identity:

```js
{
  jobId: 'server-issued-job-id',
  checkpoint: 'model_noSARcarl.hdf5',
  clientSceneId: 'echo-browser-scene-id',
  sceneId: 'server-scene-id',
  stage: 'preprocessing', // validation, preprocessing, inference or export
  status: 'pending', // pending | running | succeeded | failed | cancelled
  // Optional message: plain string from real processing activity.
  // Optional progress: real {completed, total, unit}; omit if unknown.
  // result: present only on success, stage-dependent fields below.
  // error: {code, message, requestId?} on failure.
}
```

No percentage, prediction or metric values in this example are experimental data. Stage results:

- Validation success: `{valid: true}` only after complete server-side validation.
- Preprocessing success: `{preprocessingId, bandOrder}` issued after your actual preprocessing routine completed. The server must bind this receipt to scene/checkpoint and model-specific preprocessing configuration.
- Inference success: `{runId, artifact}` only after the unchanged pretrained model finished and a complete artifact exists.
- Export success: `{artifact}` for the requested run, only after real geospatial export.

Dependent calls are sequential; a failed stage prevents later submissions. Polling defaults to 1.5 seconds with a 30-minute job-wait limit. A single HTTP request times out after 120 seconds. These are waiting policies, not processing estimates. Adjust adapter options for your workloads. Numeric progress is rendered only when the backend supplies valid counters.

### Reconstruction / export artifacts

`artifact` contains `{id, runId, filename, downloadPath, width, height, bands: 13, crs, bandOrder}`. `crs` must be a known EPSG string matching actual GeoTIFF metadata. `downloadPath` is a relative path within the configured API prefix (e.g. `v1/artifacts/<id>/download`). Absolute URLs, paths escaping the prefix and redirects are rejected. If storage uses signed URLs on another origin, proxy those bytes through the facade or explicitly implement that transport in a reviewed custom adapter.

TIFF bytes must contain 13 bands in the canonical optical order, actual dimensions, CRS, a valid affine pixel transform, and appropriate NoData metadata. Artifact runId must match the completed run. Output values must be your actual reconstructed optical values with documented scale/offset and units; do not substitute a stretched RGB preview. The adapter decodes the TIFF and verifies channel count and geospatial metadata before display. Reconstructed unlocks only after a successful current-scene/checkpoint/run response and decoding. Compare retains the existing dimension/CRS/extent checks. Quantitative evaluation additionally requires pixel-level alignment. Export validates its actual pixel grid against the actual reconstruction before requesting a browser download; the UI does not claim the user saved the file to disk.

## Evaluation adapter and report

Evaluation currently runs through `rasterEvaluationService.evaluate` in the browser using actual uploaded cloudy/reference/mask pixels and the actual backend reconstruction artifact. It does **not** call a presumed Python evaluation endpoint or upload reference/mask to an inference endpoint. A future Python evaluation adapter may upload these separately and call the existing Python evaluation implementation. Map its actual API in the service module; do not introduce an endpoint in the components. The same guards/calibration/report contract must apply server-side.

The exact executable report schema is the return value of `evaluateSample` in `src/evaluation.js`:

- `key`: current `evaluationKey` binding scene, processing status/run, reference, mask and complete settings.
- `evaluatedAt`, `width`, `height`, canonical `bandOrder`, `calibration` (units, positive PSNR dataRange, cloudy/reconstructed/reference scale and offset).
- `provenance`: source, sceneId, runId, checkpoint, referenceId, referenceName and maskId (settings are bound by the report key). IDs must match the active inputs, including the optional mask.
- `maskValidation`: validated/unavailable/invalid with reason and actual cloudPixels count when validated; never include the pixel mask array in the report JSON.
- `wholeImage` and `cloudRegion`: separate `{status, reason, perBand, summary}` objects. Available scopes contain ordered 13-band rows and a pooled sample summary. An unavailable cloud-region scope uses empty rows and null summary; a whole-image scope with zero valid support retains all 13 rows and a summary with count zero and null metrics. Never fill regional values from whole-image scores.
- Each row/summary: validBandPixels, cloudyMAE, reconstructedMAE, maeImprovement, improvementPercent, reconstructedRMSE, psnr, psnrStatus and bias; each row also has `band`.

Use joint finite/NoData-valid support per band for original, reconstructed and reference. Apply explicitly confirmed per-input `raw * scale + offset` to common units; no automatic contrast normalization. Improvement is cloudy MAE minus reconstructed MAE. Bias is mean(output minus reference). Pool band-pixel residuals for sample RMSE/PSNR instead of averaging band RMSE/PSNR. Positive explicit PSNR range is mandatory. Perfect matches use `psnr: null, psnrStatus: 'perfect'` (rendered ∞); zero valid support yields unavailable, and a zero cloudy MAE has no relative percentage. Cloud-region scores require a validated aligned pixel-level mask **and** the aligned reference; whole-image metrics remain independent of mask availability. See README for formulas and edge cases. No experimental-score presets or server-provided display strings become live results.

## Read-only visualization

The frontend now has **Enhanced Preview** (default, independent 2–98% RGB percentile stretching) and **Scientific View** (one shared fixed reflectance display range). Both use B04/B03/B02 from the actual uploaded separate bands and full 13-band backend reconstruction. Scientific raw-to-reflectance scales/offsets are explicitly supplied and confirmed per role and current scene/run; the model's normalization is never guessed. The editable common range starts at 0–1; no fixed range is auto-fitted to either image. This control supports one verified scale/offset per role across the three RGB channels; per-band differences require appropriately calibrated source values.

No additional backend route or changed model payload is introduced. The existing backend must continue to return unmodified numeric reconstruction values, with documented units, scale/offset and NoData semantics. An RGB display PNG is a separate ephemeral derivative, never the model artifact. Do not apply percentile stretching, gamma or display clipping to output spectral TIFFs or evaluation values. Scientific rendering uses nearest-neighbor preview sampling; both modes are maximum-1400-edge RGB displays, not quantitative rasters. Backend normalization/inverse-normalization and raw output precision remain unchanged. Reference/mask stay separate evaluation inputs; visualization never depends on the reference.

Display settings and confirmations are independent of evaluation calibration. Changing view cannot recalculate/change metrics or mutate files. GeoTIFF export receives the same `processing.result.file`/run; no display settings, percentile thresholds or PNG buffers are sent to the Python service. The new `src/display.js`, `services/displayService.js`, `hooks/useVisualization.js` and `VisualizationControls.jsx` own this presentation layer.

## Errors, cancellation and deployment

Failures use non-2xx status with `{error: {code, message, requestId?}}`; job failures use the same error object in a failed job envelope. Common codes may distinguish invalid bands/grid/calibration, checkpoint unavailable, out-of-memory, corrupt artifact, permission denied and expired scene/run. The browser retains messages and request IDs, stops downstream work and offers a deliberate retry. Never return success with an error string or partial TIFF.

Requests support AbortSignal and propagate disconnects, bad HTTP/JSON, malformed identity, timeouts and cancellation into visible states. Replacing/removing a scene, starting a new run, changing evaluation inputs/settings or resetting a session aborts pending work and discards stale results. Local cancellation means stop requesting/waiting, **not proof that server compute was terminated**. No cancellation endpoint is assumed. Query/manage the server's job before retrying uncertain failures.

Each mutation has an `Idempotency-Key`, unique per user operation and stage; a server implementing this facade should deduplicate identical keys. No mutation is automatically retried. A manual retry is a new operation and may create a new server run; UI text explains that server work may continue after abort/timeouts. Python must retain real job/run provenance and clean up inputs/artifacts using its own retention policy.

Cross-origin APIs must allow the exact frontend origin, required methods, multipart/JSON Content-Type and Idempotency-Key, and expose X-Request-ID if desired. Default fetch credentials are **omit**. Configure session auth in the adapter (e.g. credentials include with exact-origin CORS/cookies) or a same-origin authenticated proxy. Never put tokens/passwords in VITE variables or publish a private model endpoint without authorization. API ownership, quotas, upload limits, retention and model-serving infrastructure remain responsibilities of the existing backend.

Before enabling a production URL, run an actual known 13-file scene through upload → validation → existing preprocessing → existing model → artifact retrieval → aligned reference evaluation → GeoTIFF export. Verify scales, georeferencing, band order and raw numeric output against Python. Automated fixture tests verify the frontend adapter, not availability or scientific correctness of your unprovided live backend.
