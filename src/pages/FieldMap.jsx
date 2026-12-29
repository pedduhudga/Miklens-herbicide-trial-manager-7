import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTrials, useProjects, useActiveCategory, useUsers, useSettings, useAppActions } from '../hooks/useAppState.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { fbGetAllUsers } from '../services/firebaseAuth.js';
import { filterRecordsByOwner, buildOwnerFilterOptions } from '../hooks/useTrialsFilter.js';
import ScientistFilterSelect from '../components/ScientistFilterSelect.jsx';
import TopBar from '../components/TopBar.jsx';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  X, Calendar, MapPin, Target, ChevronRight, WifiOff,
  Search, Layers, Crosshair, Maximize2, Download,
  Plus, Minus, ArrowLeft, Flame, Map as MapIcon,
  CheckCircle2, Activity, Users, FlaskConical, ExternalLink, Compass
} from 'lucide-react';
import { getCategoryConfig, getObservationPrimaryValue } from '../utils/categoryConfig.js';
import { getTrialCalculatedEfficacy } from '../utils/formulationTrialUtils.js';
import { isTrialFinalized, calculateEffectiveControlDays } from '../utils/trialLifecycle.js';
import { parseCustomDate, formatDate } from '../utils/dateUtils.js';
import { safeJsonParse, formatInvestigatorName } from '../utils/helpers.js';
import { toastService } from '../services/toastService.js';
import {
  RESULT_COLORS,
  parseValidGpsCoords,
  escapeHtml,
  getMarkerColor,
  groupGeoTrialsBySite,
  spreadCoLocatedTrials,
  getTrialLatestPhotoThumb,
  buildMappedTrialsCsv,
} from '../utils/fieldMapUtils.js';

const MAP_LAYERS = {
  satellite: {
    id: 'satellite',
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri World Imagery',
    maxZoom: 19,
  },
  hybrid: {
    id: 'hybrid',
    label: 'Hybrid',
    url: 'https://{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    attribution: '&copy; Google Maps',
    maxZoom: 20,
  },
  streets: {
    id: 'streets',
    label: 'Streets',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    subdomains: ['a', 'b', 'c'],
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  },
};

