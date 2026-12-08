import test from 'node:test';
import assert from 'node:assert/strict';
import { writeArrayBuffer } from 'geotiff';
import { composeDisplayRgb, percentileLimits, defaultDisplaySettings, displayConfirmationKey, validateDisplaySettings, scientificDisplayReadiness } from '../src/display.js';
import { rasterDisplayService } from '../src/services/displayService.js';
import { CHECKPOINT, OPTICAL_BANDS, inspectSingleBand } from '../src/optical.js';
import { readImagery } from '../src/imagery.js';
const channels = arrays => arrays.map(values => ({ values: Float64Array.from(values), noData: null }));
function raster(name, arrays, { noData = null } = {}) {
  const count = arrays.length, bytes = new Uint8Array(4 * count * 4), view = new DataView(bytes.buffer);
  for (let p = 0; p < 4; p++) for (let b = 0; b < count; b++) view.setFloat32((p * count + b) * 4, arrays[b][p], false);
  const header = new Uint8Array(writeArrayBuffer([...bytes], { width: 2, height: 2, BitsPerSample: Array(count).fill(32), SampleFormat: Array(count).fill(3), SamplesPerPixel: [count], StripByteCounts: [bytes.length], GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: 32629, ModelPixelScale: [10, 10, 0], ModelTiepoint: [0, 0, 0, 500000, 4500000, 0], ...(noData === null ? {} : { GDAL_NODATA: `${noData}\0` }) }));
  const complete = new Uint8Array(1000 + bytes.length); complete.set(header.slice(0, 1000)); complete.set(bytes, 1000);
  return new File([complete], name, { type: 'image/tiff', lastModified: 1000 });
}
function canvas() {
  const previous = globalThis.document, draws = [];
  globalThis.document = { createElement: () => ({ getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: image => draws.push([...image.data]) }), toDataURL: () => `data:image/png;base64,test-only-${draws.length}` }) };
  return { draws, restore: () => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; } };
}
async function inputs() {
  const bandInputs = {};
  for (const band of OPTICAL_BANDS) bandInputs[band] = await inspectSingleBand(raster(`${band}.tif`, [[1000, 2000, 3000, 4000]]));
  const scene = { id: 'uploaded-display-test', isBandSet: true, bandInputs, bands: 13, width: 2, height: 2, url: 'data:original-fixture', name: 'Original' };
  const file = raster('real-output-fixture.tif', OPTICAL_BANDS.map(() => [.1, .2, .3, .4]));
  const processing = { status: 'succeeded', sceneId: scene.id, runId: 'fixture-run', result: { file, url: 'data:output-fixture', bands: 13, width: 2, height: 2, provenance: { source: 'inference', checkpoint: CHECKPOINT, sceneId: scene.id, runId: 'fixture-run' } } };
  const settings = { ...defaultDisplaySettings(), originalScale: '.0001', reconstructedScale: '1' }; settings.confirmedFor = displayConfirmationKey(scene, processing, settings);
  return { scene, processing, settings };
}

