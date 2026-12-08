import InfoTip from './InfoTip';
import { ArrowUpRight, FileImage, Layers, LoaderCircle } from 'lucide-react';

export const originalSamples = [
  { name: '13-band demo', file: 'cloudsen12_13band_example.tif' },
  { name: 'South America · mixed clouds', file: 'cloudsen12_l1c_south_america_mixed.tif' },
];

export default function OriginalWorkflow({ busy, error, onSample, onUpload }) {
  return <section id="original-workflow" className="original-workflow workspace-card" aria-labelledby="original-heading">
    <div className="original-heading">
      <div>
        <span className="section-kicker">START HERE</span>
        <div className="original-title">
          <h3 id="original-heading">Choose a scene.</h3>
          <InfoTip label="What is a satellite scene?">A scene is an image of an area taken by a satellite. Pick a sample to explore one without uploading a file.</InfoTip>
        </div>
        <p>Load a real CloudSEN12 sample or preview a GeoTIFF from your device.</p>
      </div>
      <div className="original-upload">
        <button className="button secondary" onClick={onUpload} disabled={busy}><FileImage size={17} /> Preview one GeoTIFF</button>
        <InfoTip label="What is a GeoTIFF?" align="end">A GeoTIFF is an image file that can store its location on Earth. The preview reads it locally in your browser.</InfoTip>
      </div>
    </div>
    <div className="original-samples">
      {originalSamples.map(sample => <button type="button" className="original-sample" key={sample.file} disabled={busy} onClick={() => onSample(sample)}>
        <Layers size={18} /><span>{sample.name}</span><ArrowUpRight size={16} />
      </button>)}
    </div>
    {busy && <p className="original-status" role="status"><LoaderCircle size={17} className="spin" /> Reading satellite imagery…</p>}
    {error && <p className="file-error" role="alert">{error}</p>}
    <details className="original-guide">
      <summary>What files do I need?</summary>
      <dl>
        <dt>Preview a scene</dt><dd>Pick a sample or choose one GeoTIFF from your device to view its imagery and inspect its details.</dd>
        <dt>Reconstruct a scene</dt><dd>When a processing service is connected, provide 13 individual Sentinel-2 band files. The upload dialog shows the required band names.</dd>
        <dt>Evaluate a reconstruction</dt><dd>Use a cloud-free 13-band reference aligned to the reconstruction. An optional binary cloud mask lets you measure error in cloudy areas.</dd>
      </dl>
    </details>
  </section>;
}