export default function FieldMap({ onMenuClick }) {
  const rawTrials = useTrials();
  const rawProjects = useProjects();
  const activeCategory = useActiveCategory() || 'herbicide';
  const users = useUsers();
  const settings = useSettings();
  const { updateState } = useAppActions();
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();

  const catConfig = getCategoryConfig(activeCategory);

  // DOM & Leaflet refs
  const mapRef = useRef(null);
  const tileLayerRef = useRef(null);
  const markersLayerRef = useRef(null);
  const heatLayerRef = useRef(null);
  const userLocLayerRef = useRef(null);
  const containerRef = useRef(null);
  const fittedKeyRef = useRef('');
  const tileFailCountRef = useRef(0);

  // Filter & Map Display States
  const [searchQuery, setSearchQuery] = useState('');
  const [filterOwner, setFilterOwner] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'active' | 'finalized'
  const [resultFilter, setResultFilter] = useState('all'); // 'all' | 'Excellent' | 'Good' | 'Fair' | 'Poor' | 'Unrated'
  const [projectFilter, setProjectFilter] = useState('');
  const [colorMode, setColorMode] = useState('result'); // 'result' | 'efficacy' | 'status'
  const [viewOverlay, setViewOverlay] = useState('clusters'); // 'clusters' | 'pins' | 'heat'
  const [activeLayerId, setActiveLayerId] = useState('hybrid');
  const [tileOfflineNotice, setTileOfflineNotice] = useState(false);

  // Drawer states
  const [selectedSiteKey, setSelectedSiteKey] = useState(null);
  const [selectedTrialId, setSelectedTrialId] = useState(null);
  const [showSitesDrawer, setShowSitesDrawer] = useState(false);
  const [sitePlotSearch, setSitePlotSearch] = useState('');
  const [locatingGps, setLocatingGps] = useState(false);

  // Load registered users for Admin scientist dropdown
  useEffect(() => {
    if (isAdmin && settings?.firebaseEnabled && (!users || users.length === 0)) {
      fbGetAllUsers().then((uList) => {
        if (Array.isArray(uList) && uList.length > 0) {
          updateState({ users: uList });
        }
      }).catch(() => {});
    }
  }, [isAdmin, settings?.firebaseEnabled, users, updateState]);

  const categoryTrials = useMemo(() => {
    const normCat = activeCategory.toLowerCase();
    return (rawTrials || []).filter(t => String(t.Category || 'herbicide').toLowerCase() === normCat);
  }, [rawTrials, activeCategory]);

  const categoryProjects = useMemo(() => {
    const normCat = activeCategory.toLowerCase();
    return (rawProjects || []).filter(p => String(p.Category || 'herbicide').toLowerCase() === normCat);
  }, [rawProjects, activeCategory]);

  const categoryGeoTrials = useMemo(
    () => categoryTrials.filter(t => Boolean(parseValidGpsCoords(t))),
    [categoryTrials]
  );

  const ownerOptions = useMemo(
    () => buildOwnerFilterOptions(categoryTrials, users || []),
    [categoryTrials, users]
  );

  const filteredGeoTrials = useMemo(() => {
    let list = filterRecordsByOwner(categoryGeoTrials, {
      filterOwner,
      user,
      registeredUsers: users || [],
    });

    if (statusFilter === 'active') {
      list = list.filter(t => !isTrialFinalized(t));
    } else if (statusFilter === 'finalized') {
      list = list.filter(t => isTrialFinalized(t));
    }

    if (resultFilter !== 'all') {
      if (resultFilter === 'Unrated') {
        list = list.filter(t => !t.Result);
      } else {
        list = list.filter(t => t.Result === resultFilter);
      }
    }

    if (projectFilter) {
      list = list.filter(t => String(t.ProjectID || '') === String(projectFilter));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const targetKey = catConfig.targetField || 'WeedSpecies';
      list = list.filter(t => {
        const hay = [
          t.FormulationName,
          t.TrialName,
          t.Location,
          t[targetKey],
          t.WeedSpecies,
          t.Target,
          t.Crop,
          t.ID,
          t.InvestigatorName,
        ].filter(Boolean).join(' ').toLowerCase();
        return hay.includes(q);
      });
    }

    return list;
  }, [
    categoryGeoTrials,
    filterOwner,
    user,
    users,
    statusFilter,
    resultFilter,
    projectFilter,
    searchQuery,
    catConfig.targetField,
  ]);

  const siteClusters = useMemo(
    () => groupGeoTrialsBySite(filteredGeoTrials, activeCategory, 3),
    [filteredGeoTrials, activeCategory]
  );

  const mapStats = useMemo(() => {
    const total = filteredGeoTrials.length;
    const live = filteredGeoTrials.filter(t => !isTrialFinalized(t)).length;
    const effs = filteredGeoTrials
      .map(t => getTrialCalculatedEfficacy(t, activeCategory))
      .filter(v => v !== null && v !== undefined && Number.isFinite(v));
    const avgEff = effs.length > 0 ? Math.round(effs.reduce((a, b) => a + b, 0) / effs.length) : null;
    const coveragePct = categoryTrials.length > 0
      ? Math.round((categoryGeoTrials.length / categoryTrials.length) * 100)
      : 0;
    return { total, sites: siteClusters.length, live, avgEff, coveragePct };
  }, [filteredGeoTrials, siteClusters.length, activeCategory, categoryTrials.length, categoryGeoTrials.length]);

  const selectedSite = useMemo(
    () => (selectedSiteKey ? siteClusters.find(s => s.siteKey === selectedSiteKey) || null : null),
    [siteClusters, selectedSiteKey]
  );

  const selectedTrial = useMemo(
    () => (selectedTrialId ? filteredGeoTrials.find(t => String(t.ID) === String(selectedTrialId)) || null : null),
    [filteredGeoTrials, selectedTrialId]
  );

  const siteDrawerTrials = useMemo(() => {
    if (!selectedSite) return [];
    const q = sitePlotSearch.trim().toLowerCase();
    const sorted = [...selectedSite.trials].sort((a, b) => {
      const aLive = isTrialFinalized(a) ? 1 : 0;
      const bLive = isTrialFinalized(b) ? 1 : 0;
      if (aLive !== bLive) return aLive - bLive;
      const aDate = parseCustomDate(a.Date || a.CreatedAt)?.getTime() || 0;
      const bDate = parseCustomDate(b.Date || b.CreatedAt)?.getTime() || 0;
      return bDate - aDate;
    });
    if (!q) return sorted;
    return sorted.filter(t =>
      [t.FormulationName, t.TrialName, t.Dosage, t.Result, t.WeedSpecies, t.Target, t.ID]
        .filter(Boolean).join(' ').toLowerCase().includes(q)
    );
  }, [selectedSite, sitePlotSearch]);

  const fitAllBounds = useCallback(() => {
    const map = mapRef.current;
    if (!map || filteredGeoTrials.length === 0) return;
    const coords = filteredGeoTrials
      .map(parseValidGpsCoords)
      .filter(Boolean)
      .map(c => [c.lat, c.lon]);
    if (coords.length === 0) return;
    if (coords.length === 1) {
      map.setView(coords[0], 16, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(coords);
    map.fitBounds(bounds.pad(0.14), { maxZoom: 17, animate: true });
  }, [filteredGeoTrials]);

  const hasGeoTrials = categoryGeoTrials.length > 0;

  // Initialize Leaflet map once container mounts with valid GPS trials
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof L === 'undefined' || !hasGeoTrials) return;
    if (mapRef.current) return;

    const first = parseValidGpsCoords(categoryGeoTrials[0]) || { lat: 13.0, lon: 77.6 };
    const map = L.map(container, {
      zoomControl: false,
      attributionControl: true,
    }).setView([first.lat, first.lon], 13);

    mapRef.current = map;
    heatLayerRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);
    userLocLayerRef.current = L.layerGroup().addTo(map);

    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        map.invalidateSize({ pan: false });
      });
      resizeObserver.observe(container);
    }

    return () => {
      if (resizeObserver) resizeObserver.disconnect();
      fittedKeyRef.current = '';
      tileLayerRef.current = null;
      markersLayerRef.current = null;
      heatLayerRef.current = null;
      userLocLayerRef.current = null;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasGeoTrials]);

  // Swap tile layer cleanly when user toggles Satellite / Hybrid / Streets, with resilient fallback
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const layerDef = MAP_LAYERS[activeLayerId] || MAP_LAYERS.satellite;
    tileFailCountRef.current = 0;
    queueMicrotask(() => setTileOfflineNotice(false));

    const layer = L.tileLayer(layerDef.url, {
      maxZoom: layerDef.maxZoom,
      subdomains: layerDef.subdomains || ['a', 'b', 'c'],
      attribution: layerDef.attribution,
    });

    layer.on('tileload', () => {
      tileFailCountRef.current = 0;
      setTileOfflineNotice(false);
    });

    layer.on('tileerror', () => {
      tileFailCountRef.current += 1;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setTileOfflineNotice(true);
        return;
      }
      if (tileFailCountRef.current >= 4) {
        if (activeLayerId === 'hybrid') {
          setActiveLayerId('satellite');
        } else if (activeLayerId === 'satellite') {
          setActiveLayerId('streets');
        } else {
          setTileOfflineNotice(true);
        }
      }
    });

    layer.addTo(map);
    tileLayerRef.current = layer;
  }, [activeLayerId, hasGeoTrials]);

  // Render Clusters, Individual Spread Pins, and Efficacy Heat Zones
  useEffect(() => {
    const map = mapRef.current;
    const markersLayer = markersLayerRef.current;
    const heatLayer = heatLayerRef.current;
    if (!map || !markersLayer || !heatLayer) return;

    markersLayer.clearLayers();
    heatLayer.clearLayers();

    if (filteredGeoTrials.length === 0) return;

    if (viewOverlay === 'heat') {
      siteClusters.forEach((site) => {
        const effColor = getMarkerColor(site.trials[0], {
          colorMode: 'efficacy',
          activeCategory,
          efficacyOverride: site.avgEfficacy,
        });
        const radiusMeters = Math.min(900, Math.max(120, 110 + Math.sqrt(site.count) * 45));

        L.circle([site.lat, site.lon], {
          radius: radiusMeters,
          color: effColor,
          weight: 2,
          opacity: 0.65,
          fillColor: effColor,
          fillOpacity: 0.25,
        })
          .on('click', () => {
            setSelectedTrialId(null);
            setSelectedSiteKey(site.siteKey);
            setShowSitesDrawer(false);
          })
          .addTo(heatLayer);

        const badge = L.divIcon({
          className: 'miklens-heat-badge',
          html: `<div style="display:flex;align-items:center;justify-content:center;padding:3px 8px;border-radius:9999px;background:#0f172a;color:#fff;font-size:11px;font-weight:700;border:2px solid ${effColor};box-shadow:0 4px 12px rgba(0,0,0,0.3);white-space:nowrap;">
            <span>${site.avgEfficacy !== null ? `${site.avgEfficacy}%` : `${site.count} plots`}</span>
          </div>`,
          iconSize: [72, 24],
          iconAnchor: [36, 12],
        });
        L.marker([site.lat, site.lon], { icon: badge })
          .on('click', () => {
            setSelectedTrialId(null);
            setSelectedSiteKey(site.siteKey);
            setShowSitesDrawer(false);
          })
          .addTo(markersLayer);
      });
    } else if (viewOverlay === 'pins') {
      const spreadList = spreadCoLocatedTrials(filteredGeoTrials);
      spreadList.forEach(({ trial, lat, lon }) => {
        const color = getMarkerColor(trial, { colorMode, activeCategory });
        const isSelected = String(trial.ID) === String(selectedTrialId);
        const isLive = !isTrialFinalized(trial);

        const circle = L.circleMarker([lat, lon], {
          radius: isSelected ? 11 : 8,
          fillColor: color,
          color: isSelected ? '#0f172a' : '#ffffff',
          weight: isSelected ? 3.5 : 2.2,
          opacity: 1,
          fillOpacity: isLive ? 0.95 : 0.78,
        }).addTo(markersLayer);

        const eff = getTrialCalculatedEfficacy(trial, activeCategory);
        const effLabel = eff !== null && Number.isFinite(eff) ? `${Math.round(eff)}%` : '—';
        circle.bindTooltip(
          `<div style="font-family:sans-serif;font-size:11px;line-height:1.35;">
            <div style="font-weight:700;color:#0f172a;">${escapeHtml(trial.FormulationName || 'Unknown')}</div>
            <div style="color:#475569;">${escapeHtml(trial.Result || 'Unrated')} · ${escapeHtml(effLabel)} · ${isLive ? 'LIVE' : 'Finalized'}</div>
          </div>`,
          { direction: 'top', offset: [0, -6] }
        );

        circle.on('click', () => {
          setSelectedTrialId(trial.ID);
          setShowSitesDrawer(false);
        });
      });
    } else {
      siteClusters.forEach((site) => {
        const isSelectedSite = selectedSiteKey === site.siteKey;

        if (site.count === 1) {
          const single = site.trials[0];
          const color = getMarkerColor(single, { colorMode, activeCategory });
          const isSelected = String(single.ID) === String(selectedTrialId) || isSelectedSite;
          const isLive = !isTrialFinalized(single);

          const pinIcon = L.divIcon({
            className: 'miklens-single-pin',
            html: `<div style="position:relative;display:flex;align-items:center;justify-content:center;width:28px;height:28px;">
              ${isLive ? `<span style="position:absolute;inset:2px;border-radius:9999px;background:${color};opacity:0.28;"></span>` : ''}
              <span style="width:16px;height:16px;border-radius:9999px;background:${color};border:3px solid ${isSelected ? '#0f172a' : '#ffffff'};box-shadow:0 3px 10px rgba(0,0,0,0.35);display:block;"></span>
            </div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
          });

          const marker = L.marker([site.lat, site.lon], { icon: pinIcon }).addTo(markersLayer);
          const eff = getTrialCalculatedEfficacy(single, activeCategory);
          marker.bindTooltip(
            `<div style="font-family:sans-serif;font-size:11px;">
              <div style="font-weight:700;color:#0f172a;">${escapeHtml(single.FormulationName || 'Unknown')}</div>
              <div style="color:#475569;">${escapeHtml(site.locationName)} · ${eff !== null ? `${Math.round(eff)}%` : escapeHtml(single.Result || 'Unrated')}</div>
            </div>`,
            { direction: 'top', offset: [0, -10] }
          );
          marker.on('click', () => {
            setSelectedSiteKey(site.siteKey);
            setSelectedTrialId(single.ID);
            setShowSitesDrawer(false);
          });
        } else {
          const ringColor = getMarkerColor(site.trials[0], {
            colorMode: colorMode === 'status' ? 'status' : colorMode === 'efficacy' ? 'efficacy' : 'result',
            activeCategory,
            efficacyOverride: site.avgEfficacy,
          });
          const hasLive = site.activeCount > 0;
          const size = site.count >= 50 ? 48 : site.count >= 10 ? 42 : 36;

          const clusterIcon = L.divIcon({
            className: 'miklens-cluster-pin',
            html: `<div style="position:relative;width:${size}px;height:${size}px;border-radius:9999px;background:${isSelectedSite ? '#0f172a' : '#ffffff'};border:3.5px solid ${ringColor};box-shadow:0 6px 18px rgba(15,23,42,0.32);display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;">
              <span style="font-size:${site.count >= 100 ? '12px' : '13px'};font-weight:800;line-height:1;color:${isSelectedSite ? '#ffffff' : '#0f172a'};">${site.count}</span>
              <span style="font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:0.03em;color:${isSelectedSite ? '#cbd5e1' : '#64748b'};margin-top:1px;">plots</span>
              ${hasLive ? `<span style="position:absolute;top:-3px;right:-3px;width:11px;height:11px;border-radius:9999px;background:#10b981;border:2px solid #fff;"></span>` : ''}
            </div>`,
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
          });

          const marker = L.marker([site.lat, site.lon], { icon: clusterIcon }).addTo(markersLayer);
          marker.bindTooltip(
            `<div style="font-family:sans-serif;font-size:11px;">
              <div style="font-weight:700;color:#0f172a;">${escapeHtml(site.locationName)}</div>
              <div style="color:#475569;">${site.count} plots (${site.activeCount} live) · ${site.avgEfficacy !== null ? `${site.avgEfficacy}% avg` : 'Click to inspect'}</div>
            </div>`,
            { direction: 'top', offset: [0, -(size / 2)] }
          );
          marker.on('click', () => {
            setSelectedTrialId(null);
            setSelectedSiteKey(site.siteKey);
            setSitePlotSearch('');
            setShowSitesDrawer(false);
            map.setView([site.lat, site.lon], Math.max(map.getZoom(), 15), { animate: true });
          });
        }
      });
    }

    const fitKey = `${activeCategory}::${filterOwner}::${projectFilter}`;
    if (fittedKeyRef.current !== fitKey) {
      fittedKeyRef.current = fitKey;
      fitAllBounds();
    }
  }, [
    filteredGeoTrials,
    siteClusters,
    viewOverlay,
    colorMode,
    activeCategory,
    selectedTrialId,
    selectedSiteKey,
    filterOwner,
    projectFilter,
    fitAllBounds,
  ]);

  // Invalidate Leaflet size smoothly when inspector drawer opens/closes
  useEffect(() => {
    const timer = setTimeout(() => {
      mapRef.current?.invalidateSize({ pan: false });
    }, 180);
    return () => clearTimeout(timer);
  }, [selectedSiteKey, selectedTrialId, showSitesDrawer]);

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      toastService.show({ msg: 'GPS location is not supported on this device.', type: 'error' });
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        const { latitude, longitude, accuracy } = pos.coords;
        const map = mapRef.current;
        const userLayer = userLocLayerRef.current;
        if (map && userLayer) {
          userLayer.clearLayers();
          L.circle([latitude, longitude], {
            radius: Math.min(accuracy || 40, 250),
            color: '#2563eb',
            weight: 1.5,
            fillColor: '#3b82f6',
            fillOpacity: 0.14,
          }).addTo(userLayer);
          L.circleMarker([latitude, longitude], {
            radius: 7,
            color: '#ffffff',
            weight: 2.5,
            fillColor: '#2563eb',
            fillOpacity: 1,
          }).bindTooltip('Your Current GPS Location').addTo(userLayer);
          map.setView([latitude, longitude], 16, { animate: true });
        }
      },
      (err) => {
        setLocatingGps(false);
        toastService.show({ msg: `Could not get GPS fix: ${err.message}`, type: 'error' });
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleExportCsv = () => {
    if (filteredGeoTrials.length === 0) return;
    const csv = buildMappedTrialsCsv(filteredGeoTrials, activeCategory);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `field-map-${activeCategory}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toastService.show({ msg: `Exported ${filteredGeoTrials.length} mapped trials to CSV`, type: 'success' });
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setFilterOwner('all');
    setStatusFilter('all');
    setResultFilter('all');
    setProjectFilter('');
  };

  const hasActiveFilters = Boolean(
    searchQuery || filterOwner !== 'all' || statusFilter !== 'all' || resultFilter !== 'all' || projectFilter
  );

  const selectedTrialThumb = useMemo(() => getTrialLatestPhotoThumb(selectedTrial), [selectedTrial]);
  const selectedTrialEff = useMemo(
    () => (selectedTrial ? getTrialCalculatedEfficacy(selectedTrial, activeCategory) : null),
    [selectedTrial, activeCategory]
  );
  const selectedTrialDays = useMemo(
    () => (selectedTrial ? calculateEffectiveControlDays(selectedTrial) : 0),
    [selectedTrial]
  );
  const selectedTrialObs = useMemo(() => {
    if (!selectedTrial) return [];
    const parsed = safeJsonParse(selectedTrial.EfficacyDataJSON || selectedTrial.observations, []);
    return Array.isArray(parsed) ? parsed : [];
  }, [selectedTrial]);

  const drawerOpen = Boolean(selectedTrial || selectedSite || showSitesDrawer);

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50/70">
      <TopBar title="Field Map" onMenuClick={onMenuClick} />

      <div className="flex-1 overflow-hidden p-3 sm:p-5 pb-20 md:pb-5 flex flex-col gap-3">
        {/* Top Command Header & KPI Pills */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-3.5 sm:p-4 space-y-3 shrink-0">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#eef5f1] text-[#154734] border border-[#d6e5dc] flex items-center justify-center shrink-0">
                <Compass className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="font-extrabold text-slate-900 text-sm sm:text-base tracking-tight">
                    Geospatial Trial Intelligence
                  </h2>
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${catConfig.color?.badge || 'bg-emerald-100 text-emerald-800'}`}>
                    {catConfig.name}
                  </span>
                  {filterOwner !== 'all' && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-[#154734] border border-emerald-200">
                      {filterOwner === 'mine' ? 'My Trials' : filterOwner === 'others' ? 'Shared / Others' : formatInvestigatorName(filterOwner)}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {mapStats.total} mapped plots across {mapStats.sites} field site{mapStats.sites !== 1 ? 's' : ''} ({mapStats.coveragePct}% GPS coverage of {categoryTrials.length} {catConfig.name.toLowerCase()} trials)
                </p>
              </div>
            </div>

            {/* Compact KPI Strip */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setSelectedTrialId(null);
                  setSelectedSiteKey(null);
                  setShowSitesDrawer(v => !v);
                }}
                className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  showSitesDrawer
                    ? 'bg-[#154734] text-white border-[#154734]'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>{mapStats.sites} Sites</span>
              </button>

              <div className="px-3 py-1.5 rounded-xl bg-emerald-50/80 border border-emerald-200/80 text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>{mapStats.live} Live</span>
              </div>

              {mapStats.avgEff !== null && (
                <div className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-[#154734]" />
                  <span>Avg {catConfig.primaryMetric?.unit === '%' ? `${mapStats.avgEff}%` : mapStats.avgEff}</span>
                </div>
              )}

              {filteredGeoTrials.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 flex items-center gap-1.5 transition cursor-pointer"
                  title="Export Mapped GPS Trials (CSV)"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span className="hidden sm:inline">CSV</span>
                </button>
              )}
            </div>
          </div>

          {/* Search & Filter Toolbar */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={`Search formulation, site, ${catConfig.targetLabel?.toLowerCase() || 'target'}...`}
                className="w-full pl-8 pr-7 py-1.5 text-xs border border-slate-200 rounded-xl bg-slate-50/70 focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {(isAdmin || ownerOptions.length > 0) && (
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <ScientistFilterSelect
                  value={filterOwner}
                  onChange={setFilterOwner}
                  ownerOptions={ownerOptions}
                  mineLabel="My Trials Only"
                  className="bg-transparent outline-none cursor-pointer text-xs max-w-[135px] truncate"
                />
              </div>
            )}

            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              aria-label="Filter by Trial Status"
              className="px-2.5 py-1.5 text-xs font-semibold border border-slate-200 rounded-xl bg-slate-50 text-slate-700 outline-none cursor-pointer"
            >
              <option value="all">All Status</option>
              <option value="active">Live / Active Only</option>
              <option value="finalized">Finalized Only</option>
            </select>

            <select
              value={resultFilter}
              onChange={e => setResultFilter(e.target.value)}
              aria-label="Filter by Result"
              className="px-2.5 py-1.5 text-xs font-semibold border border-slate-200 rounded-xl bg-slate-50 text-slate-700 outline-none cursor-pointer"
            >
              <option value="all">All Ratings</option>
              <option value="Excellent">Excellent</option>
              <option value="Good">Good</option>
              <option value="Fair">Fair</option>
              <option value="Poor">Poor</option>
              <option value="Unrated">Unrated</option>
            </select>

            {categoryProjects.length > 0 && (
              <select
                value={projectFilter}
                onChange={e => setProjectFilter(e.target.value)}
                aria-label="Filter by Project"
                className="px-2.5 py-1.5 text-xs font-semibold border border-slate-200 rounded-xl bg-slate-50 text-slate-700 outline-none cursor-pointer max-w-[150px] truncate"
              >
                <option value="">All Projects</option>
                {categoryProjects.map(p => (
                  <option key={p.ID} value={p.ID}>{p.Name}</option>
                ))}
              </select>
            )}

            <select
              value={colorMode}
              onChange={e => setColorMode(e.target.value)}
              aria-label="Marker Color Mode"
              className="px-2.5 py-1.5 text-xs font-semibold border border-emerald-200 rounded-xl bg-emerald-50/70 text-[#154734] outline-none cursor-pointer"
            >
              <option value="result">Color: Rating</option>
              <option value="efficacy">Color: Efficacy %</option>
              <option value="status">Color: Live vs Finalized</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-2.5 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-xl transition cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Main Map Canvas + Slide-Over Inspector */}
        <div
          data-no-pull-refresh="true"
          className="flex-1 bg-white rounded-2xl shadow-sm border border-slate-200/80 overflow-hidden relative flex flex-col md:flex-row min-h-[340px]"
        >
          {/* Floating Layer & Mode Controls */}
          {categoryGeoTrials.length > 0 && (
            <>
              <div className="absolute top-3 left-3 z-[400] flex flex-wrap items-center gap-2 pointer-events-auto">
                {/* Base Layer Pill */}
                <div className="flex items-center bg-white/95 backdrop-blur-md p-1 rounded-xl border border-slate-200/90 shadow-md text-[11px] font-semibold">
                  {Object.values(MAP_LAYERS).map(layer => (
                    <button
                      key={layer.id}
                      type="button"
                      onClick={() => setActiveLayerId(layer.id)}
                      className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                        activeLayerId === layer.id
                          ? 'bg-[#154734] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      {layer.label}
                    </button>
                  ))}
                </div>

                {/* Overlay Mode Pill */}
                <div className="flex items-center bg-white/95 backdrop-blur-md p-1 rounded-xl border border-slate-200/90 shadow-md text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setViewOverlay('clusters')}
                    className={`px-2.5 py-1 rounded-lg flex items-center gap-1 transition cursor-pointer ${
                      viewOverlay === 'clusters' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                    title="Group co-located plots by station"
                  >
                    <Layers className="w-3 h-3" />
                    <span>Clusters</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewOverlay('pins')}
                    className={`px-2.5 py-1 rounded-lg flex items-center gap-1 transition cursor-pointer ${
                      viewOverlay === 'pins' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                    title="Spread co-located plots so every pin is clickable"
                  >
                    <MapIcon className="w-3 h-3" />
                    <span>All Pins</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewOverlay('heat')}
                    className={`px-2.5 py-1 rounded-lg flex items-center gap-1 transition cursor-pointer ${
                      viewOverlay === 'heat' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                    title="Regional efficacy hotspots"
                  >
                    <Flame className="w-3 h-3" />
                    <span>Heat Zones</span>
                  </button>
                </div>
              </div>

              {/* Bottom-Right Map Navigation Stack */}
              <div className="absolute bottom-4 right-3 z-[400] flex flex-col gap-1.5 pointer-events-auto">
                <button
                  type="button"
                  onClick={() => mapRef.current?.zoomIn()}
                  className="w-9 h-9 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-md flex items-center justify-center text-slate-700 hover:bg-slate-50 cursor-pointer"
                  title="Zoom In"
                >
                  <Plus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => mapRef.current?.zoomOut()}
                  className="w-9 h-9 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-md flex items-center justify-center text-slate-700 hover:bg-slate-50 cursor-pointer"
                  title="Zoom Out"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={fitAllBounds}
                  className="w-9 h-9 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-md flex items-center justify-center text-slate-700 hover:bg-slate-50 cursor-pointer"
                  title="Fit All Mapped Sites"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleLocateMe}
                  disabled={locatingGps}
                  className="w-9 h-9 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-md flex items-center justify-center text-[#154734] hover:bg-emerald-50 cursor-pointer disabled:opacity-50"
                  title="Locate My GPS Position"
                >
                  <Crosshair className={`w-4 h-4 ${locatingGps ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {/* Compact Bottom-Left Legend */}
              <div className="hidden sm:flex absolute bottom-3 left-3 z-[400] items-center gap-2.5 bg-white/92 backdrop-blur-md px-3 py-1.5 rounded-xl border border-slate-200/90 shadow-sm text-[11px] font-medium text-slate-700">
                {colorMode === 'status' ? (
                  <>
                    <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Live</span>
                    <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-slate-600 inline-block" /> Finalized</span>
                  </>
                ) : (
                  Object.entries(RESULT_COLORS).filter(([k]) => k).map(([label, clr]) => (
                    <span key={label} className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: clr }} />
                      <span>
                        {colorMode === 'efficacy'
                          ? (label === 'Excellent' ? '≥90%' : label === 'Good' ? '70–89%' : label === 'Fair' ? '50–69%' : '<50%')
                          : label}
                      </span>
                    </span>
                  ))
                )}
              </div>
            </>
          )}

          {tileOfflineNotice && (
            <div className="absolute top-14 left-1/2 -translate-x-1/2 z-[450] flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-600/95 text-white text-xs font-semibold shadow-lg pointer-events-none">
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>Map tiles unavailable offline — showing GPS pins</span>
            </div>
          )}

          {/* Leaflet Map Container */}
          {categoryGeoTrials.length > 0 ? (
            <div className="flex-1 relative min-h-[320px]">
              <div ref={containerRef} className="w-full h-full z-10" />
              {filteredGeoTrials.length === 0 && (
                <div className="absolute inset-0 z-[420] bg-white/80 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center">
                  <p className="font-bold text-slate-800 text-sm sm:text-base">No mapped plots match your active filters</p>
                  <p className="text-xs text-slate-500 mt-1">{categoryGeoTrials.length} GPS trials exist in {catConfig.name}.</p>
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="mt-3 px-4 py-2 rounded-xl bg-[#154734] text-white text-xs font-bold shadow-xs cursor-pointer"
                  >
                    Clear Map Filters
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center w-full h-full text-slate-500 gap-2 p-6 text-center">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mb-1">
                <MapPin className="w-6 h-6" />
              </div>
              <p className="font-bold text-slate-800 text-base">No GPS-tagged {catConfig.name} trials found</p>
              <p className="text-xs sm:text-sm max-w-sm text-slate-500">
                Capture or enter latitude/longitude coordinates on field trials to unlock satellite clustering and site analytics.
              </p>
              <button
                type="button"
                onClick={() => navigate('/trials')}
                className="mt-2 px-4 py-2 rounded-xl bg-[#154734] text-white text-xs font-bold shadow-xs cursor-pointer"
              >
                Open Trials Tab
              </button>
            </div>
          )}

          {/* Inspector Drawer (Sites Directory / Site Plot List / Trial Detail Preview) */}
          {drawerOpen && (
            <div className="absolute inset-x-0 bottom-0 max-h-[62%] md:static md:max-h-none md:w-96 border-t md:border-t-0 md:border-l border-slate-200 bg-white flex flex-col z-[500] shadow-2xl md:shadow-none rounded-t-2xl md:rounded-none">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/90 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  {selectedTrial && selectedSite && (
                    <button
                      type="button"
                      onClick={() => setSelectedTrialId(null)}
                      className="p-1 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
                      title="Back to Site Plots"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                  )}
                  <span className="text-xs font-extrabold text-slate-700 uppercase tracking-wide truncate">
                    {selectedTrial
                      ? 'Plot Intelligence'
                      : selectedSite
                      ? `Site (${selectedSite.count} Plots)`
                      : `Field Sites (${siteClusters.length})`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTrialId(null);
                    setSelectedSiteKey(null);
                    setShowSitesDrawer(false);
                  }}
                  className="p-1 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {selectedTrial ? (
                <>
                  <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    {selectedTrialThumb && (
                      <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100 h-36">
                        <img
                          src={selectedTrialThumb}
                          alt={selectedTrial.FormulationName || 'Plot preview'}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="font-extrabold text-slate-900 text-sm leading-snug">
                          {selectedTrial.FormulationName || 'Unknown Formulation'}
                        </h4>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                          isTrialFinalized(selectedTrial)
                            ? 'bg-slate-100 text-slate-600'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {isTrialFinalized(selectedTrial) ? 'Finalized' : 'LIVE'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                        <span
                          className="px-2 py-0.5 rounded-full text-[11px] font-bold text-white"
                          style={{ background: RESULT_COLORS[selectedTrial.Result || ''] || RESULT_COLORS[''] }}
                        >
                          {selectedTrial.Result || 'Unrated'}
                        </span>
                        {selectedTrial.Dosage && (
                          <span className="text-xs text-slate-600 font-semibold flex items-center gap-1">
                            <FlaskConical className="w-3 h-3 text-slate-400" />
                            {selectedTrial.Dosage}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/70">
                        <span className="text-[10px] font-bold uppercase text-emerald-700 block">
                          {catConfig.primaryMetric?.label || 'Efficacy'}
                        </span>
                        <span className="text-lg font-extrabold text-emerald-900">
                          {selectedTrialEff !== null && Number.isFinite(selectedTrialEff)
                            ? `${Math.round(selectedTrialEff)}${catConfig.primaryMetric?.unit || '%'}`
                            : '—'}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70">
                        <span className="text-[10px] font-bold uppercase text-slate-500 block">
                          Sustained Control
                        </span>
                        <span className="text-lg font-extrabold text-slate-800">
                          {selectedTrialDays > 0 ? `${selectedTrialDays}d` : '—'}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2 text-xs text-slate-600 bg-slate-50/70 p-3 rounded-xl border border-slate-100">
                      <div className="flex items-center gap-2">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{selectedTrial.Location || `${selectedTrial.Lat}, ${selectedTrial.Lon}`}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{formatDate(selectedTrial.Date) || 'No date'}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Target className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">
                          {catConfig.targetLabel || 'Target'}: {selectedTrial[catConfig.targetField] || selectedTrial.WeedSpecies || selectedTrial.Target || 'N/A'}
                        </span>
                      </div>
                    </div>

                    {selectedTrialObs.length > 0 && (
                      <div className="border-t border-slate-100 pt-3">
                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wide block mb-2">
                          Recent Observations ({selectedTrialObs.length})
                        </span>
                        <div className="space-y-1.5">
                          {selectedTrialObs.slice(-4).map((o, idx) => {
                            const val = getObservationPrimaryValue(o, activeCategory);
                            return (
                              <div key={idx} className="flex justify-between items-center text-xs py-1 border-b border-slate-50">
                                <span className="font-medium text-slate-600">DAA {o.daa ?? o.day ?? 0}</span>
                                <span className="font-bold text-slate-800">
                                  {val !== null && val !== undefined ? `${val}${catConfig.primaryMetric?.unit || '%'}` : 'Logged'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="p-3.5 border-t border-slate-100 bg-slate-50 space-y-2 shrink-0">
                    <div className="grid grid-cols-2 gap-2">
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${selectedTrial.Lat},${selectedTrial.Lon}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 py-2 rounded-xl text-xs font-bold transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Directions
                      </a>
                      <button
                        type="button"
                        onClick={() => navigate(`/trials?focus=${encodeURIComponent(selectedTrial.ID)}`)}
                        className="flex items-center justify-center gap-1 bg-[#154734] hover:bg-[#0e3828] text-white py-2 rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
                      >
                        Open Trial <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </>
              ) : selectedSite ? (
                <>
                  <div className="p-3.5 border-b border-slate-100 space-y-2.5 shrink-0">
                    <div>
                      <h4 className="font-bold text-slate-900 text-sm truncate">{selectedSite.locationName}</h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {selectedSite.lat.toFixed(5)}, {selectedSite.lon.toFixed(5)} · {selectedSite.activeCount} live · {selectedSite.finalizedCount} finalized
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="search"
                          value={sitePlotSearch}
                          onChange={e => setSitePlotSearch(e.target.value)}
                          placeholder="Filter plots at this site..."
                          className="w-full pl-7 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white outline-none"
                        />
                      </div>
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${selectedSite.lat},${selectedSite.lon}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1 shrink-0"
                        title="Directions to Site"
                      >
                        <ExternalLink className="w-3 h-3" /> Map
                      </a>
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto p-3 space-y-2">
                    {siteDrawerTrials.map((t) => {
                      const eff = getTrialCalculatedEfficacy(t, activeCategory);
                      const isLive = !isTrialFinalized(t);
                      return (
                        <button
                          key={t.ID}
                          type="button"
                          onClick={() => setSelectedTrialId(t.ID)}
                          className="w-full text-left p-2.5 rounded-xl border border-slate-200/80 hover:border-emerald-400 hover:bg-emerald-50/30 transition flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ background: RESULT_COLORS[t.Result || ''] || RESULT_COLORS[''] }}
                              />
                              <span className="text-xs font-bold text-slate-800 truncate">{t.FormulationName || 'Unknown'}</span>
                              {isLive && (
                                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-700">LIVE</span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 truncate mt-0.5">
                              {t.Dosage || 'Std'} · {formatDate(t.Date) || '—'}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {eff !== null && Number.isFinite(eff) && (
                              <span className="text-xs font-bold text-[#154734] bg-[#eef5f1] px-2 py-0.5 rounded-md">
                                {Math.round(eff)}{catConfig.primaryMetric?.unit || '%'}
                              </span>
                            )}
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="flex-1 overflow-y-auto p-3 space-y-2">
                  {siteClusters.map((site) => (
                    <button
                      key={site.siteKey}
                      type="button"
                      onClick={() => {
                        setSelectedSiteKey(site.siteKey);
                        setSelectedTrialId(site.count === 1 ? site.trials[0].ID : null);
                        mapRef.current?.setView([site.lat, site.lon], Math.max(mapRef.current.getZoom(), 15), { animate: true });
                      }}
                      className="w-full text-left p-3 rounded-xl border border-slate-200/80 hover:border-emerald-400 hover:bg-emerald-50/30 transition flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-800 truncate">{site.locationName}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {site.count} plot{site.count !== 1 ? 's' : ''}
                          {site.activeCount > 0 ? ` · ${site.activeCount} live` : ''}
                          {site.avgEfficacy !== null ? ` · ${site.avgEfficacy}% avg` : ''}
                        </p>
                      </div>
                      <CheckCircle2 className="w-4 h-4 text-[#154734] shrink-0 opacity-60" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
