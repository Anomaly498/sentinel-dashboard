# Sentinel — Cloud Reconstruction Workspace

A responsive, single-page React frontend for a **Sentinel-2 Cloud Removal using Deep Learning (DSen2-CR)** college/research project. Built with React, Vite, Motion, Lucide, GeoTIFF.js, and Leaflet.

## Run

```sh
npm install
npm run dev
```

The development server binds to `0.0.0.0:3000`. `npm run build` creates a production build in `dist/`; `npm run preview` serves it on port 3000.

## Current checkpoint and upload contract

The configured checkpoint is **`model_noSARcarl.hdf5`**. It uses **optical imagery only; SAR is not used**.

The application backend requires exactly **13 separate, ordered single-band rasters**:

`B01, B02, B03, B04, B05, B06, B07, B08, B8A, B09, B10, B11, B12`

The scene uploader supports single-band TIFF files (`.tif`, `.tiff`). **A single multiband GeoTIFF is not supported as a model scene.** PNG/JPEG/WebP and JP2 are not accepted as optical band inputs. Manual output imports cannot unlock reconstructed views; only a successful inference artifact for the current scene can do so.

Bulk selection maps exact band labels from filenames into the corresponding slots, independent of picker or alphabetical order. Unlabelled files must be assigned explicitly. The form rejects duplicate labels, conflicting slot labels, reused rasters, corrupt TIFFs, non-single-band files, mismatched dimensions, known CRS differences, and inconsistent spatial transforms. Partial selections remain drafts until all 13 bands are present. `orderedOpticalFiles()` returns the original 13 `File` objects in canonical checkpoint order; it does not package them into a multiband file.

Prepare co-registered rasters on the same grid before upload. Native Sentinel-2 bands have different resolutions; this form does **not** resample or calibrate model inputs. Matching filenames and raster metadata cannot verify spectral identity or radiometric calibration. Plain TIFFs with no georeferencing can be previewed, but their spatial alignment remains unverified.

## Separate evaluation inputs

- **Cloud-free reference:** optional ground truth for MAE, RMSE and PSNR. It must align with the reconstruction and have compatible spectral bands, scaling and valid-pixel handling. It is not required for reconstruction and is not passed among the 13 optical inputs. Quantitative evaluation requires a 13-band reference TIFF in the displayed canonical band order; importing it alone does not compute or validate scores. This evaluation format does not change the 13 separate single-band scene-input contract.
- **Cloud mask:** an optional trustworthy, aligned single-band TIFF that identifies cloud-covered pixels for regional scoring. It is not ground truth, does not replace the cloud-free reference, and is not an input to this checkpoint. Its provenance and mask semantics still require validation.

Evaluation requires an actual successful inference artifact from the backend, an aligned cloud-free reference, and confirmed calibration settings. Scores are calculated locally from raw raster values; no experimental scores or model predictions are fabricated.

## Frontend behavior

The existing black-and-lime design, typography, navigation, responsive layout, grid, custom cursor, and scroll effects are preserved. Workflow and evaluation additions reuse those foundations.

Scene RGB previews are composed from the separate B04/B03/B02 files with a 2–98% per-band display stretch. Display stretching does not modify any source raster. Original/reconstruction comparison requires matching dimensions; users must independently verify alignment.

The imagery panel displays only the RGB composite generated from the actual uploaded band rasters, or a decoded artifact from successful inference. Its empty state is a coordinate grid with an upload prompt; no satellite poster or unrelated image stands in for a scene. Original, Reconstructed and Compare modes remain in the existing frame.

Reconstructed requires a successful backend response, matching checkpoint and scene identity, a run ID, and a readable raster artifact. Compare additionally checks matching dimensions and available CRS/extents. Manual file upload, a reference, a mask, a pending/failed request or a result from a different scene cannot unlock either mode. Scene replacement/removal clears and cancels its inference state; late results are discarded. Downloads are enabled only for a successful current-scene artifact.

The Map tab labels Esri satellite / CARTO basemaps as visual references, never model outputs. It overlays the active actual raster when its CRS is EPSG:4326; other rasters need reprojection and remain visible in Imagery. Map reset returns to the raster extent when available. The workspace metadata strip and Scene details use real band, dimension, CRS and processing data; absent fields remain unavailable.

