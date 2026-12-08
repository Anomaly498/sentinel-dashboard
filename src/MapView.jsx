import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { LocateFixed, MapPin } from 'lucide-react';

export default function MapView({ raster, sourceLabel = 'Original Sentinel-2' }) {
  const element = useRef(null); const mapRef = useRef(null); const boundsRef = useRef(null); const [basemap, setBasemap] = useState('satellite');
  const hasOverlay = Boolean(raster?.url && raster?.bbox && raster.crs === 'EPSG:4326');
  useEffect(() => {
    const map = L.map(element.current, { zoomControl: false, scrollWheelZoom: false }).setView([38.83, -9.02], 11);
    mapRef.current = map; boundsRef.current = null;
    L.control.zoom({ position: 'topright' }).addTo(map);
    const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community', maxZoom: 18 });
    const street = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', { attribution: '© OpenStreetMap contributors © CARTO', maxZoom: 18 });
    (basemap === 'satellite' ? satellite : street).addTo(map);
    if (hasOverlay) {
      const [west, south, east, north] = raster.bbox;
      const bounds = [[south, west], [north, east]]; boundsRef.current = bounds;
      L.imageOverlay(raster.url, bounds, { opacity: .95 }).addTo(map); map.fitBounds(bounds);
    }
    const timer = setTimeout(() => map.invalidateSize(), 150);
    return () => { clearTimeout(timer); map.remove(); mapRef.current = null; };
  }, [raster, basemap, hasOverlay]);
  return <div className="geo-map-wrap">
    <div className="geo-map" ref={element} role="region" aria-label="Interactive geospatial map with reference basemap" />
    <div className="map-switch" aria-label="Basemap style">{['satellite', 'street'].map(type => <button key={type} className={basemap === type ? 'active' : ''} onClick={() => setBasemap(type)}>{type === 'satellite' ? 'Satellite reference' : 'Dark map'}</button>)}</div>
    <button className="icon-button map-locate" aria-label="Reset map view" onClick={() => boundsRef.current ? mapRef.current?.fitBounds(boundsRef.current) : mapRef.current?.setView([38.83, -9.02], 11)}><LocateFixed size={17} /></button>
    <div className="map-info"><MapPin size={15} /><span>{hasOverlay ? `${sourceLabel} overlay · EPSG:4326. ` : ''}Basemap is a visual reference, never a model output.</span></div>
    {raster && !hasOverlay && <div className="map-warning">{raster.crs ? 'This scene needs reprojection for map overlay. Its actual imagery remains available in the Imagery tab.' : 'This scene has no usable georeferencing. Its actual imagery remains available in the Imagery tab.'}</div>}
  </div>;
}