test('enhanced preview stretches each RGB channel independently and leaves source arrays unchanged', () => {
  const data = channels([[.001, .002, .003, .004], [2, 4, 6, 8], [10, 20, 30, 40]]), before = data.map(c => [...c.values]);
  const result = composeDisplayRgb(data);
  assert.equal(result.mode, 'enhanced'); assert.deepEqual([...result.data], [0,0,0,255,85,85,85,255,170,170,170,255,255,255,255,255]);
  assert.deepEqual(result.limits, [{low:.001,high:.004},{low:2,high:8},{low:10,high:40}]); assert.deepEqual(data.map(c => [...c.values]), before);
});
test('enhanced preview uses 2nd/98th percentile limits rather than global minima and maxima', () => {
  const values = [...Array(100).keys()]; values[0] = -1000; values[99] = 1000;
  assert.deepEqual(percentileLimits(values, null), { low: 2, high: 98 });
});
test('scientific view maps matching reflectance to identical brightness across different raw units', () => {
  const original = composeDisplayRgb(channels(Array(3).fill([1000,2000,3000,4000])), { mode:'scientific', calibration:{ min:0,max:1,scale:.0001,offset:0 } });
  const output = composeDisplayRgb(channels(Array(3).fill([.1,.2,.3,.4])), { mode:'scientific', calibration:{ min:0,max:1,scale:1,offset:0 } });
  assert.deepEqual(original.data, output.data); assert.equal(output.limits, null);
  assert.deepEqual([...output.data], [26,26,26,255,51,51,51,255,76,76,76,255,102,102,102,255]);
});
test('scientific view preserves relative darkness instead of independently auto-brightening output', () => {
  const original = channels(Array(3).fill([.1,.2,.3,.4])), dark = channels(Array(3).fill([.01,.02,.03,.04]));
  const options = {mode:'scientific',calibration:{min:0,max:1,scale:1,offset:0}};
  assert.ok(composeDisplayRgb(dark, options).data[4] < composeDisplayRgb(original, options).data[4]);
  assert.deepEqual(composeDisplayRgb(dark).data, composeDisplayRgb(original).data);
});
test('fixed scientific range and raw offset apply only to a new RGBA buffer, with display clipping', () => {
  const input = channels(Array(3).fill([-1,1,3,9])), before = input.map(c=>[...c.values]);
  const output = composeDisplayRgb(input,{mode:'scientific',calibration:{min:0,max:1,scale:.5,offset:-.5}});
  assert.deepEqual([...output.data].filter((_,i)=>i%4===0),[0,0,255,255]); assert.deepEqual(input.map(c=>[...c.values]),before);
});
test('NoData and non-finite pixels are excluded from percentiles and stay transparent in both modes', () => {
  const input = channels(Array(3).fill([-9999,.2,NaN,Infinity])); input.forEach(c=>c.noData=-9999);
  assert.deepEqual(percentileLimits(input[0].values,-9999), {low:.2,high:.2});
  for(const options of [{},{mode:'scientific',calibration:{min:0,max:1,scale:1,offset:0}}]) assert.deepEqual([...composeDisplayRgb(input,options).data].filter((_,i)=>i%4===3),[0,255,0,0]);
  assert.equal(percentileLimits([NaN,-9999],-9999),null);
});
test('constant channels stay spatially uniform; no terrain detail is invented', () => {
  const enhanced=composeDisplayRgb(channels(Array(3).fill([.01,.01,.01,.01])));
  assert.deepEqual([...enhanced.data],Array(4).fill([0,0,0,255]).flat());
});
test('scientific settings require explicit calibration and confirmation tied to scene, run and parameters', async () => {
  const data=await inputs(); assert.equal(scientificDisplayReadiness(data.scene,data.processing,data.settings),null);
  assert.throws(()=>validateDisplaySettings(defaultDisplaySettings()),/finite reflectance/);
  for(const change of [{originalScale:'0'},{reconstructedScale:'-1'},{max:'0'},{min:'Infinity'},{originalOffset:''}]) assert.throws(()=>validateDisplaySettings({...data.settings,...change}));
  assert.match(scientificDisplayReadiness(data.scene,data.processing,{...data.settings,max:'.5'}),/Confirm/);
  assert.match(scientificDisplayReadiness(data.scene,{...data.processing,runId:'new-run'},data.settings),/Confirm/);
  assert.match(scientificDisplayReadiness({...data.scene,id:'new-scene'},data.processing,data.settings),/Successful inference/);
  assert.match(scientificDisplayReadiness(data.scene,{...data.processing,result:{...data.processing.result,bands:3}},data.settings),/13-band/);
});
test('actual TIFF previews read B04/B03/B02 and keep original/output File objects and bytes intact', async () => {
  const data=await inputs(), mock=canvas();
  const raw=new Uint8Array(await data.processing.result.file.arrayBuffer()), originalFile=data.scene.bandInputs.B04.file;
  try {
    const pair=await rasterDisplayService.scientificPair(data);
    assert.equal(pair.original.displayMode,'scientific'); assert.equal(pair.reconstructed.file,data.processing.result.file); assert.equal(pair.original.bandInputs.B04.file,originalFile);
    // Float32 reflectance and integer DN may differ at an 8-bit half-step.
    assert.ok(mock.draws[0].every((value,index)=>Math.abs(value-mock.draws[1][index])<=1));
    assert.deepEqual(new Uint8Array(await data.processing.result.file.arrayBuffer()),raw);
    assert.equal(data.scene.url,'data:original-fixture'); assert.equal(data.processing.result.url,'data:output-fixture');
    // Different channel values catch wrong band indexing/order.
    const ordered=OPTICAL_BANDS.map((_,i)=>Array(4).fill((i+1)/10));
    const output=raster('spectral-output.tif',ordered); data.processing.result={...data.processing.result,file:output};
    const rgb=await rasterDisplayService.scientificPair(data);
    assert.equal(rgb.reconstructed.file,output); assert.deepEqual(mock.draws.at(-1).slice(0,4),[102,77,51,255]);
  } finally {mock.restore();}
});
test('default reconstruction TIFF decoder creates enhanced display only and retains the raw file', async () => {
  const mock=canvas(), raw=raster('dark-output.tif',OPTICAL_BANDS.map(()=>[.001,.002,.003,.004])); const before=await raw.arrayBuffer();
  try {const image=await readImagery(raw); assert.equal(image.displayMode,'enhanced'); assert.equal(image.file,raw); assert.equal(mock.draws[0][4],85); assert.deepEqual(await raw.arrayBuffer(),before);}
  finally {mock.restore();}
});
test('manual, failed, cancelled and stale-scene outputs cannot become scientific previews', async () => {
  const data=await inputs();
  for(const processing of [{...data.processing,status:'failed'},{...data.processing,status:'running'},{...data.processing,sceneId:'other'},{...data.processing,result:{...data.processing.result,provenance:{source:'upload'}}}]) await assert.rejects(rasterDisplayService.scientificPair({...data,processing}),/actual successful reconstruction/);
});
test('cancelled display rendering and invalid calibration produce no scientific derivative', async () => {
  const data=await inputs(); const controller=new AbortController();controller.abort();
  await assert.rejects(rasterDisplayService.scientificPair({...data,signal:controller.signal}),e=>e.name==='AbortError');
  await assert.rejects(rasterDisplayService.scientificPair({...data,settings:defaultDisplaySettings()}),/finite reflectance/);
});
test('scientific RGB requires finite valid scaling and equally sized channels', () => {
  assert.throws(()=>composeDisplayRgb(channels([[1],[1,2],[1]])),/equally sized/);
  assert.throws(()=>composeDisplayRgb(channels([[1],[1],[1]]),{mode:'scientific'}),/explicit fixed/);
  assert.throws(()=>composeDisplayRgb(channels([[Number.MAX_VALUE],[1],[1]]),{mode:'scientific',calibration:{min:0,max:1,scale:2,offset:0}}),/non-finite/);
});