Session JSON records the checkpoint, `usesSAR: false`, input purposes, ordered 13-file metadata and actual processing provenance; it contains no image pixels.

The hosted frontend has no configured Python service. Reconstruction and GeoTIFF export remain unavailable and no processing is simulated. Set the optional public `VITE_DSEN2_API_BASE_URL` only after mapping your actual Python API to the integration facade, or inject a custom adapter. Components call lifecycle hooks; all transport and backend-response mapping live in `src/services/`. No Python model/backend implementation has been replaced.

See [API contracts and integration guide](docs/API_CONTRACT.md) for exact multipart fields, ordered input formats, real job statuses, output GeoTIFF requirements, error envelopes, evaluation contracts, CORS/auth configuration and an integration checklist. These are proposed adapter contracts, not claims about currently deployed Python endpoints.

Processing status distinguishes backend upload, model input validation, preprocessing, inference, reconstruction, evaluation and GeoTIFF export. States include not started/unavailable, loading/queued, success, error and cancellation. Numeric progress is displayed only from valid backend counters. Selection checks and RGB preview are labelled local; they do not imply upload, model preprocessing or inference completion. Failures stop dependent calls, expose messages/request IDs, and allow retry. Abort/reset/scene changes discard stale output. Stopping browser requests does not guarantee server cancellation.

Selected files stay in the browser until Run reconstruction sends the 13 scene bands to your configured API. Reference and mask remain local, separate evaluation inputs with the current evaluator. Data is discarded on refresh; the Python service controls any uploaded data retention. The preview limit is 150 MiB per file. Large scenes may require smaller aligned tiles. Source model repository: https://github.com/ameraner/dsen2-cr

## Enhanced Preview and Scientific View

The workspace keeps its Original / Reconstructed / Compare modes and adds two independent display modes. **Enhanced Preview is the default** for each newly loaded scene or completed reconstruction. It stretches B04/B03/B02 independently from their 2nd to 98th percentile values (estimated from valid preview samples). This helps reveal low-contrast terrain even in dark outputs. It is explicitly labelled **display enhancement only**: independently enhanced images cannot be compared for brightness. Flat channels remain uniform; no terrain, clouds or detail is generated.

**Scientific View** maps the original and reconstruction to a **single fixed reflectance display range**, with no adaptive percentiles, exposure matching or gamma adjustment. Each input role has explicitly confirmed raw-to-reflectance scale and offset: `reflectance = raw × scale + offset`. Both then use `RGBA8 = clamp((reflectance − min) / (max − min), 0, 1) × 255`. The shared range starts at 0–1 as an editable setting; scales are blank until supplied. The UI never guesses the no-SAR checkpoint's normalization. Users confirm the three RGB bands share the declared per-role calibration. Files needing per-band-specific calibration must first use verified appropriate calibrated data; this control supports one scale/offset per input role. Display confirmation is bound to the current scene, actual inference run and parameter values. Changing any of those requires confirmation again.

Scientific View is available after actual successful inference and a full 13-band optical output. Until its settings are confirmed, the UI shows an unavailable/configuration state; it never substitutes an enhanced image under a Scientific label. Rendering has actual loading/error/retry states and aborts/discards stale work when the scene, run, view or settings change. Both image and map overlays use the chosen derivative. Compare preserves the existing alignment gate and slider.

All preview rendering uses new RGBA8/PNG buffers at a maximum 1400-pixel edge; scientific display downsamples with nearest-neighbor sampling. NoData/non-finite RGB pixels remain transparent. Contrast clipping and linear display scaling affect only these buffers. The original 13 uploaded File objects, backend output File, full spectral values, inference state, Evaluation settings/reports and exported GeoTIFF stay unchanged. The cloud-free Reference and optional cloud mask remain separate evaluation inputs; neither is used to tune the display or to create an output. The session JSON records visualization settings separately for reproducibility.

The presentation controls are in `VisualizationControls.jsx`, lifecycle in `hooks/useVisualization.js`, read-only raster rendering in `services/displayService.js` and pure contrast/scaling in `display.js`. No Python/model/API changes are required.

## Per-band and sample evaluation

