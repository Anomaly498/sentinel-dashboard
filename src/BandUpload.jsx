import { Check, FileUp, LoaderCircle, Plus, X } from 'lucide-react';
import { CHECKPOINT, OPTICAL_BANDS } from './optical';

export default function BandUpload({ bands, busy, progress, dragging, setDragging, onChoose, onFiles, onRemove, onConfirm }) {
  const count = OPTICAL_BANDS.filter(band => bands[band]).length;
  return <div className="optical-upload">
    <p className="checkpoint-note"><strong>{CHECKPOINT}</strong><span>13 optical bands · SAR is not used</span></p>
    <button className={`file-dropzone band-dropzone ${dragging ? 'dragging' : ''}`} disabled={busy} onClick={() => onChoose(null)} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); onFiles(event.dataTransfer.files); }}>
      {busy ? <LoaderCircle size={28} className="spin" /> : <FileUp size={28} strokeWidth={1.5} />}
      <strong>{busy ? progress || 'Checking band rasters…' : 'Add 13 separate band rasters'}</strong>
      <span>{busy ? 'Checking files locally' : 'Drop files or browse · .tif / .tiff'}</span>
      <small>One band per file · up to 150 MB per file</small>
    </button>
    <p className="upload-context">A single multiband GeoTIFF is not supported for this checkpoint’s scene upload. Filenames with band labels fill the matching slots; otherwise, assign each file below.</p>
    <div className="band-count" aria-live="polite"><strong>{count} / 13 bands selected</strong><span>Backend order</span></div>
    <ol className="band-slots" aria-label="Ordered Sentinel-2 optical bands">{OPTICAL_BANDS.map((band, index) => <li key={band}><span className="band-index">{index + 1}</span><strong>{band}</strong><button className="band-file-name" disabled={busy} onClick={() => onChoose(band)} aria-label={`Choose file for ${band}`} title={bands[band]?.name || `Add ${band}`}><span>{bands[band]?.name || 'Choose a single-band raster'}</span>{bands[band] ? <Check size={15} /> : <Plus size={15} />}</button>{bands[band] && <button className="band-remove icon-button" disabled={busy} aria-label={`Remove ${band}`} onClick={() => onRemove(band)}><X size={15} /></button>}</li>)}</ol>
    <p className="band-grid-note">All bands must have matching dimensions and a common spatial grid. Band labels do not verify spectral identity or calibration.</p>
    <button className="button primary full-width" disabled={count !== 13 || busy} onClick={onConfirm}>{busy ? <LoaderCircle size={17} className="spin" /> : <Check size={17} />}Use 13 ordered bands</button>
  </div>;
}
