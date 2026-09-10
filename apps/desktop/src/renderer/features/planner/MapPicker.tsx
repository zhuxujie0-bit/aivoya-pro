import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, MapPin, Search, X } from 'lucide-react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useT } from '../../i18n/use-locale.js'

export interface MapSelection {
  readonly latitude: number
  readonly longitude: number
  readonly label: string
}

// 交互式地图选点：搜索城市或直接点击地图，圆圈实时反映采集半径。
// 瓦片用 OpenStreetMap，地名解析用 Nominatim，无需任何 API Key。
export function MapPicker({
  initial,
  radiusKm,
  onRadiusChange,
  onConfirm,
  onClose,
}: {
  readonly initial?: MapSelection
  readonly radiusKm: number
  readonly onRadiusChange?: (value: number) => void
  readonly onConfirm: (selection: MapSelection) => void
  readonly onClose: () => void
}) {
  const t = useT()
  const containerRef = useRef<HTMLDivElement>(null)
  const markerRef = useRef<L.LayerGroup | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const [selection, setSelection] = useState<MapSelection | undefined>(initial)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const radiusRef = useRef(radiusKm)
  radiusRef.current = radiusKm

  useEffect(() => {
    if (!containerRef.current) return
    const map = L.map(containerRef.current).setView(
      initial ? [initial.latitude, initial.longitude] : [48.7758, 9.1829],
      initial ? 11 : 5,
    )
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap',
      maxZoom: 18,
    }).addTo(map)
    const layer = L.layerGroup().addTo(map)
    markerRef.current = layer
    mapRef.current = map

    const paint = (latitude: number, longitude: number) => {
      layer.clearLayers()
      L.circle([latitude, longitude], {
        radius: radiusRef.current * 1000,
        color: '#265947', weight: 1.5, fillColor: '#265947', fillOpacity: 0.08,
      }).addTo(layer)
      L.marker([latitude, longitude], {
        icon: L.divIcon({ className: 'map-picker-pin', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
      }).addTo(layer)
    }
    if (initial) paint(initial.latitude, initial.longitude)

    map.on('click', (event: L.LeafletMouseEvent) => {
      const { lat, lng } = event.latlng
      paint(lat, lng)
      setSelection({ latitude: lat, longitude: lng, label: t('mp.picking') })
      void reverseGeocode(lat, lng).then((label) => {
        setSelection((current) => current ? { ...current, label } : current)
      })
    })
    return () => { map.remove() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 半径滑块变化时实时重画圆圈
  useEffect(() => {
    if (!selection || !markerRef.current) return
    markerRef.current.clearLayers()
    L.circle([selection.latitude, selection.longitude], {
      radius: radiusKm * 1000,
      color: '#265947', weight: 1.5, fillColor: '#265947', fillOpacity: 0.08,
    }).addTo(markerRef.current)
    L.marker([selection.latitude, selection.longitude], {
      icon: L.divIcon({ className: 'map-picker-pin', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
    }).addTo(markerRef.current)
  }, [radiusKm, selection])

  async function search() {
    if (!query.trim()) return
    setSearching(true)
    try {
      const results = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query.trim())}`)
        .then((response) => response.json()) as Array<{ lat: string; lon: string; display_name: string }>
      const hit = results[0]
      if (hit) {
        const next = { latitude: Number(hit.lat), longitude: Number(hit.lon), label: hit.display_name.split(',').slice(0, 2).join(',') }
        setSelection(next)
        mapRef.current?.flyTo([next.latitude, next.longitude], 11)
        const layer = markerRef.current
        if (layer) {
          layer.clearLayers()
          L.circle([next.latitude, next.longitude], { radius: radiusRef.current * 1000, color: '#265947', weight: 1.5, fillColor: '#265947', fillOpacity: 0.08 }).addTo(layer)
          L.marker([next.latitude, next.longitude], { icon: L.divIcon({ className: 'map-picker-pin', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(layer)
        }
      }
    } finally {
      setSearching(false)
    }
  }

  // 取地图当前视野中心作为选点（海客达式交互：拖动地图到目标区域，一键取中心）
  function useMapCenter() {
    const map = mapRef.current
    if (!map) return
    const { lat, lng } = map.getCenter()
    setSelection({ latitude: lat, longitude: lng, label: t('mp.picking') })
    void reverseGeocode(lat, lng).then((label) => {
      setSelection((current) => current ? { ...current, label } : current)
    })
  }

  return <div className="map-picker-overlay" role="dialog" aria-label={t('mp.title')}>
    <div className="map-picker">
      <header>
        <strong>{t('mp.title')}</strong>
        <button type="button" aria-label={t('mp.close')} onClick={onClose}><X size={16} /></button>
      </header>
      <div className="map-picker-search">
        <Search size={14} />
        <input
          aria-label={t('mp.searchCity')}
          placeholder={t('mp.searchPlaceholder')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') void search() }}
        />
        <button type="button" onClick={() => void search()} disabled={searching}>
          {searching ? <LoaderCircle size={14} className="spin" /> : t('mp.search')}
        </button>
        <button type="button" onClick={useMapCenter}>{t('mp.useCenter')}</button>
      </div>
      <div ref={containerRef} className="map-picker-canvas" />
      {onRadiusChange && <div className="map-picker-radius">
        <span>{t('mp.radius', { km: radiusKm })}</span>
        <input
          type="range" min={5} max={200} step={5} value={radiusKm}
          aria-label={t('mp.radiusLabel')}
          onChange={(event) => onRadiusChange(Number(event.target.value))}
        />
      </div>}
      <footer>
        <span className="map-picker-selection">
          <MapPin size={14} /> {selection
            ? t('mp.picked', { label: selection.label, lat: selection.latitude.toFixed(5), lng: selection.longitude.toFixed(5) })
            : t('mp.hint')}
        </span>
        <button type="button" className="generate-plan" disabled={!selection} onClick={() => selection && onConfirm(selection)}>
          {t('mp.confirm')}
        </button>
      </footer>
    </div>
  </div>
}

async function reverseGeocode(latitude: number, longitude: number): Promise<string> {
  try {
    const result = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`)
      .then((response) => response.json()) as { display_name?: string }
    return result.display_name?.split(',').slice(0, 2).join(',') ?? `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
  } catch {
    return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
  }
}