The existing MAE/RMSE/PSNR cards show the selected scope's pooled reconstructed metrics. The 13-row table follows the exact checkpoint order and includes cloudy MAE, reconstructed MAE, absolute MAE improvement, reconstructed RMSE, PSNR (dB), signed bias and shared valid pixels. The sample summary is for the active scene/run, not a dataset-wide mean.

The calculator reads full-resolution raw raster windows from the 13 separate cloudy files, the actual backend's 13-band output TIFF and the uploaded 13-band cloud-free reference TIFF. Preview RGB pixels and display stretching are never used. Known band metadata that contradicts the canonical order is rejected. A confirmation of band identity and calibration is required when file metadata alone cannot establish spectral meaning.

Evaluation settings explicitly declare common calibrated units, separate scales/offsets for cloudy/output/reference rasters, and the common signal range `L` for PSNR. There is no assumed PSNR maximum. Calibrated values are `raw × scale + offset`; source values are not modified, clipped or re-stretched.

All 13 bands and the reference/output must have matching dimensions, known matching CRS and matching affine pixel-center grids. Area/point pixel interpretation is considered. No resampling is performed for evaluation. Per-band pixels must be finite and valid in cloudy, reconstructed and reference data simultaneously. NoData is excluded before scaling. Counts may differ by band.

For each valid band: `cloudyMAE = mean(abs(cloudy − reference))`; `reconstructedMAE = mean(abs(output − reference))`; `MAE improvement = cloudyMAE − reconstructedMAE`; `RMSE = sqrt(mean((output − reference)²))`; `PSNR = 10 log10(L² / MSE)`; `bias = mean(output − reference)`. Positive MAE improvement means less error; negative values are retained. Positive bias means overestimation. Exact matches display `∞` PSNR with an explicit `perfect` status and JSON-safe null numeric value. A zero cloudy MAE has no relative-improvement percentage. Zero valid pixels produce unavailable metrics, not zero error.

The cards/sample metrics pool residual sums over all shared valid band-pixel pairs, then calculate RMSE/PSNR. They do not average per-band RMSE/PSNR. No dataset-level averaging is implied.

**Whole-image scope** uses all shared valid pixels and is independent of mask availability. **Cloud-region scope** is only calculated after mask validation. An uploaded mask alone is insufficient: its provenance/semantics must be confirmed, dimensions/CRS/pixel grid must match, it must contain exactly one band, and non-NoData labels must be binary `0/1` or explicitly selected `0/255`. Scalar cloud percentages, probability rasters, class masks, wrong-resolution masks and ambiguous NoData/cloud values are rejected. A valid mask with zero cloud pixels leaves regional scores unavailable. An invalid mask does not invalidate independently valid whole-image scores.

Evaluation reports bind scene ID, actual inference run, reference ID, mask ID and settings. Changes abort pending work and clear stale results. Calibration confirmation is bound to the current scene, inference run, reference and numeric settings; mask trust is bound to the uploaded mask and its selected binary encoding. Replacements require fresh confirmation. The session JSON export contains the actual per-scope/per-band report, normalization settings and provenance; no pixel data or fabricated statistics are added.

## Validation

`npm test` exercises real HTTP-adapter request/response fixtures, sequential failure gating, job polling, timeouts, aborts, artifact provenance and bytes, export alignment, evaluation report validation, and independent float-TIFF evaluation fixtures, analytical expected errors, mask validation, NoData, scaling, pooling and stale-input identities, alongside real single-band and multiband TIFF decoding, canonical ordering (including B8A), invalid counts/duplicates, dimensions, CRS/transform mismatches, the RGB preview adapter, reconstruction provenance gating, processing failure/cancellation, and stale-scene protection. `npm run build` creates the deployable production output.

## Assets and attribution

- Interactive map: Esri World Imagery; © OpenStreetMap contributors / © CARTO. Attribution is displayed on the map.
- Icons: Lucide (ISC).
- Fonts: DM Sans and IBM Plex Mono, self-hosted from Google Fonts (SIL Open Font License).

## Sample and local previews

The workspace previews the CC0 CloudSEN12 samples from the [original project](https://github.com/Anomaly498/sentinel-2-cloud-removal) and stacked GeoTIFFs from your device. The optional React-to-Python adapter uses the separate ordered optical-band input contract described above.
