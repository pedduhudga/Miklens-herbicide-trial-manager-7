import React, { useState, useMemo, useRef, useEffect, useCallback, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAppState } from '../hooks/useAppState.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { useTrialsFilter } from '../hooks/useTrialsFilter.js';
import { fbGetAllUsers } from '../services/firebaseAuth.js';
import TopBar from '../components/TopBar.jsx';
import Modal from '../components/Modal.jsx';
import ErrorBoundary from '../components/ErrorBoundary.jsx';
import { addTrial, deleteTrial, updateTrial, uploadPhoto, apiCall, validateCategoryDataOperation, saveMassObservationBatch } from '../services/dataLayer.js';
import {
  Plus, Trash2, Edit, Copy, ChevronRight, ChevronLeft, ChevronDown, Activity, MapPin, Calendar,
  CheckCircle, Camera, Grid, Info, Sparkles, Search, Filter, X,
  FileText, Printer, BarChart3, Eye, CloudRain, Wind, Thermometer,
  Droplets, Image as ImageIcon, FolderPlus, FlaskConical, User, Hash, SlidersHorizontal,
  QrCode, BrainCircuit, TrendingDown, Download, RefreshCw, Leaf,
  Navigation, FolderOpen, Lock, Unlock,
  FileDown, Share2, MoreVertical, FileSpreadsheet,
  FileCode, MonitorPlay, Archive, Pencil, ScanLine, Crop, Clock, Calculator, Loader2, Shield, ShieldCheck,
  Table, Zap, Layers, Target, Check, Columns3, Ruler, Play, Pause
} from 'lucide-react';
import jStat from 'jstat';
import { safeJsonParse, safeDecodeURIComponent } from '../utils/helpers.js';
import { resolvePhotoSrc, getPhotoThumbnailSrc, isPhotoBroken, getDriveFileId, compressImage, deduplicatePhotoList } from '../utils/photoUtils.js';
import { getCategoryConfig, getPrimaryObservationField, getObservationPrimaryValue, calculateEfficacy, getRatingFromEfficacy, getEWRSScale } from '../utils/categoryConfig.js';
import { calculateDAA, toDateKey, formatPhotoDate, toDatetimeLocal, formatDate, formatDateTime, parseDateFromFilename, parsePhotoInfoFromFilename, parseCustomDate } from '../utils/dateUtils.js';
import { normalizeObservation } from '../utils/categoryObservationUtils.js';
import { validateEfficacyData } from '../utils/analysisUtils.js';
import { canonicalizeWeedSpecies, getWeedBiology, getWeedEPPOCode } from '../utils/weedUtils.js';
import CameraCapture from '../components/CameraCapture.jsx';
import CropperModal from '../components/CropperModal.jsx';
import CategoryValidationAlert, { showCategoryValidationToast } from '../components/CategoryValidationAlert.jsx';
import PhotoAnalyzerView from '../components/PhotoAnalyzerView.jsx';
import GridWeedCoverTool from '../components/GridWeedCoverTool.jsx';
import SprayWeatherRiskBadge from '../components/SprayWeatherRiskBadge.jsx';
import { analyzePhoto, analyzePhotosBatch, identifyWeedFromPhoto as identifyWeedFromPhotoService, getAPIKeys, generateTextWithAI, parseHarvestTextLog } from '../services/multiProviderAI.js';
import TrialCard from '../components/TrialCard.jsx';
import FormulationQuickPeekModal from '../components/FormulationQuickPeekModal.jsx';
import VoiceFieldScoutModal from '../components/VoiceFieldScoutModal.jsx';
import { isFormulationEligibleForTrial, getTrialCalculatedEfficacy, findTrialByFocusParam, getCategoryFormulationsForTrial, filterFormulationsForDropdown, getFormulationIngredientsCount } from '../utils/formulationTrialUtils.js';
import { findDuplicateTrial } from '../utils/formulationDuplicateUtils.js';
import { calculateEffectiveControlDays, getDetailedControlDaysInfo } from '../utils/trialLifecycle.js';
import TrialFiltersBar from '../components/trials/TrialFiltersBar.jsx';
import TrialTimelineView from '../components/trials/TrialTimelineView.jsx';
import TrialKanbanBoard from '../components/trials/TrialKanbanBoard.jsx';
import PhotoComparisonModal from '../components/PhotoComparisonModal.jsx';
import ProjectRapidEntryTable from '../components/trials/ProjectRapidEntryTable.jsx';
import ProjectBatchObservationModal from '../components/trials/ProjectBatchObservationModal.jsx';
import ProjectDataHealthModal from '../components/projects/ProjectDataHealthModal.jsx';
import { applyDataCorrection } from '../utils/dataQualityDoctor.js';
import { mergePlotObservationForDate, buildMassObservationPayload } from '../utils/massObservationUtils.js';
import BatchApplicationModal from '../components/trials/BatchApplicationModal.jsx';
import TrialRepCompareModal from '../components/trials/TrialRepCompareModal.jsx';
import TrialApplicationModal from '../components/trials/TrialApplicationModal.jsx';
import TrialHarvestPickingModal from '../components/trials/TrialHarvestPickingModal.jsx';
import TrialReportColumnsModal from '../components/trials/TrialReportColumnsModal.jsx';
import { prefetchTrialPhotos } from '../services/photoCacheService.js';
import { saveSyncQueueOffline } from '../services/offlineStorage.js';
import { GEMINI_FALLBACK_MODELS } from '../utils/aiConstants.js';
import {
  generateComprehensivePdf,
  generateScientificReport,
  generatePpt,
  exportToCSV,
  exportMultipleTrialsToCSV,
  exportAllTrialsCSV,
  exportJson as exportJsonFile,
  exportFieldReportTxt,
  exportHtmlReport,
  exportTrialDocx,
  shareTrial as shareTrialFn,
} from '../services/trialReports.js';
import { fetchWeather, fetchSoilData, fetchObservationWeather } from '../services/weather.js';
import { EPPO_CODES, BBCH_STAGES, lookupEPPO } from '../utils/eppoBBCHData.js';
import { detectOutliers } from '../utils/statsUtils.js';
import {
  INPUT_CATEGORIES,
  DOSAGE_UNITS,
  APPLICATION_METHODS,
  CATEGORY_INPUT_PRESETS,
  normalizeApplicationItem,
  parseAgronomicInputLog,
  getInputCategoryBadge
} from '../utils/agronomicInputs.js';
import {
  HARVEST_YIELD_UNITS,
  CULL_REASONS,
  normalizePickingItem,
  calculateHarvestTotals as calcHarvestTotalsScientific,
  exportHarvestCSV
} from '../utils/harvestUtils.js';

const getAutomaticPotPrefix = (targetTrial, allTrials) => {
  if (!targetTrial || !allTrials) return '';
  const treatmentName = targetTrial.FormulationName || targetTrial.FormulationID;
  if (!treatmentName) return '';
  
  const siblingTrials = allTrials.filter(t => 
    t.ProjectID === targetTrial.ProjectID && 
    (t.FormulationName === treatmentName || t.FormulationID === treatmentName)
  );

  const parseCoords = (label) => {
    if (!label) return { row: 999, col: 999, seq: 9999 };
    const rcMatch = label.match(/R(?:ow)?\s*(\d+)\s*C(?:ol)?\s*(\d+)/i);
    if (rcMatch) {
      return { row: parseInt(rcMatch[1], 10), col: parseInt(rcMatch[2], 10), seq: 9999 };
    }
    const seqMatch = label.match(/(?:P(?:ot)?\s*)?(\d+)/i);
    if (seqMatch) {
      return { row: 999, col: 999, seq: parseInt(seqMatch[1], 10) };
    }
    return { row: 999, col: 999, seq: 9999 };
  };

  const sortedSiblings = [...siblingTrials].sort((a, b) => {
    const aCoords = parseCoords(a.PotLabel);
    const bCoords = parseCoords(b.PotLabel);
    if (aCoords.row !== bCoords.row) return aCoords.row - bCoords.row;
    if (aCoords.col !== bCoords.col) return aCoords.col - bCoords.col;
    return aCoords.seq - bCoords.seq;
  });

  const idx = sortedSiblings.findIndex(t => t.ID === targetTrial.ID);
  if (idx >= 0) {
    const potLetter = String.fromCharCode(65 + idx);
    return `Plant ${idx + 1} (Pot ${potLetter})`;
  }
  return '';
};

export const SCIENTIFIC_FOCUS_TAGS = [
  { value: 'Whole Canopy (Standard)', label: 'Whole Canopy (Standard)', hint: 'Hold the camera parallel to the ground to avoid perspective bias for ground cover.' },
  { value: 'Leaf Close-up (Top / Adaxial)', label: 'Leaf Close-up (Top / Adaxial)', hint: 'Ensure leaf is centered and in focus. Avoid casting shadows with your hand or device.' },
  { value: 'Leaf Close-up (Underside / Abaxial)', label: 'Leaf Close-up (Underside / Abaxial)', hint: 'Turn the leaf over and shield it from direct sunlight to capture spores, eggs, or mites clearly.' },
  { value: 'Leaf Close-up (New Growth)', label: 'Leaf Close-up (New Growth)', hint: 'Take a high-detail close-up of young leaves at the top of the plant to detect immobile deficiencies (Iron/Calcium).' },
  { value: 'Leaf Close-up (Old Growth)', label: 'Leaf Close-up (Old Growth)', hint: 'Take a high-detail close-up of mature leaves near the bottom of the plant to detect mobile deficiencies (Nitrogen/Potassium).' },
  { value: 'Stem / Meristem Close-up', label: 'Stem / Meristem Close-up', hint: 'Focus directly on stems, node junctions, or growing tips. Avoid hand shadows.' },
  { value: 'Fruit / Produce Close-up', label: 'Fruit / Produce Close-up', hint: 'Ensure fruits/produce are centered and in focus. Avoid extreme glare.' }
];

export const FOCUS_PREFIX_REGEX = /^(Plant \d+ \(Pot [A-Z]\)|Pot [a-zA-Z0-9_\-\s]+) - /;

import AppSharingModal from '../components/AppSharingModal.jsx';
import SprayCalculatorModal from '../components/SprayCalculatorModal.jsx';
import TrialDesignGuideModal from '../components/TrialDesignGuideModal.jsx';
import QRCodeLib from 'qrcode';

const RESULT_COLORS = {
  'Excellent': 'bg-emerald-100 text-emerald-700',
  'Good': 'bg-blue-100 text-blue-700',
  'Fair': 'bg-amber-100 text-amber-700',
  'Poor': 'bg-red-100 text-red-700',
  'Control': 'bg-purple-100 text-purple-700',
};

const emptyForm = (category = 'herbicide') => {
  const catConfig = getCategoryConfig(category);
  const base = {
    Category: category,
    TrialName: '',
    ProjectID: '', BlockID: '', FormulationID: '', FormulationName: '', InvestigatorName: '',
    TrialDesign: 'Standard',
    Date: toDatetimeLocal(new Date()), Location: '', Dosage: '',
    Lat: '', Lon: '',
    Result: '', Notes: '', Conclusion: '',
    IsControl: false, IsStandardCheck: false, IsCompleted: false,
    ControlFinalized: false, FinalizationDate: '', FinalControlDuration: '',
    Temperature: '', Humidity: '', Windspeed: '', Rain: '',
    Replication: '', PlotNumber: '',
    BBCHCode: '', GPSLatitude: '', GPSLongitude: '',
    SoilPH: '', SoilClay: '', SoilSand: '', SoilOC: '', SoilTexture: '',
    YieldValue: '', YieldUnit: 'g/pot', YieldNotes: '', GrainMoisture: '', ThousandGrainWeight: '', HarvestDAA: '',
    IsLive: true,
    ApplicationTiming: '',
    // Agronomic metadata
    Crop: '', Variety: '', SiteType: 'Greenhouse / Polyhouse',
    PreviousCrop: '', IrrigationMethod: '', PlantPopulation: '',
  };
  // Add category-specific fields with empty defaults
  catConfig.specificFields.forEach(f => {
    if (!(f.key in base)) base[f.key] = '';
  });
  return base;
};

const fuzzyMatch = (text, query) => {
  if (!text) return false;
  text = text.toLowerCase();
  query = query.toLowerCase().trim();
  const tokens = query.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  return tokens.every(token => {
    if (text.includes(token)) return true;
    let searchIdx = 0;
    for (let i = 0; i < token.length; i++) {
      searchIdx = text.indexOf(token[i], searchIdx);
      if (searchIdx === -1) return false;
      searchIdx++;
    }
    return true;
  });
};

// Global lock to serialize direct photo uploads to Google Apps Script and prevent concurrency limits
let _directUploadLock = Promise.resolve();

export default function Trials({ onMenuClick }) {
  const { state, updateState, getAppState, dispatch } = useAppState();
  const { isViewer, user, isAdmin, isDeveloper } = useAuth();
  const canDownload = !isViewer && user?.tabPermissions?.['Allow Downloads'] !== false;

  const isOwnData = useCallback((record) => {
    if (isAdmin) return true;
    if (!record) return true;
    const ownUid = user?.uid || user?.ID || user?.id;
    return !record.CreatedBy || record.CreatedBy === ownUid;
  }, [user, isAdmin]);

  const isTrialPendingSync = useCallback((t) => {
    return (state.syncQueue || []).some(item => 
      (item.payload && (String(item.payload.ID) === String(t.ID) || String(item.payload.trialId) === String(t.ID))) || 
      String(item.trialId) === String(t.ID) || 
      item.id === `sync_${t.ID}`
    );
  }, [state.syncQueue]);
  const location = useLocation();
  const navigate = useNavigate();
  const activeCategory = state.activeCategory || 'herbicide';
  const catConfig = getCategoryConfig(activeCategory);
  const isFromAi = location.state?.from === 'ai-assistant' ||
    new URLSearchParams(location.search).get('from') === 'ai-assistant' ||
    (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('return_to_ai_assistant') === 'true');

  // ── DERIVED DATA (Memoized for instant re-renders) ──────────────────
  const trials = useMemo(() => (state.trials || []).filter(t => t.Category === activeCategory || (!t.Category && activeCategory === 'herbicide')), [state.trials, activeCategory]);
  const formulations = useMemo(() => getCategoryFormulationsForTrial(state.formulations || [], activeCategory, true), [state.formulations, activeCategory]);
  const projects = useMemo(() => (state.projects || []).filter(p => p.Category === activeCategory || (!p.Category && activeCategory === 'herbicide')), [state.projects, activeCategory]);

  // Formulations eligible to be linked to new trials (any saved formulation with >= 1 ingredient)
  const eligibleFormulations = useMemo(() => {
    return formulations.filter(isFormulationEligibleForTrial);
  }, [formulations]);

  const [isFormDropdownOpen, setIsFormDropdownOpen] = useState(false);
  const formDropdownRef = useRef(null);
  useEffect(() => {
    if (!isFormDropdownOpen) return;
    const handleOutside = (e) => {
      if (formDropdownRef.current && !formDropdownRef.current.contains(e.target)) {
        setIsFormDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [isFormDropdownOpen]);

  // Memoized project lookup for TrialCard and groupings
  const projectMap = useMemo(() => {
    const map = {};
    projects.forEach(p => { map[p.ID] = p; });
    return map;
  }, [projects]);

  // --- List view state ---
  const [activeTab, setActiveTab] = useState('all');
  const [search, setSearch] = useState('');
  // ⚡ Bolt: Defer search value to prevent blocking the main thread during typing on large datasets
  const deferredSearch = useDeferredValue(search);
  const [filterFormulation, setFilterFormulation] = useState('');
  const [filterResult, setFilterResult] = useState('');
  const [filterProject, setFilterProject] = useState('');
  const [sortBy, setSortBy] = useState('date-desc');
  const [filterOwner, setFilterOwner] = useState('all');
  const [performanceFilter, setPerformanceFilter] = useState('all');
  const [showFilters, setShowFilters] = useState(false);
  const [isTimelineView, setIsTimelineView] = useState(() => {
    const saved = localStorage.getItem('isTimelineView');
    return saved !== null ? saved === 'true' : true;
  });
  const [viewMode, setViewMode] = useState(() => {
    const saved = localStorage.getItem('trialViewMode');
    if (saved === 'grid' || saved === 'timeline' || saved === 'kanban') return saved;
    const savedTL = localStorage.getItem('isTimelineView');
    return savedTL === 'false' ? 'grid' : 'timeline';
  });
  const [selectedForBulk, setSelectedForBulk] = useState(new Set());
  const [collapsedSections, setCollapsedSections] = useState({});
  const [projectSearchQuery, setProjectSearchQuery] = useState('');
  const [projectDesignFilter, setProjectDesignFilter] = useState('');
  const [projectInvestigatorFilter, setProjectInvestigatorFilter] = useState('');
  const [projectDisplayMode, setProjectDisplayMode] = useState(() => {
    return localStorage.getItem('projectDisplayMode') || 'focus'; // 'focus' | 'stacked'
  });
  const [focusedProjectId, setFocusedProjectId] = useState(null);
  const [accordionSoloMode, setAccordionSoloMode] = useState(true);
  const [projectPlotsViewMode, setProjectPlotsViewMode] = useState({}); // { [pid]: 'cards' | 'table' | 'columns' }
  const [projectPlotsSortMode, setProjectPlotsSortMode] = useState({}); // { [pid]: 'column' | 'row' }
  const [projectDesignTab, setProjectDesignTab] = useState('all');
  const [batchObsModalProject, setBatchObsModalProject] = useState(null);
  const [dataHealthModalData, setDataHealthModalData] = useState(null);
  const [batchAppModalData, setBatchAppModalData] = useState(null); // { trials: [], project: null }

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDesignGuideOpen, setIsDesignGuideOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [sharingTrial, setSharingTrial] = useState(null);

  const handleOpenShareModal = useCallback((trial) => {
    setSharingTrial(trial);
    setIsShareModalOpen(true);
  }, []);

  const handleSaveSharing = useCallback(async (sharedWith, sharedWithEdit) => {
    if (!sharingTrial) return;
    setIsShareModalOpen(false);
    
    const updatedTrial = {
      ...sharingTrial,
      SharedWith: sharedWith,
      SharedWithEdit: sharedWithEdit
    };
    const newTrials = state.trials.map(t => t.ID === sharingTrial.ID ? updatedTrial : t);
    updateState({ trials: newTrials });

    try {
      await updateTrial(updatedTrial, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Sharing permissions updated successfully', type: 'success' } }));
    } catch (err) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to update sharing permissions', type: 'error' } }));
      updateState({ trials: state.trials });
    }
  }, [sharingTrial, state.trials, updateState, getAppState]);
  const [customiseReportModalOpen, setCustomiseReportModalOpen] = useState(false);
  const [reportFieldSelection, setReportFieldSelection] = useState({});
  const [pendingReportExport, setPendingReportExport] = useState(null);
  const [editingTrial, setEditingTrial] = useState(null);
  const [formData, setFormData] = useState(emptyForm(activeCategory));

  // --- Detail modal ---
  const [activeTrial, setActiveTrial] = useState(null);
  const activeTrialRef = useRef(activeTrial);
  activeTrialRef.current = activeTrial;
  const detailTrial = activeTrial ? (trials.find(t => t.ID === activeTrial.ID) || activeTrial) : null;
  const [detailTab, setDetailTab] = useState('info');
  const [selectedPhotoForDetails, setSelectedPhotoForDetails] = useState(null);

  // --- Observation modal ---
  const [isObsModalOpen, setIsObsModalOpen] = useState(false);
  const [editingObsIdx, setEditingObsIdx] = useState(null);
  const [quickEditObs, setQuickEditObs] = useState(null); // { obsIdx, fieldKey, label, value }
  const [obsForm, setObsForm] = useState({ daa: '', date: toDatetimeLocal(new Date()), notes: '', weedDetails: [], weatherTemp: '', weatherHumidity: '', weatherWind: '', weatherRain: '', bbchStage: '', phytotoxicityPct: '', phytotoxicityNotes: '', photos: [] });
  const [obsDragOver, setObsDragOver] = useState(false);
  const bulkObsPhotoInputRef = useRef(null);

  // --- Voice Field Scout ---
  const [isVoiceScoutOpen, setIsVoiceScoutOpen] = useState(false);

  const handleApplyVoiceScout = useCallback((parsed) => {
    if (!parsed) return;

    let target = activeTrial;
    if (!target && (parsed.trialName || parsed.formulation || parsed.plot)) {
      const q = (parsed.trialName || parsed.formulation || '').toLowerCase();
      const plotQ = (parsed.plot || '').toLowerCase();
      target = trials.find(t => 
        (q && t.TrialName && t.TrialName.toLowerCase().includes(q)) ||
        (q && t.FormulationName && t.FormulationName.toLowerCase().includes(q)) ||
        (q && t.ID && String(t.ID).toLowerCase() === q) ||
        (plotQ && ((t.PlotNumber && String(t.PlotNumber).toLowerCase() === plotQ) || (t.Plot && String(t.Plot).toLowerCase() === plotQ)))
      );
    }
    if (!target && trials.length === 1) {
      target = trials[0];
    }

    if (target) {
      setActiveTrial(target);
      const today = new Date().toISOString().split('T')[0];
      const daaVal = parsed.daa !== null && parsed.daa !== undefined ? String(parsed.daa) : (target.Date ? String(calculateDAA(today, target.Date)) : '');
      
      const weedEntries = Object.entries(parsed.weedControl || {}).map(([species, ctrl]) => ({
        species,
        control: ctrl,
        density: '',
        height: ''
      }));

      const primaryField = getPrimaryObservationField(activeCategory);
      const overallVal = parsed.efficacy !== null && parsed.efficacy !== undefined ? parsed.efficacy : (weedEntries.length > 0 ? weedEntries[0].control : '');

      setObsForm(prev => ({
        ...prev,
        daa: daaVal,
        date: today,
        notes: parsed?.notes ? (prev.notes ? `${prev.notes} | ${parsed.notes}` : parsed.notes) : prev.notes,
        phytotoxicityPct: parsed?.phytotoxicityPct ?? prev.phytotoxicityPct,
        phytotoxicityNotes: parsed.cropInjury ? (prev.phytotoxicityNotes ? `${prev.phytotoxicityNotes} | ${parsed.cropInjury}` : parsed.cropInjury) : prev.phytotoxicityNotes,
        bbchStage: parsed.bbch ? String(parsed.bbch) : prev.bbchStage,
        weatherTemp: parsed.weather?.temp ? String(parsed.weather.temp) : prev.weatherTemp,
        weatherHumidity: parsed.weather?.humidity ? String(parsed.weather.humidity) : prev.weatherHumidity,
        weatherRain: parsed.weather?.rain ? String(parsed.weather.rain) : prev.weatherRain,
        weatherWind: parsed.weather?.wind ? String(parsed.weather.wind) : prev.weatherWind,
        weedDetails: weedEntries.length > 0 ? weedEntries : prev.weedDetails,
        [primaryField]: overallVal !== '' ? overallVal : prev[primaryField]
      }));

      setEditingObsIdx(null);
      setIsObsModalOpen(true);
      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: {
          msg: `Voice data applied to observation modal for ${target.TrialName || target.FormulationName || 'Trial'}!`,
          type: 'success'
        }
      }));
    } else {
      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: {
          msg: 'Voice dictation captured, but no matching trial was found. Please select a trial card first.',
          type: 'info'
        }
      }));
    }
  }, [activeTrial, trials, activeCategory]);

  // --- Plot & Site Data collapsible ---
  const [plotDataOpen, setPlotDataOpen] = useState(false);

  // --- Baseline warning dialog ---
  const [baselineWarningOpen, setBaselineWarningOpen] = useState(false);
  const [pendingObsSave, setPendingObsSave] = useState(null);

  // --- Application modal ---
  const [isAppModalOpen, setIsAppModalOpen] = useState(false);
  const [editingAppIdx, setEditingAppIdx] = useState(null);
  const [appForm, setAppForm] = useState({
    code: '',
    inputType: 'fertilizer',
    productName: '',
    activeIngredient: '',
    date: toDatetimeLocal(new Date()),
    dosage: '',
    dosageUnit: 'L/ha',
    cropStage: '',
    targetStage: '',
    method: 'Foliar Spray',
    targetPurpose: '',
    operator: '',
    appliedScope: 'Plot-level',
    temp: '',
    humidity: '',
    windspeed: '',
    rain: 'No',
    notes: '',
    adjuvant: '',
    tankMix: '',
  });
  const [isFetchingAppWeather, setIsFetchingAppWeather] = useState(false);

  // Global Background Auto-Heal Trigger for Drive photos
  useEffect(() => {
    if (!state.trials || state.trials.length === 0) return;
    const hasBrokenPhotos = state.trials.some(t => {
      const photos = safeJsonParse(t.PhotoURLs, []);
      return Array.isArray(photos) && photos.some(p => isPhotoBroken(p) && !p.deleted);
    });
    if (hasBrokenPhotos && !syncingAllPhotos) {
      console.log('[AutoHeal] Detected broken photo links. Initiating silent background Drive healing...');
      handleSyncAllPhotosFromDrive(true, true).catch(err => console.error('[AutoHeal] Background heal error:', err));
    }
  }, [state.trials]);

  // --- Bulk Edit modal ---
  const [isBulkEditOpen, setIsBulkEditOpen] = useState(false);
  const [bulkEditForm, setBulkEditForm] = useState({ InvestigatorName: '', Location: '', Result: '', Notes: '', Date: '', Dosage: '', Replication: '', TrialDesign: '', MainFactor: '', SubFactor: '' });

  // --- Date range filter ---
  const [filterDateStart, setFilterDateStart] = useState('');
  const [filterDateEnd, setFilterDateEnd] = useState('');
  const [showRepCompareModal, setShowRepCompareModal] = useState(false);

  // --- GPS fetch ---
  const [gpsFetching, setGpsFetching] = useState(false);

  // --- Export menu ---
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef(null);
  const armFileInputRef = useRef(null);

  const handleARMImportClick = () => {
    armFileInputRef.current?.click();
  };

  const handleARMImportChange = useCallback(async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (evt) => {
      const csvText = evt.target?.result;
      if (typeof csvText !== 'string') return;
      try {
        const { importARMCSV } = await import('../services/armExporter.js');
        const importedTrials = importARMCSV(csvText);
        if (importedTrials.length === 0) {
          window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'No trials found in the CSV file or invalid format.', type: 'error' } }));
          return;
        }

        const allTrials = getAppState().trials || state.trials || [];
        const updatedTrials = [...allTrials];
        for (const payload of importedTrials) {
          const catPayload = { ...payload, Category: payload.Category || activeCategory };
          updatedTrials.push(catPayload);
          try {
            await addTrial(catPayload, getAppState);
          } catch (dbErr) {
            console.error('Failed to add trial in DB:', dbErr);
          }
        }
        updateState({ trials: updatedTrials });
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Successfully imported ${importedTrials.length} trials!`, type: 'success' } }));
      } catch (err) {
        console.error(err);
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to import ARM CSV: ' + err.message, type: 'error' } }));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }, [state.trials, activeCategory, updateState, getAppState]);
  // --- Navigation & Highlight handler from Toast / Alerts ---
  useEffect(() => {
    const handleNavigateToTrial = (e) => {
      const targetId = e.detail?.trialId;
      if (!targetId) return;

      // Reset filters to ensure targeted trial card is visible
      setActiveTab('all');
      setViewMode('grid');
      setCollapsedSections({});
      setSearch('');
      setFilterFormulation('');
      setFilterResult('');
      setFilterProject('');

      const foundTrial = findTrialByFocusParam(state.trials, targetId, activeCategory);

      if (foundTrial) {
        setActiveTrial(foundTrial);
        setDetailTab('info');
        updateState({ highlightTrialId: foundTrial.ID || foundTrial.id });
        const fIdx = (state.trials || []).findIndex(t => t.ID === (foundTrial.ID || foundTrial.id));
        if (fIdx >= 36) setDisplayLimit(fIdx + 20);
      } else if (targetId) {
        const cleanFallback = safeDecodeURIComponent(String(targetId)).replace(/[-_]+/g, ' ').trim();
        if (cleanFallback) setSearch(cleanFallback);
      }

      // Retry scrolling to handle async rendering
      let attempts = 0;
      const scrollInterval = setInterval(() => {
        attempts++;
        const targetElementId = foundTrial ? (foundTrial.ID || foundTrial.id) : targetId;
        const el = document.getElementById(`trial-card-${targetElementId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          clearInterval(scrollInterval);
        } else if (attempts >= 8) {
          clearInterval(scrollInterval);
        }
      }, 120);

      setTimeout(() => {
        updateState({ highlightTrialId: null });
      }, 3000);
    };

    window.addEventListener('app:navigate_to_trial', handleNavigateToTrial);
    return () => window.removeEventListener('app:navigate_to_trial', handleNavigateToTrial);
  }, [state.trials, updateState]);

  // --- Route & Location focus handler (e.g. from AI Assistant link clicks) ---
  useEffect(() => {
    let targetId = location.state?.focusTrial;
    if (!targetId) {
      const searchParams = new URLSearchParams(location.search);
      targetId = searchParams.get('focus');
    }
    if (!targetId) {
      const hash = location.hash || window.location.hash || '';
      if (hash.includes('focus=')) {
        targetId = hash.match(/focus=([^&#\s]+)/i)?.[1];
      }
    }
    if (targetId && state.trials?.length) {
      const foundTrial = findTrialByFocusParam(state.trials, targetId, activeCategory);

      if (foundTrial) {
        setActiveTab('all');
        setViewMode('grid');
        setCollapsedSections({});
        setSearch('');
        setFilterFormulation('');
        setFilterResult('');
        setFilterProject('');
        setActiveTrial(foundTrial);
        setDetailTab('info');
        updateState({ highlightTrialId: foundTrial.ID || foundTrial.id });
        const fIdx = (state.trials || []).findIndex(t => t.ID === (foundTrial.ID || foundTrial.id));
        if (fIdx >= 36) setDisplayLimit(fIdx + 20);

        let attempts = 0;
        const scrollInterval = setInterval(() => {
          attempts++;
          const el = document.getElementById(`trial-card-${foundTrial.ID || foundTrial.id}`);
          if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            clearInterval(scrollInterval);
          } else if (attempts >= 12) {
            clearInterval(scrollInterval);
          }
        }, 120);

        setTimeout(() => {
          updateState({ highlightTrialId: null });
        }, 3000);
      } else {
        const cleanFallback = safeDecodeURIComponent(String(targetId)).replace(/[-_]+/g, ' ').trim();
        if (cleanFallback) setSearch(cleanFallback);
      }
    }
  }, [location.search, location.hash, location.state, state.trials, activeCategory, updateState]);

  // --- Formulation Quick-Peek Modal ---
  const [quickPeekForm, setQuickPeekForm] = useState(null);

  const handleQuickPeekFormulation = useCallback((arg1, arg2) => {
    if (!arg1 && !arg2) return;
    const formId = (typeof arg1 === 'object' && arg1 !== null) ? (arg1.ID || arg1.id) : (typeof arg1 === 'string' ? arg1 : null);
    const formName = (typeof arg1 === 'object' && arg1 !== null) ? (arg1.Name || arg1.name) : (typeof arg2 === 'string' ? arg2 : (typeof arg1 === 'string' ? arg1 : null));
    const cleanId = String(formId || '').toLowerCase().trim();
    const cleanName = String(formName || '').toLowerCase().trim();
    const found = (state.formulations || []).find(f => {
      const fId = String(f.ID || '').toLowerCase().trim();
      const fName = String(f.Name || '').toLowerCase().trim();
      const fCode = String(f.Code || '').toLowerCase().trim();
      return (cleanId && (fId === cleanId || fCode === cleanId)) || (cleanName && fName === cleanName);
    });

    if (found) {
      setQuickPeekForm(found);
    } else {
      setQuickPeekForm({
        ID: formId || 'N/A',
        Name: formName || formId || 'Custom Formulation',
        IngredientsJSON: '[]',
        Category: activeCategory
      });
    }
  }, [state.formulations, activeCategory]);

  // Handle incoming request to create a new trial with a formulation pre-selected
  useEffect(() => {
    if (location.state?.newTrialWithFormulation) {
      const data = location.state.newTrialWithFormulation;
      const id = data.id || data.formId;
      const name = data.name || data.formName || data.code;
      const match = formulations.find(f => (id && f.ID === id) || (name && String(f.Name || '').trim().toLowerCase() === name.trim().toLowerCase()));

      if (match && !isFormulationEligibleForTrial(match)) {
        window.dispatchEvent(new CustomEvent('app:toast', { 
          detail: { msg: 'This formulation cannot be linked to a new trial. Please select an approved formulation.', type: 'warning' } 
        }));
        navigate(location.pathname, { replace: true, state: {} });
        return;
      }

      const initial = emptyForm(activeCategory);
      const tConf = getCategoryConfig(activeCategory);
      const targetKey = tConf.targetField || 'WeedSpecies';
      setFormData({
        ...initial,
        FormulationID: match ? match.ID : (id || ''),
        FormulationName: match ? match.Name : (name || ''),
        TrialName: `${match?.Name || name || 'New'} Trial`,
        ...(data.target ? { [targetKey]: data.target, ...(activeCategory === 'herbicide' ? { TargetWeed: data.target } : {}) } : {}),
        ...(data.crop ? { Crop: data.crop } : {}),
        ...(data.dosage ? { Dosage: data.dosage } : {})
      });
      setEditingTrial(null);
      setIsModalOpen(true);
      navigate(location.pathname, { replace: true, state: {} });
    } else if (location.state?.searchFilter) {
      setFilterFormulation(location.state.searchFilter);
      setActiveTab('all');
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [location.state, activeCategory, navigate, location.pathname, formulations]);

  // --- Card 3-dot menus ---
  const [openCardMenu, setOpenCardMenu] = useState(null);

  // --- Photo edit modal ---
  const [photoEditModal, setPhotoEditModal] = useState(null); // { idx, label, date }

  // --- Photo date prompt (shown after crop, before AI analysis) ---
  const [pendingPhotoAnalysis, setPendingPhotoAnalysis] = useState(null); // { dataUrl, date }

  // --- Batch Photo Review Modal (Multi-Pot continuous camera captures) ---
  const [pendingBatchPhotos, setPendingBatchPhotos] = useState(null); // Array of { id, dataUrl, date, targetTrial, tag, potLabel }
  const [retakingBatchIndex, setRetakingBatchIndex] = useState(null); // Index of batch item currently being retaken

  // --- AI single generation ---
  const [aiGenRunning, setAiGenRunning] = useState(false);

  // --- Duplicate modal (formulation picker) ---
  const [duplicateModal, setDuplicateModal] = useState(null); // trial to duplicate
  const [duplicateFormulation, setDuplicateFormulation] = useState('');
  const [duplicateDate, setDuplicateDate] = useState('');
  const [duplicateDosage, setDuplicateDosage] = useState('');

  // --- Quick-photo target (from card Photo button) ---
  const [quickPhotoTrial, setQuickPhotoTrial] = useState(null);

  // --- Camera & Grid ---
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isGridOpen, setIsGridOpen] = useState(false);
  const [gridCoverPct, setGridCoverPct] = useState(0);
  const [cameraMode, setCameraMode] = useState('general');
  const fileInputRef = useRef(null);
  const harvestFileRef = useRef(null);

  // --- Cropper ---
  const [cropperOpen, setCropperOpen] = useState(false);
  const [cropSource, setCropSource] = useState(null);
  const quickActionTrialRef = useRef(null);
  const cropCallbackRef = useRef(null);

  // --- QR Code ---
  const qrCanvasRef = useRef(null);
  const [qrGenerated, setQrGenerated] = useState(false);
  const [qrMode, setQrMode] = useState('offline'); // 'offline' | 'online'

  // --- AI Summary ---
  const [aiSummary, setAiSummary] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [isEditingAiSummary, setIsEditingAiSummary] = useState(false);
  const [editedAiSummary, setEditedAiSummary] = useState('');
  const [syncingPhotos, setSyncingPhotos] = useState(false);
  const [syncingAllPhotos, setSyncingAllPhotos] = useState(false);
  const [syncHealOnly, setSyncHealOnly] = useState(false);
  const [precachingOfflinePhotos, setPrecachingOfflinePhotos] = useState(false);
  const [activePhotoComparisonTrial, setActivePhotoComparisonTrial] = useState(null);

  // --- AI weed cover detection ---
  const [detectingCover, setDetectingCover] = useState(false);
  const [coverDetectResult, setCoverDetectResult] = useState(null);
  const obsPhotoRef = useRef(null);

  // --- Weed ID from photo ---
  const [weedIdLoading, setWeedIdLoading] = useState(false);
  const [weedIdResult, setWeedIdResult] = useState(null);
  const weedIdInputRef = useRef(null);

  // --- Photo Analyzer (bounding box overlay) ---
  const [photoAnalyzerOpen, setPhotoAnalyzerOpen] = useState(false);
  const [photoAnalyzerUrl, setPhotoAnalyzerUrl] = useState(null);
  const [photoAnalyzerResults, setPhotoAnalyzerResults] = useState([]);
  const [photoAnalyzerLoading, setPhotoAnalyzerLoading] = useState(false);

  // --- AI Batch Photo Analysis ---
  const [aiBatchRunning, setAiBatchRunning] = useState(false);
  const [aiBatchProgress, setAiBatchProgress] = useState({ current: 0, total: 0, message: '' });
  const [aiBatchModalOpen, setAiBatchModalOpen] = useState(false);

  // --- Bulk QR Card Print ---
  const [isBulkQrModalOpen, setIsBulkQrModalOpen] = useState(false);

  // Hide mobile BottomNav whenever full-screen modals or detail drawers are open so action/Save buttons are never covered
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const shouldHideNav = Boolean(
      (pendingBatchPhotos && pendingBatchPhotos.length > 0) ||
      pendingPhotoAnalysis ||
      photoEditModal ||
      isBulkEditOpen ||
      duplicateModal ||
      aiBatchModalOpen ||
      isBulkQrModalOpen ||
      isGridOpen ||
      detailTrial
    );
    document.body.classList.toggle('hide-bottom-nav', shouldHideNav);
    return () => {
      document.body.classList.remove('hide-bottom-nav');
    };
  }, [
    pendingBatchPhotos,
    pendingPhotoAnalysis,
    photoEditModal,
    isBulkEditOpen,
    duplicateModal,
    aiBatchModalOpen,
    isBulkQrModalOpen,
    isGridOpen,
    detailTrial
  ]);
  const [qrCardSize, setQrCardSize] = useState(
    state.settings?.cardSize === 'A4' ? 'a4' : state.settings?.cardSize === 'A6' ? 'a6' : 'id-card'
  );
  const [qrPrintOrder, setQrPrintOrder] = useState('column'); // 'column' (By Column / Treatment) | 'row' | 'plot'
  const [qrFields, setQrFields] = useState({
    formulationName: true,
    investigator: true,
    date: true,
    dosage: true,
    targetField: true,
    location: true,
    designDetails: true,
    trialId: true,
    logo: true,
  });
  const bulkQrRef = useRef(null);

  // --- Harvest & Multi-Picking Yield ---
  const [harvestForm, setHarvestForm] = useState({
    pickings: [],
    actualFruitCount: '',
    actualMarketableWeight: '',
    actualUnmarketableWeight: '',
    yieldUnit: 'g/plant',
    plotAreaM2: '',
    harvestDate: '',
    notes: '',
    photos: []
  });
  const [isPickingModalOpen, setIsPickingModalOpen] = useState(false);
  const [editingPickingIdx, setEditingPickingIdx] = useState(null);
  const [pickingForm, setPickingForm] = useState({
    pickingNumber: 1,
    harvestDate: '',
    actualMarketableWeight: '',
    actualUnmarketableWeight: '',
    actualFruitCount: '',
    yieldUnit: 'g/plant',
    plotAreaM2: '',
    moisturePct: '',
    brixScore: '',
    cullReason: '',
    cropStage: '',
    notes: '',
    photos: []
  });
  const [aiHarvestLoading, setAiHarvestLoading] = useState(false);
  const [harvestDictationText, setHarvestDictationText] = useState('');
  const [aiNotesParsing, setAiNotesParsing] = useState(false);
  const [pendingHarvestAiResult, setPendingHarvestAiResult] = useState(null);

  // --- Sprayer Calculator & Standardized Autocomplete ---
  const [isSprayCalcOpen, setIsSprayCalcOpen] = useState(false);
  const [eppoSearchQuery, setEppoSearchQuery] = useState('');
  const [showEppoDropdown, setShowEppoDropdown] = useState(false);

  const renderTargetFieldAutocomplete = (fieldKey, label, ringColor = 'focus:ring-[var(--primary-color)]', eppoType = 'weed') => {
    return (
      <div className="relative">
        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">{label} (EPPO)</label>
        <input 
          type="text" 
          value={formData[fieldKey] || ''} 
          onChange={e => {
            setFormData(prev => ({...prev, [fieldKey]: e.target.value}));
            setEppoSearchQuery(e.target.value);
            setShowEppoDropdown(fieldKey);
          }} 
          onFocus={() => {
            setEppoSearchQuery(formData[fieldKey] || '');
            setShowEppoDropdown(fieldKey);
          }}
          className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${ringColor}`} 
          placeholder={`Search EPPO code or type...`} 
        />
        {showEppoDropdown === fieldKey && (
          <div className="absolute z-10 w-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg max-h-48 overflow-y-auto">
            {EPPO_CODES.filter(item => 
              item.type === eppoType && 
              (item.commonName.toLowerCase().includes(eppoSearchQuery.toLowerCase()) || 
               item.scientificName.toLowerCase().includes(eppoSearchQuery.toLowerCase()) ||
               item.code.toLowerCase().includes(eppoSearchQuery.toLowerCase()))
            ).map(item => (
              <div 
                key={item.code} 
                onClick={() => {
                  setFormData(prev => ({...prev, [fieldKey]: `${item.commonName} (${item.scientificName}) [${item.code}]`}));
                  setShowEppoDropdown(false);
                }}
                className="px-3 py-2 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex justify-between dark:text-slate-300"
              >
                <span className="font-semibold">{item.commonName}</span>
                <span className="text-slate-400 italic text-[10px]">{item.scientificName} ({item.code})</span>
              </div>
            ))}
            <div 
              onClick={() => setShowEppoDropdown(false)}
              className="px-3 py-1.5 text-[10px] text-center text-slate-400 bg-slate-50 dark:bg-slate-800 border-t cursor-pointer"
            >
              Close Options
            </div>
          </div>
        )}
      </div>
    );
  };

  // --- CRASH DRAFT RECOVERY ---
  const [recoveryDraft, setRecoveryDraft] = useState(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('trial_draft_recovery');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.formData) {
          setRecoveryDraft(parsed);
        }
      }
    } catch (e) {
      console.warn('Failed to parse recovery draft:', e);
    }
  }, []);

  // Ensure registered users are loaded into state for clean scientist dropdown options
  useEffect(() => {
    if (state.settings?.firebaseEnabled && (!state.users || state.users.length === 0)) {
      fbGetAllUsers().then(uList => {
        if (Array.isArray(uList) && uList.length > 0) {
          updateState({ users: uList });
        }
      }).catch(err => console.warn('Failed to load registered users for filter:', err));
    }
  }, [state.settings?.firebaseEnabled, state.users, updateState]);

  const handleRestoreRecoveryDraft = () => {
    if (recoveryDraft) {
      setFormData(recoveryDraft.formData);
      setEditingTrial(recoveryDraft.editingTrial);
      setIsModalOpen(true);
      localStorage.removeItem('trial_draft_recovery');
      setRecoveryDraft(null);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Draft restored successfully!', type: 'success' } }));
    }
  };

  const handleDismissRecoveryDraft = () => {
    localStorage.removeItem('trial_draft_recovery');
    setRecoveryDraft(null);
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Recovered draft discarded', type: 'info' } }));
  };

  useEffect(() => {
    if (isModalOpen && formData) {
      window.currentTrialDraft = {
        formData,
        editingTrial,
        activeCategory,
        timestamp: Date.now()
      };
    } else {
      window.currentTrialDraft = null;
    }
    return () => {
      window.currentTrialDraft = null;
    };
  }, [isModalOpen, formData, editingTrial, activeCategory]);

  // ── ROUTING EFFECT ─────────────────────────────────────────────────
  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const formFilter = searchParams.get('formulation');
    if (formFilter) {
      setFilterFormulation(formFilter);
    }

    const addNew = searchParams.get('addNew');
    const pId = searchParams.get('projectId');
    const bId = searchParams.get('blockId');
    if (addNew === 'true') {
      navigate('/trials', { replace: true });
      const initialForm = emptyForm(activeCategory);
      initialForm.ProjectID = pId || '';
      initialForm.BlockID = bId || '';
      if (pId) {
        const proj = (state.projects || []).find(p => String(p.ID) === String(pId));
        if (proj) {
          initialForm.InvestigatorName = proj.Investigator || '';
          initialForm.Location = proj.Location || '';
          initialForm.Lat = proj.Lat || '';
          initialForm.Lon = proj.Lon || '';
          initialForm.Dosage = proj.Dosage || '';
        }
      }
      if (bId) {
        const block = (state.blocks || []).find(b => String(b.ID) === String(bId));
        if (block) {
          initialForm.Replication = block.ReplicationNum || '';
        }
      }
      setFormData(initialForm);
      setEditingTrial(null);
      setIsModalOpen(true);
    }
  }, [location.search, state.trials, state.projects, state.blocks, activeCategory, navigate]);

  // Keep activeTrial in sync with the global state (e.g. after sync updates)
  useEffect(() => {
    if (activeTrial) {
      const latestTrial = state.trials?.find(t => String(t.ID || t.id || '') === String(activeTrial.ID || activeTrial.id || ''));
      if (latestTrial && JSON.stringify(latestTrial) !== JSON.stringify(activeTrial)) {
        setActiveTrial(latestTrial);
      }
    }
  }, [state.trials, activeTrial]);

  // Sync local selectedForBulk to global selectedTrials - with category filtering
  useEffect(() => {
    const matched = (state.trials || []).filter(t => 
      selectedForBulk.has(t.ID) && ((t.Category || 'herbicide') === activeCategory)
    );
    updateState({ selectedTrials: matched });
  }, [selectedForBulk, state.trials, updateState, activeCategory]);



  const filteredTrials = useTrialsFilter(trials, {
    activeTab,
    deferredSearch,
    filterFormulation,
    filterResult,
    filterProject,
    filterDateStart,
    filterDateEnd,
    sortBy,
    user,
    filterOwner,
    registeredUsers: state.users || [],
    activeCategory,
    performanceFilter
  });

  const [displayLimit, setDisplayLimit] = useState(36);

  useEffect(() => {
    setDisplayLimit(36);
  }, [activeTab, deferredSearch, filterFormulation, filterResult, filterProject, filterDateStart, filterDateEnd, sortBy, filterOwner, activeCategory, performanceFilter]);

  const visibleGridTrials = useMemo(() => {
    return filteredTrials.slice(0, displayLimit);
  }, [filteredTrials, displayLimit]);

  const gridSentinelRef = useRef(null);

  useEffect(() => {
    if (filteredTrials.length <= displayLimit) return;
    const el = gridSentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        setDisplayLimit(prev => prev + 36);
      }
    }, { rootMargin: '400px' });
    obs.observe(el);
    return () => obs.disconnect();
  }, [filteredTrials.length, displayLimit]);

  const groupedTimelineTrials = useMemo(() => {
    if (activeTab === 'rcbd') return [];

    // When actively searching, group all matching trials under a prominent Search Results section
    // sorted by relevance score, so the user doesn't have to scroll past scattered date accordions!
    if (deferredSearch && deferredSearch.trim().length > 0) {
      if (filteredTrials.length === 0) return [];
      return [{
        key: `Search Results for "${deferredSearch.trim()}" (${filteredTrials.length} ${filteredTrials.length === 1 ? 'match' : 'matches'})`,
        isSearchGroup: true,
        trials: filteredTrials
      }];
    }

    // When sorting by Longest Control Days / Duration, group by Duration Tiers
    if (sortBy === 'control-days') {
      const isNutrition = activeCategory === 'nutrition' || activeCategory === 'biostimulant';
      const isFungicide = activeCategory === 'fungicide';
      const isPesticide = activeCategory === 'pesticide';
      const suffix = isNutrition ? 'Days Monitored' : isFungicide ? 'Days Protection' : isPesticide ? 'Days Suppression' : 'Days Control';
      const tiers = [
        { key: `🏆 30+ ${suffix}`, min: 30, max: Infinity, trials: [] },
        { key: `⭐ 20–29 ${suffix}`, min: 20, max: 29.99, trials: [] },
        { key: `🌿 10–19 ${suffix}`, min: 10, max: 19.99, trials: [] },
        { key: `🌱 1–9 ${suffix}`, min: 1, max: 9.99, trials: [] },
        { key: `⚠️ 0 ${suffix} / Low`, min: -Infinity, max: 0.99, trials: [] }
      ];
      filteredTrials.forEach(t => {
        let days = 0;
        if (isNutrition) {
          days = t.FinalControlDuration ? (parseInt(t.FinalControlDuration, 10) || 0) : (t.Date ? Math.max(0, Math.round((new Date() - new Date(t.Date)) / 86400000)) : 0);
        } else {
          days = calculateEffectiveControlDays(t) || (parseInt(t.FinalControlDuration, 10) || 0);
        }
        const tier = tiers.find(tr => days >= tr.min && days <= tr.max) || tiers[tiers.length - 1];
        tier.trials.push(t);
      });
      return tiers.filter(tr => tr.trials.length > 0);
    }

    // When sorting by Primary Metric / Kill Rate, group by Efficacy Rating Tiers
    if (sortBy === 'kill-rate') {
      const isNutrition = activeCategory === 'nutrition' || activeCategory === 'biostimulant';
      const tiers = isNutrition ? [
        { key: '🏆 Exceptional Vigor & Yield (≥ 20%)', min: 20, max: Infinity, trials: [] },
        { key: '⭐ Strong Growth Boost (10% – 19%)', min: 10, max: 19.99, trials: [] },
        { key: '🌿 Moderate Vigor (5% – 9%)', min: 5, max: 9.99, trials: [] },
        { key: '⚠️ Low Vigor (< 5%)', min: -Infinity, max: 4.99, trials: [] }
      ] : activeCategory === 'fungicide' ? [
        { key: '🏆 High Disease Control (≥ 85%)', min: 85, max: Infinity, trials: [] },
        { key: '⭐ Good Disease Control (70% – 84%)', min: 70, max: 84.99, trials: [] },
        { key: '🌿 Moderate Control (50% – 69%)', min: 50, max: 69.99, trials: [] },
        { key: '⚠️ Low Disease Control (< 50%)', min: -Infinity, max: 49.99, trials: [] }
      ] : activeCategory === 'pesticide' ? [
        { key: '🏆 High Pest Mortality (≥ 85%)', min: 85, max: Infinity, trials: [] },
        { key: '⭐ Good Knockdown (70% – 84%)', min: 70, max: 84.99, trials: [] },
        { key: '🌿 Moderate Suppression (50% – 69%)', min: 50, max: 69.99, trials: [] },
        { key: '⚠️ Low Mortality (< 50%)', min: -Infinity, max: 49.99, trials: [] }
      ] : [
        { key: '🏆 Excellent Kill Rate (≥ 70%)', min: 70, max: Infinity, trials: [] },
        { key: '⭐ Good Kill Rate (55% – 69%)', min: 55, max: 69.99, trials: [] },
        { key: '🌿 Fair Kill Rate (40% – 54%)', min: 40, max: 54.99, trials: [] },
        { key: '⚠️ Low Kill Rate (< 40%)', min: -Infinity, max: 39.99, trials: [] }
      ];
      filteredTrials.forEach(t => {
        const eff = getTrialCalculatedEfficacy(t, activeCategory) ?? 0;
        const tier = tiers.find(tr => eff >= tr.min && eff <= tr.max) || tiers[tiers.length - 1];
        tier.trials.push(t);
      });
      return tiers.filter(tr => tr.trials.length > 0);
    }

    // When sorting by Best, group by Overall Performance Tiers
    if (sortBy === 'best') {
      const isNutrition = activeCategory === 'nutrition' || activeCategory === 'biostimulant';
      const tiers = [
        { key: isNutrition ? '🏆 Top Tier: Peak Vigor & Extended Monitoring' : activeCategory === 'fungicide' ? '🏆 Top Tier: High Control & Extended Protection' : activeCategory === 'pesticide' ? '🏆 Top Tier: Rapid Knockdown & Sustained Suppression' : '🏆 Top Tier: High Kill & Extended Control', minScore: 65, trials: [] },
        { key: '⭐ Strong Performance', minScore: 45, trials: [] },
        { key: '🌿 Moderate Performance', minScore: 25, trials: [] },
        { key: isNutrition ? '⚠️ Developing / Low Vigor' : '⚠️ Developing / Low Control', minScore: -Infinity, trials: [] }
      ];
      filteredTrials.forEach(t => {
        const eff = getTrialCalculatedEfficacy(t, activeCategory) ?? 0;
        let days = 0;
        if (isNutrition) {
          days = t.FinalControlDuration ? (parseInt(t.FinalControlDuration, 10) || 0) : (t.Date ? Math.max(0, Math.round((new Date() - new Date(t.Date)) / 86400000)) : 0);
        } else {
          days = calculateEffectiveControlDays(t) || (parseInt(t.FinalControlDuration, 10) || 0);
        }
        const score = eff * 0.5 + Math.min(100, (days / 30) * 100) * 0.5;
        const tier = tiers.find(tr => score >= tr.minScore) || tiers[tiers.length - 1];
        tier.trials.push(t);
      });
      return tiers.filter(tr => tr.trials.length > 0);
    }
    
    const getTrialDateGroupKey = (trialDateStr) => {
      if (!trialDateStr) return 'No Date Set';
      const d = parseCustomDate(trialDateStr);
      if (!d || isNaN(d.getTime())) return 'No Date Set';
      
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);
      
      const trialDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      
      if (trialDate.getTime() === today.getTime()) {
        return 'Today';
      } else if (trialDate.getTime() === yesterday.getTime()) {
        return 'Yesterday';
      } else {
        return trialDate.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' });
      }
    };

    const grouped = [];
    const groupMap = {};

    filteredTrials.forEach(t => {
      const key = getTrialDateGroupKey(t.Date);
      if (!groupMap[key]) {
        const groupObj = { key, trials: [] };
        groupMap[key] = groupObj;
        grouped.push(groupObj);
      }
      groupMap[key].trials.push(t);
    });

    return grouped;
  }, [filteredTrials, activeTab, sortBy, activeCategory, deferredSearch]);

  const isProjectDesignMatch = useCallback((designStr, nameStr, tabKey) => {
    if (!tabKey || tabKey === 'all') return true;
    const d = String(designStr || '').toLowerCase();
    const n = String(nameStr || '').toLowerCase();
    if (tabKey === 'pot') {
      return d.includes('pot') || n.includes('pot');
    }
    if (tabKey === 'rcbd') {
      return (d === 'rcbd' || d.includes('randomized complete block') || d.includes('block')) && !d.includes('pot') && !n.includes('pot');
    }
    if (tabKey === 'crd') {
      return (d === 'crd' || d.includes('completely randomized')) && !d.includes('pot') && !n.includes('pot');
    }
    if (tabKey === 'split') {
      return d.includes('split');
    }
    if (tabKey === 'other') {
      return !d.includes('pot') && !n.includes('pot') && d !== 'rcbd' && d !== 'crd' && !d.includes('split');
    }
    return true;
  }, []);

  const projectDesignCounts = useMemo(() => {
    let pot = 0;
    let rcbd = 0;
    let crd = 0;
    let split = 0;
    let other = 0;
    let total = 0;

    Object.values(projectMap).forEach(proj => {
      const hasPlots = filteredTrials.some(t => String(t.ProjectID) === String(proj.ID));
      if (!hasPlots) return;

      if (projectSearchQuery) {
        const q = projectSearchQuery.toLowerCase();
        const nameMatch = (proj.Name || '').toLowerCase().includes(q);
        const invMatch = (proj.Investigator || '').toLowerCase().includes(q);
        const locMatch = (proj.Location || '').toLowerCase().includes(q);
        if (!nameMatch && !invMatch && !locMatch) return;
      }
      if (projectDesignFilter && proj.Design !== projectDesignFilter) return;
      if (projectInvestigatorFilter && proj.Investigator !== projectInvestigatorFilter) return;

      total++;
      const d = String(proj.Design || '').toLowerCase();
      const n = String(proj.Name || '').toLowerCase();
      if (d.includes('pot') || n.includes('pot')) pot++;
      else if (d === 'rcbd' || d.includes('randomized complete block') || d.includes('block')) rcbd++;
      else if (d === 'crd' || d.includes('completely randomized')) crd++;
      else if (d.includes('split')) split++;
      else other++;
    });

    return { total, pot, rcbd, crd, split, other };
  }, [projectMap, filteredTrials, projectSearchQuery, projectDesignFilter, projectInvestigatorFilter]);

  const groupedRcbdTrials = useMemo(() => {
    if (activeTab !== 'rcbd') return { groups: {}, orphaned: [] };
    const groups = {};
    const orphaned = [];
    filteredTrials.forEach(t => {
      const pid = t.ProjectID;
      if (pid && projectMap[pid]) {
        const proj = projectMap[pid];
        
        // Apply Project Search Query
        if (projectSearchQuery) {
          const q = projectSearchQuery.toLowerCase();
          const nameMatch = (proj.Name || '').toLowerCase().includes(q);
          const invMatch = (proj.Investigator || '').toLowerCase().includes(q);
          const locMatch = (proj.Location || '').toLowerCase().includes(q);
          if (!nameMatch && !invMatch && !locMatch) return;
        }

        // Apply Project Design Filter
        if (projectDesignFilter && proj.Design !== projectDesignFilter) return;

        // Apply Project Investigator Filter
        if (projectInvestigatorFilter && proj.Investigator !== projectInvestigatorFilter) return;

        // Apply Project Design Tab
        if (projectDesignTab && projectDesignTab !== 'all') {
          if (!isProjectDesignMatch(proj.Design, proj.Name, projectDesignTab)) return;
        }

        if (!groups[pid]) groups[pid] = [];
        groups[pid].push(t);
      } else {
        if (!projectSearchQuery && !projectDesignFilter && !projectInvestigatorFilter && (projectDesignTab === 'all' || !projectDesignTab)) {
          orphaned.push(t);
        }
      }
    });
    return { groups, orphaned };
  }, [filteredTrials, activeTab, projectMap, projectSearchQuery, projectDesignFilter, projectInvestigatorFilter, projectDesignTab, isProjectDesignMatch]);

  const matchedProjectIds = useMemo(() => {
    return Object.keys(groupedRcbdTrials.groups);
  }, [groupedRcbdTrials.groups]);

  const toggleSection = useCallback((sectionId) => {
    setCollapsedSections(prev => {
      const isCurrentlyCollapsed = !!prev[sectionId];
      if (isCurrentlyCollapsed && accordionSoloMode) {
        // Expand this section and collapse all others
        const next = {};
        Object.keys(groupedRcbdTrials.groups || {}).forEach(id => {
          if (id !== sectionId) next[id] = true;
        });
        if (groupedRcbdTrials.orphaned?.length > 0 && sectionId !== 'orphaned-rcbd') {
          next['orphaned-rcbd'] = true;
        }
        return next;
      }
      return {
        ...prev,
        [sectionId]: !prev[sectionId]
      };
    });
  }, [accordionSoloMode, groupedRcbdTrials]);

  // Keep focusedProjectId in sync with matched projects
  useEffect(() => {
    if (matchedProjectIds.length > 0) {
      if (!focusedProjectId || !matchedProjectIds.includes(focusedProjectId)) {
        setFocusedProjectId(matchedProjectIds[0]);
      }
    } else {
      setFocusedProjectId(null);
    }
  }, [matchedProjectIds, focusedProjectId]);

  const currentFocusedIndex = matchedProjectIds.indexOf(focusedProjectId);
  const handlePrevProject = useCallback(() => {
    if (currentFocusedIndex > 0) {
      setFocusedProjectId(matchedProjectIds[currentFocusedIndex - 1]);
    }
  }, [currentFocusedIndex, matchedProjectIds]);

  const handleNextProject = useCallback(() => {
    if (currentFocusedIndex < matchedProjectIds.length - 1) {
      setFocusedProjectId(matchedProjectIds[currentFocusedIndex + 1]);
    }
  }, [currentFocusedIndex, matchedProjectIds]);

  // Global Keyboard shortcuts for Focus Mode ([ and ] or Arrow keys to change project)
  useEffect(() => {
    if (activeTab !== 'rcbd' || projectDisplayMode !== 'focus') return;
    const handleKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
      if (e.key === '[' || (e.altKey && e.key === 'ArrowLeft')) {
        e.preventDefault();
        handlePrevProject();
      } else if (e.key === ']' || (e.altKey && e.key === 'ArrowRight')) {
        e.preventDefault();
        handleNextProject();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, projectDisplayMode, handlePrevProject, handleNextProject]);

  const handleSaveInlineObservation = useCallback(async (trial, numValue, fieldKey) => {
    const trialCat = trial.Category || activeCategory || 'herbicide';
    const efficacyData = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []), trialCat, true);
    const today = new Date().toISOString().split('T')[0];
    const autoDaa = trial.Date ? calculateDAA(today, trial.Date) : 0;

    let obs = efficacyData.find(o => o.date === today || Number(o.daa) === Number(autoDaa));
    if (obs) {
      obs[fieldKey] = numValue;
      if (trialCat === 'herbicide' && fieldKey === 'weedCover') {
        obs.weedCover = numValue;
        if (!obs.weedDetails || obs.weedDetails.length === 0) {
          obs.weedDetails = [{ species: 'Total', cover: numValue, status: '', notes: 'Quick inline entry' }];
        } else {
          obs.weedDetails = obs.weedDetails.map(w => ({ ...w, cover: numValue }));
        }
      }
    } else {
      obs = {
        daa: Number(autoDaa),
        date: today,
        treatment: trial.FormulationName || 'Treated',
        plot: trial.PlotNumber || '1',
        rep: trial.Replication || 1,
        [fieldKey]: numValue,
        notes: 'Logged via Rapid Entry Table',
        ...(trialCat === 'herbicide' ? {
          weedCover: numValue,
          weedDetails: [{ species: 'Total', cover: numValue, status: '', notes: 'Quick inline entry' }]
        } : {})
      };
      efficacyData.push(obs);
    }
    efficacyData.sort((a, b) => a.daa - b.daa);

    const newResult = calculateResultRating(efficacyData, trial.IsControl === true || trial.IsControl === 'true', trialCat, trial);
    const updated = {
      ...trial,
      EfficacyDataJSON: JSON.stringify(efficacyData),
      Result: newResult
    };

    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    if (activeTrial?.ID === updated.ID) setActiveTrial(updated);

    try {
      await updateTrial({
        ID: updated.ID,
        EfficacyDataJSON: updated.EfficacyDataJSON,
        Result: updated.Result
      }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: { msg: `✓ Saved ${numValue} for ${trial.PlotNumber || trial.Plot || 'plot'}`, type: 'success' }
      }));
    } catch (err) {
      console.error('Failed to save inline observation:', err);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to save: ' + err.message, type: 'error' } }));
    }
  }, [activeCategory, activeTrial, state.trials, updateState, getAppState]);

  const handleSaveBatchObservation = useCallback(async ({ date, daa, batchDaa, generalNotes, bbchStage, plotEntries, primaryField, mode, project: modalProject, trialsList: modalTrialsList }) => {
    const resolvedDaa = Number(daa ?? batchDaa ?? 0);
    const allTrials = getAppState().trials || state.trials || [];
    const updatedList = [];
    const patchPromises = [];

    Object.entries(plotEntries || {}).forEach(([trialId, entry]) => {
      const trial = allTrials.find(t => String(t.ID) === String(trialId));
      if (!trial) return;

      const hasPlantHeight = entry.plantHeight !== '' && entry.plantHeight != null && !isNaN(parseFloat(entry.plantHeight));
      const hasValue = entry.metricValue !== '' && entry.metricValue != null && !isNaN(parseFloat(entry.metricValue));
      const hasFlowerCount = entry.flowerCount !== '' && entry.flowerCount != null && !isNaN(parseFloat(entry.flowerCount));
      const hasFlowerWeight = entry.flowerWeight !== '' && entry.flowerWeight != null && !isNaN(parseFloat(entry.flowerWeight));
      const hasFruitCount = entry.fruitCount !== '' && entry.fruitCount != null && !isNaN(parseFloat(entry.fruitCount));
      const hasFruitWeight = entry.fruitWeight !== '' && entry.fruitWeight != null && !isNaN(parseFloat(entry.fruitWeight));
      const hasAnyYield = hasFlowerCount || hasFlowerWeight || hasFruitCount || hasFruitWeight;
      const hasRating = !!entry.rating;
      const hasNotes = !!(entry.notes && entry.notes.trim());
      const isCtrl = trial.IsControl === true || trial.IsControl === 'true';
      // Skip untouched controls where only default 'Control' rating is set with no height/metric/yield/notes
      if (!hasPlantHeight && !hasValue && !hasAnyYield && !hasNotes && (!hasRating || (isCtrl && entry.rating === 'Control' && trial.Result === 'Control'))) return;

      const trialCat = trial.Category || activeCategory || 'herbicide';
      const existingEff = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []), trialCat, true);

      const efficacyData = (hasPlantHeight || hasValue || hasAnyYield || hasNotes || bbchStage)
        ? mergePlotObservationForDate({
            trial,
            efficacyData: existingEff,
            date,
            daa: resolvedDaa,
            heightVal: hasPlantHeight ? parseFloat(entry.plantHeight) : null,
            numVal: hasValue ? parseFloat(entry.metricValue) : null,
            flowerCount: hasFlowerCount ? parseFloat(entry.flowerCount) : null,
            flowerWeight: hasFlowerWeight ? parseFloat(entry.flowerWeight) : null,
            fruitCount: hasFruitCount ? parseFloat(entry.fruitCount) : null,
            fruitWeight: hasFruitWeight ? parseFloat(entry.fruitWeight) : null,
            rating: entry.rating || '',
            entryNotes: entry.notes || '',
            generalNotes: generalNotes || '',
            bbchStage: bbchStage || '',
            primaryField,
            trialCat,
          })
        : existingEff;

      const calculatedRating = calculateResultRating(efficacyData, isCtrl, trialCat, trial);
      const finalRating = entry.rating || calculatedRating;

      const updatedTrial = {
        ...trial,
        Category: trialCat,
        EfficacyDataJSON: JSON.stringify(efficacyData),
        Result: finalRating,
        isManualRating: !!entry.rating,
        UpdatedAt: new Date().toISOString(),
      };

      updatedList.push(updatedTrial);
      patchPromises.push(updateTrial({
        ID: updatedTrial.ID,
        Category: trialCat,
        EfficacyDataJSON: updatedTrial.EfficacyDataJSON,
        Result: updatedTrial.Result,
        isManualRating: updatedTrial.isManualRating,
        UpdatedAt: updatedTrial.UpdatedAt,
      }, getAppState));
    });

    if (updatedList.length === 0) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'No observation data entered to save.', type: 'info' } }));
      return;
    }

    const updatedTrialMap = new Map(updatedList.map(t => [t.ID, t]));
    const nextTrials = allTrials.map(t => updatedTrialMap.get(t.ID) || t);
    updateState({ trials: nextTrials });

    // Also persist structured date-keyed batch document to Firebase `massObservations` collection
    const targetProj = modalProject || batchObsModalProject?.project || batchObsModalProject;
    const massObsDoc = buildMassObservationPayload({
      project: targetProj,
      trialsList: modalTrialsList || updatedList,
      date,
      daa: resolvedDaa,
      generalNotes,
      bbchStage,
      plotEntries,
      primaryField,
      mode,
      activeCategory,
    });

    await Promise.all([
      ...patchPromises,
      saveMassObservationBatch(massObsDoc, getAppState),
    ]);

    window.dispatchEvent(new CustomEvent('app:toast', {
      detail: { msg: `✓ Saved batch observations for ${date} across ${updatedList.length} plot(s)!`, type: 'success' }
    }));
  }, [activeCategory, state.trials, updateState, getAppState, batchObsModalProject]);

  const handleSaveDataHealthCorrection = useCallback(async ({
    trialId,
    date,
    metricKey,
    newValue,
    action,
    auditReason,
    author
  }) => {
    try {
      const allTrials = getAppState().trials || state.trials || [];
      const { updatedTrial, updatedTrialsList } = applyDataCorrection({
        projectTrials: allTrials,
        trialId,
        date,
        metricKey,
        newValue,
        action,
        auditReason,
        author: author || user?.displayName || user?.email || 'Agronomist'
      });

      updateState({ trials: updatedTrialsList });

      await updateTrial({
        ID: updatedTrial.ID,
        EfficacyDataJSON: updatedTrial.EfficacyDataJSON,
        UpdatedAt: updatedTrial.UpdatedAt
      }, getAppState);

      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: { msg: `✓ Data correction saved for Plot ${updatedTrial.PlotNumber || updatedTrial.Plot || trialId}!`, type: 'success' }
      }));
    } catch (err) {
      console.error('Failed to save data health correction:', err);
      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: { msg: `Failed to save correction: ${err.message}`, type: 'error' }
      }));
      throw err;
    }
  }, [getAppState, state.trials, updateState, user]);

  const handleSaveBatchApplication = useCallback(async (applicationData, targetTrialIds) => {
    if (!targetTrialIds || targetTrialIds.length === 0) return;
    const allTrials = getAppState?.()?.trials || state.trials || [];
    const patchPromises = [];
    const updatedList = [];

    const nowIso = new Date().toISOString();

    for (const id of targetTrialIds) {
      const trial = allTrials.find(t => t.ID === id);
      if (!trial) continue;

      const newApp = {
        id: `app_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        date: applicationData.date || new Date().toISOString().slice(0, 10),
        time: applicationData.time || '',
        applicationType: applicationData.applicationType || 'Fertilizer',
        productName: applicationData.productName || '',
        activeIngredient: applicationData.activeIngredient || '',
        dosage: applicationData.dosage || '',
        dosageUnit: applicationData.dosageUnit || 'kg/ha',
        method: applicationData.method || 'Soil Application',
        cropStage: applicationData.cropStage || '',
        purpose: applicationData.purpose || '',
        operator: applicationData.operator || '',
        weather: applicationData.weather || '',
        notes: applicationData.notes || '',
        createdAt: nowIso
      };

      const existingApps = Array.isArray(trial.Applications) ? trial.Applications : [];
      const updatedTrial = {
        ...trial,
        Applications: [...existingApps, newApp],
        UpdatedAt: nowIso
      };

      updatedList.push(updatedTrial);
      patchPromises.push(updateTrial({
        ID: updatedTrial.ID,
        Applications: updatedTrial.Applications,
        UpdatedAt: updatedTrial.UpdatedAt
      }, getAppState).catch(err => {
        console.warn('Failed to persist batch application for trial', trial.ID, err);
      }));
    }

    if (updatedList.length === 0) return;

    const updatedTrialMap = new Map(updatedList.map(t => [t.ID, t]));
    const nextTrials = allTrials.map(t => updatedTrialMap.get(t.ID) || t);
    updateState({ trials: nextTrials });

    await Promise.all(patchPromises);
    window.dispatchEvent(new CustomEvent('app:toast', {
      detail: { msg: `✓ Recorded application across ${updatedList.length} trial(s)!`, type: 'success' }
    }));
  }, [state.trials, updateState, getAppState]);

  const projectFilterOptions = useMemo(() => {
    const designs = new Set();
    const investigators = new Set();
    Object.values(projectMap).forEach(proj => {
      if (proj.Design) designs.add(proj.Design);
      if (proj.Investigator) investigators.add(proj.Investigator);
    });
    return {
      designs: Array.from(designs).sort(),
      investigators: Array.from(investigators).sort()
    };
  }, [projectMap]);

  // ── CRUD ───────────────────────────────────────────────────────────
  const handleOpenModal = useCallback((trial = null, isDuplicate = false) => {
    setEditingTrial(isDuplicate ? null : trial);
    if (trial) {
      setFormData({
        Category: trial.Category || activeCategory,
        ProjectID: trial.ProjectID || '', BlockID: trial.BlockID || '',
        FormulationName: isDuplicate ? `${trial.FormulationName} (Copy)` : (trial.FormulationName || ''),
        InvestigatorName: trial.InvestigatorName || '',
        Date: isDuplicate ? toDatetimeLocal(new Date()) : (trial.Date ? toDatetimeLocal(trial.Date) : ''),
        Location: trial.Location || '', Dosage: trial.Dosage || '',
        Lat: trial.Lat || '', Lon: trial.Lon || '',
        WeedSpecies: trial.WeedSpecies || '',
        DiseaseTarget: trial.DiseaseTarget || '',
        PestTarget: trial.PestTarget || '',
        CropTarget: trial.CropTarget || '',
        Target: trial.Target || trial.DiseaseTarget || trial.PestTarget || trial.WeedSpecies || '',
        Result: trial.Result || '',
        Notes: trial.Notes || '', Conclusion: trial.Conclusion || '',
        IsControl: trial.IsControl === true || trial.IsControl === 'true',
        IsStandardCheck: trial.IsStandardCheck === true || trial.IsStandardCheck === 'true',
        IsCompleted: isDuplicate ? false : (trial.IsCompleted === true || trial.IsCompleted === 'true'),
        ControlFinalized: isDuplicate ? false : (trial.ControlFinalized === true || trial.ControlFinalized === 'true'),
        FinalizationDate: isDuplicate ? '' : (trial.FinalizationDate ? toDatetimeLocal(trial.FinalizationDate) : ''),
        FinalControlDuration: isDuplicate ? '' : (trial.FinalControlDuration || ''),
        Temperature: trial.Temperature || '', Humidity: trial.Humidity || '',
        Windspeed: trial.Windspeed || '', Rain: trial.Rain || '',
        Replication: trial.Replication || '', PlotNumber: trial.PlotNumber || '',
        BBCHCode: trial.BBCHCode || '', GPSLatitude: trial.GPSLatitude || '', GPSLongitude: trial.GPSLongitude || '',
        SoilPH: trial.SoilPH || '', SoilClay: trial.SoilClay || '',
        SoilSand: trial.SoilSand || '', SoilOC: trial.SoilOC || '',
        SoilTexture: trial.SoilTexture || '',
        YieldValue: trial.YieldValue || '', YieldUnit: trial.YieldUnit || 't/ha',
        YieldNotes: trial.YieldNotes || '', GrainMoisture: trial.GrainMoisture || '',
        ThousandGrainWeight: trial.ThousandGrainWeight || '', HarvestDAA: trial.HarvestDAA || '',
        ApplicationTiming: trial.ApplicationTiming || '',
        WeedGrowthStage: trial.WeedGrowthStage || '',
        TrialDesign: (() => {
          const td = trial.TrialDesign;
          if (!td) return trial.ProjectID ? 'RCBD' : 'Standard';
          if (td === 'PotTrial' && !trial.ProjectID && !trial.PotLabel && !trial.PotRow && !trial.PotCol && (!trial.SiteType || /open field|fallow|non-crop/i.test(trial.SiteType))) return 'Standard';
          if (td === 'RCBD' && !trial.ProjectID && !trial.BlockID && !trial.PlotNumber && !trial.Replication) return 'Standard';
          return td;
        })(),
        MainFactor: trial.MainFactor || '',
        SubFactor: trial.SubFactor || '',
        SubBlockID: trial.SubBlockID || '',
        PotRow: trial.PotRow || '',
        PotCol: trial.PotCol || '',
        PotLabel: trial.PotLabel || '',
        Crop: trial.Crop || '',
        Variety: trial.Variety || '',
        PreviousCrop: trial.PreviousCrop || '',
        IrrigationMethod: trial.IrrigationMethod || '',
        PlantPopulation: trial.PlantPopulation || '',
        SiteType: trial.SiteType || '',
      });
    } else {
      setFormData({ ...emptyForm(activeCategory), Category: activeCategory, InvestigatorName: state.auth?.user?.Name || state.auth?.user?.Username || '' });
    }
    setIsModalOpen(true);
  }, [activeCategory, state.auth?.user?.Name, state.auth?.user?.Username]);

  const fetchGpsWeather = useCallback(async () => {
    if (!navigator.geolocation) return;
    setGpsFetching(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude: lat, longitude: lon, accuracy } = pos.coords;
        setFormData(prev => ({ 
          ...prev, 
          Lat: lat.toFixed(8), 
          Lon: lon.toFixed(8), 
          Location: prev.Location || `${lat.toFixed(6)}, ${lon.toFixed(6)}` 
        }));
        try {
          const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation&wind_speed_unit=kmh`);
          const d = await r.json();
          const c = d.current;
          
          // Fetch soil data
          const soil = await fetchSoilData(lat, lon);
          
          setFormData(prev => {
            const updated = {
              ...prev,
              Lat: lat.toFixed(8),
              Lon: lon.toFixed(8),
              Location: prev.Location || `${lat.toFixed(6)}, ${lon.toFixed(6)}`
            };
            if (c) {
              updated.Temperature = c.temperature_2m ?? prev.Temperature;
              updated.Humidity = c.relative_humidity_2m ?? prev.Humidity;
              updated.Windspeed = c.wind_speed_10m ?? prev.Windspeed;
              updated.Rain = c.precipitation ?? prev.Rain;
            }
            if (soil) {
              if (soil.soilPH != null && soil.soilPH !== '') updated.SoilPH = soil.soilPH;
              if (soil.soilClay != null && soil.soilClay !== '') updated.SoilClay = soil.soilClay;
              if (soil.soilSand != null && soil.soilSand !== '') updated.SoilSand = soil.soilSand;
              if (soil.soilOC != null && soil.soilOC !== '') updated.SoilOC = soil.soilOC;
              if (soil.soilTexture != null && soil.soilTexture !== '') updated.SoilTexture = soil.soilTexture;
            }
            return updated;
          });
          
          window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `GPS & microclimate synced! (Accuracy: ±${accuracy.toFixed(1)}m)`, type: 'success' } }));
        } catch (error) { 
          console.error("Weather/soil sync error:", error);
          window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Location synced (±${accuracy.toFixed(1)}m), weather/soil fetch failed`, type: 'info' } })); 
        }
        setGpsFetching(false);
      }, 
      (err) => { 
        setGpsFetching(false); 
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `GPS Error: ${err.message}. Try moving to an open area.`, type: 'error' } })); 
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0
      }
    );
  }, []);

  const handleMoveToProject = async (trial) => {
    if (isViewer) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot move trials.', type: 'error' } }));
      return;
    }
    if (!isOwnData(trial)) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'This trial belongs to another scientist and cannot be modified.', type: 'error' } }));
      return;
    }
    const projectList = projects.map((p, i) => `${i + 1}. ${p.Name}`).join('\n');
    const choice = window.prompt(`Move trial to project:\n\n${projectList}\n\nEnter number:`);
    if (!choice) return;
    const idx = parseInt(choice) - 1;
    if (idx < 0 || idx >= projects.length) return;
    const updated = { ...trial, ProjectID: projects[idx].ID };
    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    try {
      await updateTrial({ ID: updated.ID, ProjectID: updated.ProjectID }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Moved to "${projects[idx].Name}"`, type: 'success' } }));
    } catch (e) {
      console.error('[Trials] Failed to move trial:', e);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to update project association.', type: 'error' } }));
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isViewer) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot save or edit trials.', type: 'error' } }));
      return;
    }
    const isEdit = !!editingTrial;
    if (isEdit && !isOwnData(editingTrial)) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'This trial belongs to another scientist and cannot be modified.', type: 'error' } }));
      return;
    }
    const trimmedFormName = (formData.FormulationName || '').trim();
    if (!trimmedFormName) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Linked Formulation / Product is mandatory. Please select an approved formulation from the list.', type: 'error' } }));
      return;
    }
    const formMatch = formulations.find(f => 
      (formData.FormulationID && f.ID === formData.FormulationID) ||
      String(f.Name || '').trim().toLowerCase() === trimmedFormName.toLowerCase()
    );

    // Strict validation for new trials: must strictly link to an eligible database formulation
    if (!isEdit) {
      if (!formMatch) {
        window.dispatchEvent(new CustomEvent('app:toast', { 
          detail: { msg: 'A linked formulation is mandatory to start a new trial. Please select an approved formulation from the list.', type: 'error' } 
        }));
        return;
      }
      if (!isFormulationEligibleForTrial(formMatch)) {
        window.dispatchEvent(new CustomEvent('app:toast', { 
          detail: { msg: 'Please select a valid, complete formulation from the list to start a trial.', type: 'error' } 
        }));
        return;
      }
    }

    let dateUpdatedAt = isEdit ? editingTrial.DateUpdatedAt : new Date().toISOString();
    if (isEdit && editingTrial.Date !== formData.Date) {
      dateUpdatedAt = new Date().toISOString();
    }

    const finalFormData = { ...formData };

    // Task 58: If YieldValue is provided, persist it into EfficacyDataJSON at harvest DAA
    let baseEfficacyJSON = isEdit ? (editingTrial.EfficacyDataJSON || '[]') : '[]';
    if (finalFormData.YieldValue && !isNaN(parseFloat(finalFormData.YieldValue))) {
      const harvestDaa = finalFormData.HarvestDAA && !isNaN(parseInt(finalFormData.HarvestDAA))
        ? parseInt(finalFormData.HarvestDAA)
        : 999;
      const existingEfficacy = safeJsonParse(baseEfficacyJSON, []);
      const existingIdx = existingEfficacy.findIndex(o => Number(o.daa) === harvestDaa && o._isYieldRecord);
      const yieldRecord = {
        daa: harvestDaa,
        _isYieldRecord: true,
        yieldValue: parseFloat(finalFormData.YieldValue),
        yieldUnit: finalFormData.YieldUnit || 't/ha',
        grainMoisture: finalFormData.GrainMoisture ? parseFloat(finalFormData.GrainMoisture) : undefined,
        thousandGrainWeight: finalFormData.ThousandGrainWeight ? parseFloat(finalFormData.ThousandGrainWeight) : undefined,
        notes: finalFormData.YieldNotes || undefined,
        date: finalFormData.Date || new Date().toISOString(),
      };
      if (existingIdx >= 0) {
        existingEfficacy[existingIdx] = { ...existingEfficacy[existingIdx], ...yieldRecord };
      } else {
        existingEfficacy.push(yieldRecord);
      }
      existingEfficacy.sort((a, b) => (a.daa || 0) - (b.daa || 0));
      baseEfficacyJSON = JSON.stringify(existingEfficacy);
    }

    // Task 58: Store structured yield details separately
    const yieldDetails = finalFormData.YieldValue ? {
      yieldValue: parseFloat(finalFormData.YieldValue),
      yieldUnit: finalFormData.YieldUnit || 't/ha',
      grainMoisture: finalFormData.GrainMoisture || undefined,
      thousandGrainWeight: finalFormData.ThousandGrainWeight || undefined,
      harvestDaa: finalFormData.HarvestDAA || 999,
      notes: finalFormData.YieldNotes || undefined,
    } : undefined;

    const payload = {
      ...(isEdit ? editingTrial : {}),
      ...finalFormData,
      TrialName: (formData.TrialName || '').trim() || trimmedFormName || 'Untitled Trial',
      FormulationName: formMatch ? formMatch.Name : trimmedFormName,
      FormulationID: formMatch ? formMatch.ID : (formData.FormulationID || (isEdit ? editingTrial.FormulationID : '')),
      DateUpdatedAt: dateUpdatedAt,
      ...(yieldDetails ? { YieldDetails: JSON.stringify(yieldDetails) } : {}),
      ...(isEdit ? { EfficacyDataJSON: baseEfficacyJSON } : {
        ID: Date.now().toString(),
        EfficacyDataJSON: baseEfficacyJSON, PhotoURLs: '[]', WeedPhotosJSON: '[]',
        CreatedAt: new Date().toISOString(),
      }),
    };

    // Category validation before saving
    try {
      const operation = isEdit ? 'updateTrial' : 'addTrial';
      await validateCategoryDataOperation(operation, payload, getAppState);
    } catch (validationError) {
      if (validationError.validationError) {
        showCategoryValidationToast(validationError);
        return; // Stop the save operation
      }
      // If it's not a validation error, log it but continue
      console.warn('Validation check failed:', validationError);
    }

    const allTrials = getAppState().trials || [];
    const updatedTrials = isEdit
      ? allTrials.map(t => String(t.ID) === String(payload.ID) ? payload : t)
      : [...allTrials, payload];
    updateState({ trials: updatedTrials });
    setIsModalOpen(false);

    try {
      if (isEdit) {
        await updateTrial(payload, getAppState);
      } else {
        await addTrial(payload, getAppState);
      }
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Trial ${isEdit ? 'updated' : 'saved'}`, type: 'success' } }));
    } catch (err) {
      // Check if it's a category validation error
      if (err.validationError) {
        showCategoryValidationToast(err);
      } else {
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to save trial', type: 'error' } }));
      }
    }
  };

  const handleDelete = useCallback(async (id, e) => {
    e?.stopPropagation();
    if (isViewer) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot delete trials.', type: 'error' } }));
      return;
    }
    const allTrials = getAppState().trials || [];
    const trialToDelete = allTrials.find(t => t.ID === id);
    if (!isOwnData(trialToDelete)) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'This trial belongs to another scientist and cannot be deleted.', type: 'error' } }));
      return;
    }
    if (!window.confirm('Delete this trial?')) return;
    updateState({ trials: allTrials.filter(t => t.ID !== id) });
    if (activeTrialRef.current?.ID === id) setActiveTrial(null);
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Trial deleted', type: 'success' } }));
    deleteTrial({ ID: id }, getAppState).catch(() => {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to sync trial deletion', type: 'error' } }));
    });
  }, [isViewer, isOwnData, getAppState, updateState]);

  const handleFinalize = async () => {
    if (isViewer) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot finalize trials.', type: 'error' } }));
      return;
    }
    if (!isOwnData(activeTrial)) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'This trial belongs to another scientist and cannot be modified.', type: 'error' } }));
      return;
    }
    if (!activeTrial || !window.confirm('Finalize this trial?')) return;
    const updated = { ...activeTrial, IsCompleted: true };
    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    try {
      await updateTrial({ ID: updated.ID, IsCompleted: true }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Trial finalized', type: 'success' } }));
    } catch (e) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to finalize', type: 'error' } }));
    }
  };

  const handleRestart = async () => {
    if (isViewer) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot reactivate trials.', type: 'error' } }));
      return;
    }
    if (!isOwnData(activeTrial)) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'This trial belongs to another scientist and cannot be modified.', type: 'error' } }));
      return;
    }
    if (!activeTrial || !window.confirm('Reactivate this trial?')) return;
    const updated = { ...activeTrial, IsCompleted: false };
    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    try {
      await updateTrial({ ID: updated.ID, IsCompleted: false }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Trial reactivated', type: 'success' } }));
    } catch (e) {}
  };

  const handleScanHarvestPhotos = async () => {
    const photos = harvestForm.photos || [];
    if (photos.length === 0) return;
    setAiHarvestLoading(true);
    try {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI is analyzing your harvest photos...', type: 'info' } }));
      const primaryPhoto = photos[0];
      const result = await analyzePhoto(primaryPhoto, { 
        isHarvest: true, 
        category: activeCategory,
        treatment: activeTrial?.FormulationName,
        daa: 0 // Harvest photos are typically end-of-trial
      });
      if (result.success && result.data) {
        const data = result.data;
        setPendingHarvestAiResult({
          fruitCount: data.fruitCount ?? 0,
          marketableWeight: data.marketableYieldEstimateGrams ?? 0,
          unmarketableWeight: data.unmarketableYieldEstimateGrams ?? 0,
          defects: data.detectedDefects ?? '',
          sourcePhoto: primaryPhoto
        });
      } else {
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: result.error || 'Failed to analyze harvest photo', type: 'error' } }));
      }
    } catch (e) {
      console.error(e);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Error analyzing harvest photos: ' + e.message, type: 'error' } }));
    } finally {
      setAiHarvestLoading(false);
    }
  };

  const handleParseHarvestNotes = async () => {
    if (!harvestDictationText.trim()) return;
    setAiNotesParsing(true);
    try {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Parsing harvest notes...', type: 'info' } }));
      const parsed = await parseHarvestTextLog(harvestDictationText, activeCategory);
      setPendingHarvestAiResult({
        harvestDate: parsed.harvestDate || '',
        fruitCount: parsed.actualFruitCount ?? 0,
        marketableWeight: parsed.actualMarketableWeight ?? 0,
        unmarketableWeight: parsed.actualUnmarketableWeight ?? 0,
        defects: parsed.notes ?? '',
        notesText: parsed.notes || ''
      });
    } catch (e) {
      console.error(e);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to parse notes: ' + e.message, type: 'error' } }));
    } finally {
      setAiNotesParsing(false);
    }
  };

  // ── OBSERVATIONS ──────────────────────────────────────────────────
  // ── AI pixel-based weed cover detection (offline-capable) ────────────
  const analyzeWeedCoverFromPixels = useCallback((imageDataUrl) => {
    return new Promise((resolve, reject) => {
      if (!imageDataUrl || imageDataUrl === '[base64-removed]') {
        resolve({ 
          cover: 5, 
          greenPct: 4, 
          brownPct: 1, 
          exgMean: 0.12,
          ngrdiMean: 0.05,
          confidence: 90, 
          source: 'pixel' 
        });
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const maxDim = 800;
          let w = img.width, h = img.height;
          if (w > maxDim) { h = (h / w) * maxDim; w = maxDim; }
          if (h > maxDim) { w = (w / h) * maxDim; h = maxDim; }
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const data = ctx.getImageData(0, 0, w, h).data;
          let total = 0, green = 0, brown = 0;
          let sumExG = 0, sumNGRDI = 0;
          for (let i = 0; i < data.length; i += 4) {
            const R = data[i], G = data[i+1], B = data[i+2];
            total++;
            const rNorm = R / 255;
            const gNorm = G / 255;
            const bNorm = B / 255;
            const exg = 2 * gNorm - rNorm - bNorm;
            sumExG += exg;
            const ngrdi = (gNorm + rNorm) > 0 ? (gNorm - rNorm) / (gNorm + rNorm) : 0;
            sumNGRDI += ngrdi;

            const gli = (2*G - R - B) / (2*G + R + B + 1);
            if (gli > 0.05) { green++; }
            else {
              const max = Math.max(R,G,B), min = Math.min(R,G,B), diff = max - min;
              const h2 = max === 0 ? 0 : max === R ? 60*((G-B)/diff%6) : max === G ? 60*((B-R)/diff+2) : 60*((R-G)/diff+4);
              const s = max === 0 ? 0 : (diff/max)*100, v = max/2.55;
              if (h2 >= 20 && h2 <= 55 && s > 12 && v > 20 && v < 85) brown++;
            }
          }
          const cover = Math.round(((green + brown) / total) * 100);
          resolve({ 
            cover, 
            greenPct: Math.round((green/total)*100), 
            brownPct: Math.round((brown/total)*100), 
            exgMean: parseFloat((sumExG / total).toFixed(4)),
            ngrdiMean: parseFloat((sumNGRDI / total).toFixed(4)),
            confidence: Math.min(95, 60 + Math.round(total/2000)), 
            source: 'pixel' 
          });
        } catch(e) { reject(e); }
      };
      img.onerror = () => reject(new Error('Failed to load image'));
      img.src = imageDataUrl;
    });
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.calculateExGIndex = async (src) => {
        return analyzeWeedCoverFromPixels(src);
      };
    }
  }, [analyzeWeedCoverFromPixels]);

  const detectWeedCoverAI = useCallback(async (imageUrl) => {
    if (weedIdResult && weedIdResult.length > 0) {
      const totalCover = weedIdResult.reduce((sum, w) => sum + (Number(w.cover) || 0), 0);
      const avgConf = Math.round((weedIdResult.reduce((sum, w) => sum + (Number(w.confidence) || 0), 0) / weedIdResult.length) * 100);
      const result = {
        cover: totalCover,
        confidence: avgConf || 85,
        source: 'AI (Weed ID Sum)',
        greenPct: totalCover,
        brownPct: 0
      };
      setCoverDetectResult(result);
      return result;
    }
    setDetectingCover(true);
    setCoverDetectResult(null);
    try {
      const rawApiKey = state.settings?.geminiApiKey || (state.settings?.geminiApiKeys || state.settings?.apiKeys || [])[0];
      const apiKey = typeof rawApiKey === 'object' ? rawApiKey?.key : rawApiKey;

      // Extract Drive file ID if this is a Google Drive URL
      const driveMatch = typeof imageUrl === 'string' && imageUrl.includes('drive.google.com') && imageUrl.match(/(?:[?&]id=|\/d\/)([a-zA-Z0-9_-]{10,})/);
      const driveFileId = driveMatch ? driveMatch[1] : null;

      const primaryObsField = getPrimaryObservationField(activeCategory);
      const fieldConfig = catConfig.observationFields?.find(f => f.key === primaryObsField);
      const promptText = activeCategory === 'herbicide'
        ? 'Analyze this field plot image. Estimate the percentage (0-100) of ground covered by weeds (both green and brown/burnt). Respond with ONLY a number like "45".'
        : `Analyze this field plot image for a ${catConfig.name} trial. Estimate the value of "${fieldConfig ? fieldConfig.label : primaryObsField}". Respond with ONLY a single numeric value (e.g. "25" or "4.2").`;

      if (driveFileId) {
        // Drive URL — canvas pixel analysis is CORS-blocked, use Gemini fileUri only
        const geminiKeys = getAPIKeys('gemini');
        if (!geminiKeys.length) {
          window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Add a Gemini API key in Settings to analyse Drive photos', type: 'warning' } }));
          setDetectingCover(false);
          return null;
        }
        const fileUri = `https://drive.google.com/uc?export=download&id=${driveFileId}`;
        const models = GEMINI_FALLBACK_MODELS;
        let successResult = null;
        for (const model of models) {
          for (const key of geminiKeys) {
            try {
              const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ contents: [{ parts: [
                  { text: promptText },
                  { fileData: { mimeType: 'image/jpeg', fileUri } }
                ]}] })
              });
              if (!resp.ok) continue;
              const d = await resp.json();
              const txt = d?.candidates?.[0]?.content?.parts?.[0]?.text || '';
              const m2 = txt.match(/[\d.]+/);
              if (m2) {
                const cover = parseFloat(m2[0]);
                successResult = { cover, confidence: 85, source: `AI (${model})`, greenPct: null, brownPct: null };
                break;
              }
            } catch (err) {
              console.warn(`Drive cover detection failed with ${model}:`, err.message);
            }
          }
          if (successResult) break;
        }
        if (successResult) {
          setCoverDetectResult(successResult);
          return successResult;
        }
        throw new Error('All Gemini models failed to return a valid numeric value from Drive file');
      }

      // Local data URL or regular remote URL — run pixel analysis first
      let dataUrl = imageUrl;
      if (typeof imageUrl === 'string' && !imageUrl.startsWith('data:')) {
        // Fetch remote URL to data URL so pixel analysis works
        const blob = await fetch(imageUrl, { mode: 'cors' }).then(r => r.blob());
        dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onloadend = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
      }

      const pixelResult = await analyzeWeedCoverFromPixels(dataUrl);
      const geminiKeys = getAPIKeys('gemini');

      if (geminiKeys.length) {
        try {
          const mimeType = dataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
          const base64 = dataUrl.split(',')[1];
          if (base64) {
            const models = GEMINI_FALLBACK_MODELS;
            let successResult = null;
            for (const model of models) {
              for (const key of geminiKeys) {
                try {
                  const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ contents: [{ parts: [
                      { text: promptText },
                      { inlineData: { mimeType, data: base64 } }
                    ]}] })
                  });
                  if (!resp.ok) continue;
                  const d = await resp.json();
                  const txt = d?.candidates?.[0]?.content?.parts?.[0]?.text || '';
                  const m2 = txt.match(/[\d.]+/);
                  if (m2) {
                    const cover = parseFloat(m2[0]);
                    successResult = { cover, confidence: 90, source: `AI (${model})`, greenPct: pixelResult.greenPct, brownPct: pixelResult.brownPct };
                    break;
                  }
                } catch (err) {
                  console.warn(`Cover detection failed with ${model}:`, err.message);
                }
              }
              if (successResult) break;
            }
            if (successResult) {
              setCoverDetectResult(successResult);
              return successResult;
            }
          }
        } catch(aiErr) {
          console.warn('Gemini vision failed, using pixel fallback:', aiErr.message);
        }
      }
      setCoverDetectResult(pixelResult);
      return pixelResult;
    } catch(e) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Cover detection failed: ' + e.message, type: 'error' } }));
      return null;
    } finally {
      setDetectingCover(false);
    }
  }, [state.settings, analyzeWeedCoverFromPixels]);

  // ── Climate risk audit ──────────────────────────────────────────────
  const getClimateRisks = useCallback((temp, wind, rain) => {
    const risks = [];
    const t = parseFloat(temp), w = parseFloat(wind), r = parseFloat(rain);
    if (isFinite(t)) {
      if (t > 30) risks.push({ type: 'warning', msg: `Heat stress risk (${t}°C > 30°C) — may reduce efficacy.` });
      if (t < 5)  {
        const cat = activeTrial?.Category || state?.activeCategory || 'herbicide';
        const msg = cat === 'herbicide' ? 'slow herbicide uptake.' :
                    cat === 'fungicide' ? 'slow fungicide absorption & disease latency.' :
                    cat === 'pesticide' ? 'reduced insect activity & pesticide contact.' :
                    cat === 'nutrition' ? 'reduced plant nutrient absorption.' :
                    cat === 'biostimulant' ? 'sluggish physiological response to biostimulants.' :
                    'slow chemical uptake.';
        risks.push({ type: 'info', msg: `Cold conditions (${t}°C) — ${msg}` });
      }
    }
    if (isFinite(w)) {
      if (w > 15) risks.push({ type: 'danger',  msg: `High wind (${w} km/h) — severe spray drift risk.` });
      else if (w > 10) risks.push({ type: 'warning', msg: `Moderate wind (${w} km/h) — use low-drift nozzles.` });
    }
    if (isFinite(r) && r > 0) risks.push({ type: 'danger', msg: `Rain (${r} mm) — wash-off risk if not rain-fast.` });
    return risks;
  }, [activeTrial?.Category, state?.activeCategory]);

  // ── Fetch weather for observation date ─────────────────────────────
  const fetchObsWeather = useCallback(async (date) => {
    if (!activeTrial?.Lat || !activeTrial?.Lon) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Trial GPS coordinates required to auto-fetch weather.', type: 'info' } }));
      return;
    }
    try {
      const wx = await fetchObservationWeather(activeTrial.Lat, activeTrial.Lon, date, activeTrial.Date, getAppState, { category: activeTrial.Category || activeCategory });
      if (wx) {
        setObsForm(prev => ({ ...prev,
          weatherTemp: wx.temp !== null ? wx.temp : prev.weatherTemp,
          weatherHumidity: wx.humidity !== null ? wx.humidity : prev.weatherHumidity,
          weatherWind: wx.wind !== null ? wx.wind : prev.weatherWind,
          weatherRain: wx.rain !== null ? wx.rain : prev.weatherRain,
          cumulativeRainSinceApp: wx.cumulativeRainSinceApp ?? prev.cumulativeRainSinceApp,
          gddSinceApp: wx.gddSinceApp ?? prev.gddSinceApp,
          soilTemp: wx.soilTemp ?? prev.soilTemp,
          soilMoisture: wx.soilMoisture ?? prev.soilMoisture,
          agronomicWeatherImpact: wx.agronomicImpact ?? prev.agronomicWeatherImpact,
          rainfastnessRisk: wx.rainfastnessRisk ?? prev.rainfastnessRisk,
          rainInFirst6hMm: wx.rainInFirst6hMm ?? prev.rainInFirst6hMm,
          rainInFirst24hMm: wx.rainInFirst24hMm ?? prev.rainInFirst24hMm,
          washoffWarning: wx.washoffWarning ?? prev.washoffWarning,
          dailyRainTimeline: wx.dailyRainTimeline ?? prev.dailyRainTimeline,
          recentRainMm: wx.recentRainMm ?? prev.recentRainMm,
          regrowthDriver: wx.regrowthDriver ?? prev.regrowthDriver,
          regrowthPatternNote: wx.regrowthPatternNote ?? prev.regrowthPatternNote,
        }));
        const summary = wx.intervalSummary ? ` (${wx.intervalSummary})` : '';
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Weather synced for ${wx.obsDate}${summary}`, type: wx.rainfastnessRisk === 'HIGH' ? 'warning' : 'success' } }));
      }
    } catch(e) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Weather fetch failed: ' + e.message, type: 'warning' } }));
    }
  }, [activeTrial, getAppState]);

  // ── Detect statistical outliers ────────────────────────────────────
  const isObservationOutlier = useCallback((obs, daa) => {
    if (!detailTrial?.ProjectID || daa === undefined || daa === null) return null;
    const primaryObsField = getPrimaryObservationField(activeCategory);
    
    // Get all trials in the same project with the same treatment
    const peers = trials.filter(t => 
      t.ProjectID === detailTrial.ProjectID && 
      (t.FormulationName === detailTrial.FormulationName || t.FormulationID === detailTrial.FormulationID)
    );
    if (peers.length < 3) return null; // Outlier detection needs at least 3 values
    
    const obsValues = [];
    const obsPeerPairs = []; // keep track of which peer contributed which value
    
    peers.forEach(p => {
      const eff = validateEfficacyData(safeJsonParse(p.EfficacyDataJSON, []), activeCategory);
      const match = eff.find(o => Number(o.daa) === Number(daa));
      if (match) {
        const val = parseFloat(match[primaryObsField]);
        if (!isNaN(val)) {
          obsValues.push(val);
          obsPeerPairs.push({ trialId: p.ID, val });
        }
      }
    });
    
    if (obsValues.length < 3) return null;
    
    const outliers = detectOutliers(obsValues, 1.5);
    const currentValue = parseFloat(obs[primaryObsField]);
    
    // Check if the current value is flagged as an outlier
    const outlierMatch = outliers.find(out => {
      // Find the index in obsValues that corresponds to our current trial
      const peerIndex = obsPeerPairs.findIndex(pair => pair.trialId === detailTrial.ID && pair.val === currentValue);
      return peerIndex !== -1 && out.index === peerIndex;
    });
    
    return outlierMatch || null;
  }, [detailTrial, trials, activeCategory]);

  const identifyWeedFromPhoto = useCallback(async (imageDataUrl, openAnalyzer = false, photoIndex = null) => {
    if (openAnalyzer) {
      setPhotoAnalyzerUrl(imageDataUrl);
      setPhotoAnalyzerLoading(true);
      setPhotoAnalyzerResults([]);
      setPhotoAnalyzerOpen(true);
    }
    setWeedIdLoading(true);
    setWeedIdResult(null);

    // Try to retrieve cached bounds from targetPhoto to save tokens and load instantly
    const photos = activeTrial ? safeJsonParse(activeTrial.PhotoURLs, []).filter(p => !p.deleted) : [];
    let targetPhoto = null;
    let targetIdx = -1;

    if (photoIndex !== null && photos[photoIndex]) {
      targetPhoto = photos[photoIndex];
      targetIdx = photoIndex;
    } else {
      // Find by source
      const driveId1 = getDriveFileId(imageDataUrl);
      targetIdx = photos.findIndex(p => {
        const pSrc = typeof p === 'string' ? p : (p.fileData || p.url);
        if (pSrc === imageDataUrl) return true;
        if (driveId1 && getDriveFileId(pSrc) === driveId1) return true;
        return false;
      });
      if (targetIdx !== -1) {
        targetPhoto = photos[targetIdx];
      }
    }

    // Check if we have cached bounds on this photo
    const hasCachedBounds = targetPhoto && typeof targetPhoto === 'object' && Array.isArray(targetPhoto.bounds);

    if (hasCachedBounds) {
      setWeedIdResult(targetPhoto.bounds);
      if (openAnalyzer) {
        setPhotoAnalyzerResults(targetPhoto.bounds);
        setPhotoAnalyzerLoading(false);
      }
      setWeedIdLoading(false);
      
      // Sync with coverDetectResult to avoid contradiction
      const totalCover = targetPhoto.bounds.reduce((sum, w) => sum + (Number(w.cover) || 0), 0);
      const avgConf = Math.round((targetPhoto.bounds.reduce((sum, w) => sum + (Number(w.confidence) || 0), 0) / (targetPhoto.bounds.length || 1)) * 100);
      setCoverDetectResult({
        cover: totalCover,
        confidence: avgConf || 85,
        source: 'AI (Weed ID Sum)',
        greenPct: totalCover,
        brownPct: 0
      });
      return;
    }

    try {
      const weeds = await identifyWeedFromPhotoService(imageDataUrl, activeCategory);
      setWeedIdResult(weeds);
      if (openAnalyzer) setPhotoAnalyzerResults(weeds);
      
      // Sync with coverDetectResult to avoid contradiction
      const totalCover = weeds.reduce((sum, w) => sum + (Number(w.cover) || 0), 0);
      const avgConf = Math.round((weeds.reduce((sum, w) => sum + (Number(w.confidence) || 0), 0) / (weeds.length || 1)) * 100);
      setCoverDetectResult({
        cover: totalCover,
        confidence: avgConf || 85,
        source: 'AI (Weed ID Sum)',
        greenPct: totalCover,
        brownPct: 0
      });

      // Save to memory (cache bounds in targetPhoto and persist)
      if (activeTrial && targetIdx !== -1) {
        const updatedPhotos = photos.map((p, idx) => {
          if (idx === targetIdx) {
            // Normalize to object format if it was a string
            if (typeof p === 'string') {
              const isDrive = p.includes('drive.google.com');
              return {
                [isDrive ? 'url' : 'fileData']: p,
                bounds: weeds
              };
            } else {
              return { ...p, bounds: weeds };
            }
          }
          return p;
        });
        const updatedTrial = { ...activeTrial, PhotoURLs: JSON.stringify(updatedPhotos) };
        updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
        setActiveTrial(updatedTrial);
        try {
          await updateTrial({ ID: updatedTrial.ID, PhotoURLs: updatedTrial.PhotoURLs }, getAppState);
        } catch (dbErr) {
          console.error('Failed to save cached bounds:', dbErr);
        }
      }
    } catch (e) {
      console.error('Weed ID failed:', e);
      const errFallback = [{ name: 'Unknown', commonName: e.message || 'No response from AI', cover: 0, growthStage: '', confidence: 0.5 }];
      setWeedIdResult(errFallback);
      if (openAnalyzer) setPhotoAnalyzerResults(errFallback);
    } finally {
      setWeedIdLoading(false);
      if (openAnalyzer) setPhotoAnalyzerLoading(false);
    }
  }, [activeCategory, activeTrial, trials, updateState, getAppState]);

  const handlePhotoHeightChange = async (photo, heightVal) => {
    if (!activeTrial) return;
    
    // 1. Identify the pot index from photo tag
    let potIdx = -1;
    const tag = (photo.tag || '').toUpperCase();
    const label = (photo.label || '').toUpperCase();
    
    if (tag.includes('POT A') || tag.includes('PLANT 1') || label.includes('POT A') || label.includes('PLANT 1')) potIdx = 0;
    else if (tag.includes('POT B') || tag.includes('PLANT 2') || label.includes('POT B') || label.includes('PLANT 2')) potIdx = 1;
    else if (tag.includes('POT C') || tag.includes('PLANT 3') || label.includes('POT C') || label.includes('PLANT 3')) potIdx = 2;
    else if (tag.includes('POT D') || tag.includes('PLANT 4') || label.includes('POT D') || label.includes('PLANT 4')) potIdx = 3;
    else if (tag.includes('POT E') || tag.includes('PLANT 5') || label.includes('POT E') || label.includes('PLANT 5')) potIdx = 4;
    else {
      // Try regex matching
      const matchPot = (photo.tag || '').match(/Pot\s+([A-Z])/i) || (photo.label || '').match(/Pot\s+([A-Z])/i);
      if (matchPot) {
        potIdx = matchPot[1].toUpperCase().charCodeAt(0) - 65;
      } else {
        const matchPlant = (photo.tag || '').match(/Plant\s+(\d+)/i) || (photo.label || '').match(/Plant\s+(\d+)/i);
        if (matchPlant) {
          potIdx = parseInt(matchPlant[1], 10) - 1;
        }
      }
    }

    if (potIdx < 0) return;

    // 2. Find or parse photo date
    const photoDateStr = toDateKey(photo.date) || toDateKey(new Date());

    // Load current observations
    const efficacyData = safeJsonParse(activeTrial.EfficacyDataJSON, []);
    
    // Find observation with the exact same date
    let obs = efficacyData.find(o => o.date && toDateKey(o.date) === photoDateStr);
    let isNew = false;
    
    if (!obs) {
      // Create new observation
      isNew = true;
      const computedDaa = activeTrial.Date ? calculateDAA(photoDateStr, activeTrial.Date) : 0;
      obs = {
        daa: Number(computedDaa),
        date: photo.date ? photo.date : photoDateStr,
        notes: 'Logged via photo height input',
        weedDetails: []
      };
    }

    // Determine pot count
    const currentProj = projects.find(p => String(p.ID) === String(activeTrial.ProjectID));
    const potObsMode = currentProj?.PotObsMode || activeTrial.PotObsMode || 'row-wise';
    let potCount = null;
    if (activeTrial.PotLabel) {
      const m = activeTrial.PotLabel.match(/(\d+)\s*Pots?/i);
      if (m) potCount = parseInt(m[1], 10);
    }
    if (!potCount || isNaN(potCount)) {
      if (potObsMode === 'column-wise' && currentProj) {
        const blocksCount = parseInt(currentProj.PotBlocks) || 3;
        potCount = Math.floor((parseInt(currentProj.PotRows) || 9) / blocksCount);
      } else if (potObsMode === 'row-wise' && currentProj) {
        potCount = parseInt(currentProj.PotCols) || 4;
      }
    }
    if (!potCount || isNaN(potCount) || potCount < 1) potCount = 3;

    // 3. Initialize or update potHeights array
    const heights = obs.potHeights ? [...obs.potHeights] : Array(potCount).fill('');
    while (heights.length < potCount) heights.push('');
    
    heights[potIdx] = heightVal === '' ? '' : Number(heightVal);
    obs.potHeights = heights;

    // Recalculate average height
    const filled = heights.filter(h => h !== '' && h !== null && h !== undefined).map(Number).filter(n => !isNaN(n));
    const newAvg = filled.length > 0 ? parseFloat((filled.reduce((s, v) => s + v, 0) / filled.length).toFixed(1)) : null;
    
    // Save average to Plant Height keys
    obs['Plant Height'] = newAvg;
    obs['plantHeight'] = newAvg;

    if (isNew) {
      efficacyData.push(obs);
    } else {
      const idx = efficacyData.findIndex(o => o.date && toDateKey(o.date) === photoDateStr);
      if (idx !== -1) {
        efficacyData[idx] = obs;
      }
    }
    
    efficacyData.sort((a, b) => a.daa - b.daa);
    
    const newResult = calculateResultRating(efficacyData, activeTrial.IsControl || false, activeCategory, activeTrial);
    const updated = {
      ...activeTrial,
      EfficacyDataJSON: JSON.stringify(efficacyData),
      Result: newResult
    };
    
    updateState({ trials: getAppState().trials.map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    try {
      await updateTrial({ ID: updated.ID, EfficacyDataJSON: updated.EfficacyDataJSON, Result: updated.Result }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Observation saved', type: 'success' } }));
    } catch (err) {
      console.error('Failed to update quick height:', err);
    }
  };

  const openObsModal = (idx = null) => {
    const primaryObsField = getPrimaryObservationField(activeCategory);
    const initialForm = {
      daa: '',
      date: new Date().toISOString().split('T')[0],
      notes: '',
      weedDetails: [],
      weatherTemp: '',
      weatherHumidity: '',
      weatherWind: '',
      weatherRain: '',
      bbchStage: '',
      phytotoxicityPct: '',
      phytotoxicityNotes: '',
      sampleCount: '',
      weedMortalityPct: '',
      phytotoxicityScore10: '',
      freshBiomassGrams: '',
      dryBiomassGrams: ''
    };

    catConfig.observationFields?.forEach(f => {
      initialForm[f.key] = '';
    });

    if (idx !== null) {
      const obs = validateEfficacyData(safeJsonParse(activeTrial?.EfficacyDataJSON, []), activeCategory, true)[idx];
      const filledForm = { ...initialForm, ...obs };
      filledForm.daa = obs.daa ?? '';
      filledForm.date = obs.date || '';
      filledForm.photos = Array.isArray(obs.photos) ? obs.photos : (obs.photoUrl ? [{ id: 'existing_photo', url: obs.photoUrl, name: 'Observation Photo' }] : []);
      setObsForm(filledForm);
    } else {
      const today = new Date().toISOString().split('T')[0];
      const autoDaa = activeTrial?.Date ? calculateDAA(today, activeTrial.Date) : '';
      const newForm = { ...initialForm, date: today, daa: autoDaa, photos: [] };
      
      const savedDraft = activeTrial ? localStorage.getItem(`obs_draft_${activeTrial.ID}`) : null;
      if (savedDraft) {
        try {
          const parsed = JSON.parse(savedDraft);
          if (parsed && (window.confirm("An unsaved observation draft was found for this trial. Would you like to restore it?"))) {
            if (!Array.isArray(parsed.photos)) parsed.photos = [];
            setObsForm(parsed);
          } else {
            localStorage.removeItem(`obs_draft_${activeTrial.ID}`);
            setObsForm(newForm);
          }
        } catch (e) {
          setObsForm(newForm);
        }
      } else {
        setObsForm(newForm);
      }
    }
    setCoverDetectResult(null);
    setEditingObsIdx(idx);
    setIsObsModalOpen(true);
  };

  function calculateResultRating(efficacyData, isControl = false, categoryId = 'herbicide', trial = null) {
    if (isControl) return 'Control';
    if (!efficacyData || efficacyData.length === 0) return 'Unrated';
    const primaryObsField = getPrimaryObservationField(categoryId);

    // Filter out invalid/precluded observations (e.g. non-plot commercial product photos)
    const validObs = efficacyData.filter(o => 
      !o.isInvalid && 
      !o.isPrecluded && 
      o[primaryObsField] !== null && 
      o[primaryObsField] !== undefined && 
      !isNaN(Number(o[primaryObsField]))
    );
    if (validObs.length === 0) return 'Unrated';

    const sorted = [...validObs].sort((a, b) => (parseFloat(a.daa) || 0) - (parseFloat(b.daa) || 0));
    // Must have at least one post-treatment observation (DAA > 0) to evaluate efficacy
    const postBaseline = sorted.filter(o => (parseFloat(o.daa) || 0) > 0);
    if (postBaseline.length === 0) return 'Unrated';

    const latest = postBaseline[postBaseline.length - 1];
    if (!latest) return 'Unrated';

    const val = parseFloat(latest[primaryObsField] ?? 0) || 0;

    let controlVal = null;
    
    // For designs like RCBD or PotTrial, match the specific block/replication control if available
    if (trial && trial.ProjectID) {
      const projectTrials = (getAppState().trials || []).filter(t => String(t.ProjectID) === String(trial.ProjectID));
      
      let controlTrial = null;
      if (trial.TrialDesign === 'PotTrial' || trial.TrialDesign === 'RCBD') {
        controlTrial = projectTrials.find(t => t.IsControl && t.Replication === trial.Replication);
      }
      if (!controlTrial) {
        controlTrial = projectTrials.find(t => t.IsControl);
      }

      if (controlTrial && controlTrial.EfficacyDataJSON) {
        const controlEff = validateEfficacyData(safeJsonParse(controlTrial.EfficacyDataJSON, []), categoryId, true);
        const targetDaa = latest.daa;
        const matchingControlObs = controlEff.find(o => !o.isInvalid && !o.isPrecluded && Number(o.daa) === Number(targetDaa));
        if (matchingControlObs) {
          controlVal = parseFloat(matchingControlObs[primaryObsField] ?? 0) || 0;
        } else if (controlEff.length > 0) {
          const sortedControl = [...controlEff]
            .filter(o => !o.isInvalid && !o.isPrecluded && o[primaryObsField] !== null && !isNaN(Number(o[primaryObsField])))
            .sort((a, b) => (parseFloat(a.daa) || 0) - (parseFloat(b.daa) || 0));
          if (sortedControl.length > 0) {
            controlVal = parseFloat(sortedControl[sortedControl.length - 1]?.[primaryObsField] ?? 0) || 0;
          }
        }
      }
    }

    if (controlVal === null || controlVal === undefined || controlVal === 0) {
      const baseline = sorted[0];
      controlVal = parseFloat(baseline?.[primaryObsField] ?? 100) || 100;
    }

    const efficacy = calculateEfficacy(categoryId, val, controlVal);
    return getRatingFromEfficacy(categoryId, efficacy);
  };

  // 2.7 — Bulk Photo Upload handler for observation
  const handleBulkObsPhotoUpload = async (files) => {
    if (!files || files.length === 0) return;
    const fileList = Array.from(files).filter(f => f.type && f.type.startsWith('image/'));
    if (fileList.length === 0) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Please select valid image files', type: 'error' } }));
      return;
    }

    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Processing ${fileList.length} observation photo(s)...`, type: 'info' } }));

    const readPromises = fileList.map(file => {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (e) => {
          resolve({
            id: `obs_p_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
            url: e.target.result,
            fileData: e.target.result,
            name: file.name,
            size: file.size,
            date: new Date().toISOString()
          });
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      });
    });

    const newPhotos = (await Promise.all(readPromises)).filter(Boolean);
    setObsForm(prev => {
      const existing = Array.isArray(prev.photos) ? prev.photos : [];
      return {
        ...prev,
        photos: [...existing, ...newPhotos]
      };
    });
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `${newPhotos.length} photo(s) added to this observation`, type: 'success' } }));
  };

  const handleSaveObs = async (e) => {
    e.preventDefault();
    if (!activeTrial) return;

    const efficacyData = validateEfficacyData(safeJsonParse(activeTrial.EfficacyDataJSON, []), activeCategory, true);
    const primaryObsField = getPrimaryObservationField(activeCategory);

    // Biological plausibility and range validators
    const validationErrors = [];
    catConfig.observationFields?.forEach(field => {
      const val = parseFloat(obsForm[field.key]);
      if (!isNaN(val)) {
        if (field.label.includes('%') && (val < 0 || val > 100)) {
          validationErrors.push(`${field.label} must be between 0% and 100%.`);
        }
        if (field.key === 'chlorophyllIndex' && val > 80) {
          validationErrors.push(`Chlorophyll (SPAD) reading of ${val} is unusually high (typically < 80).`);
        }
        if (field.key === 'plantHeight' && val > 250) {
          validationErrors.push(`Plant Height of ${val} cm is extremely tall. Please double check.`);
        }
        if ((field.key.includes('Count') || field.key.includes('count') || field.key === 'noduleCount' || field.key === 'leafCount') && val < 0) {
          validationErrors.push(`${field.label} cannot be negative.`);
        }
      }
    });

    if (validationErrors.length > 0) {
      const proceed = window.confirm(`Validation Warnings:\n\n${validationErrors.join('\n')}\n\nDo you want to proceed with saving anyway?`);
      if (!proceed) return;
    }

    // Check if any fields that were previously recorded in this project are missing
    const projId = activeTrial.ProjectID;
    const projectTrials = (getAppState().trials || []).filter(t => String(t.ProjectID) === String(projId));
    const previouslyRecordedFields = [];

    catConfig.observationFields?.forEach(field => {
      const hasValue = projectTrials.some(t => {
        const eff = validateEfficacyData(safeJsonParse(t.EfficacyDataJSON, []), activeCategory);
        return eff.some(obs => obs[field.key] !== undefined && obs[field.key] !== null && obs[field.key] !== '');
      });
      if (hasValue) {
        previouslyRecordedFields.push(field);
      }
    });

    const missingFields = previouslyRecordedFields.filter(field => {
      const val = obsForm[field.key];
      return val === undefined || val === null || val === '';
    });

    if (missingFields.length > 0) {
      const fieldLabels = missingFields.map(f => f.label).join(', ');
      const confirmSave = window.confirm(`You previously recorded data for the following fields in this trial, but they are currently missing:\n\n${fieldLabels}\n\nAre you sure you want to save without this data?`);
      if (!confirmSave) return;
    }

    let newObs = {
      daa: Number(obsForm.daa),
      date: obsForm.date,
      treatment: activeTrial.FormulationName || (activeTrial.IsControl ? 'Untreated Check (Control)' : 'Treated'),
      plot: activeTrial.PlotNumber || '1',
      rep: activeTrial.Replication || 1,
      treatmentNumber: activeTrial.IsControl ? 1 : 2,
      notes: obsForm.notes,
      weatherTemp: obsForm.weatherTemp,
      weatherHumidity: obsForm.weatherHumidity,
      weatherWind: obsForm.weatherWind,
      weatherRain: obsForm.weatherRain,
      bbchStage: obsForm.bbchStage || '',
      phytotoxicityPct: obsForm.phytotoxicityPct !== '' && obsForm.phytotoxicityPct != null ? Number(obsForm.phytotoxicityPct) : undefined,
      phytotoxicityNotes: obsForm.phytotoxicityNotes || undefined,
      sampleCount: obsForm.sampleCount !== '' && obsForm.sampleCount != null ? Number(obsForm.sampleCount) : null,
      potHeights: obsForm.potHeights && obsForm.potHeights.some(h => h !== '' && h !== null && h !== undefined) ? obsForm.potHeights : undefined,
      weedMortalityPct: obsForm.weedMortalityPct !== '' && obsForm.weedMortalityPct != null ? Number(obsForm.weedMortalityPct) : undefined,
      phytotoxicityScore10: obsForm.phytotoxicityScore10 !== '' && obsForm.phytotoxicityScore10 != null ? Number(obsForm.phytotoxicityScore10) : undefined,
      freshBiomassGrams: obsForm.freshBiomassGrams !== '' && obsForm.freshBiomassGrams != null ? Number(obsForm.freshBiomassGrams) : undefined,
      dryBiomassGrams: obsForm.dryBiomassGrams !== '' && obsForm.dryBiomassGrams != null ? Number(obsForm.dryBiomassGrams) : undefined,
      cumulativeRainSinceApp: obsForm.cumulativeRainSinceApp !== '' && obsForm.cumulativeRainSinceApp != null ? Number(obsForm.cumulativeRainSinceApp) : undefined,
      gddSinceApp: obsForm.gddSinceApp !== '' && obsForm.gddSinceApp != null ? Number(obsForm.gddSinceApp) : undefined,
      soilTemp: obsForm.soilTemp !== '' && obsForm.soilTemp != null ? Number(obsForm.soilTemp) : undefined,
      soilMoisture: obsForm.soilMoisture !== '' && obsForm.soilMoisture != null ? Number(obsForm.soilMoisture) : undefined,
      agronomicWeatherImpact: obsForm.agronomicWeatherImpact || undefined,
      rainfastnessRisk: obsForm.rainfastnessRisk || undefined,
      rainInFirst6hMm: obsForm.rainInFirst6hMm !== '' && obsForm.rainInFirst6hMm != null ? Number(obsForm.rainInFirst6hMm) : undefined,
      rainInFirst24hMm: obsForm.rainInFirst24hMm !== '' && obsForm.rainInFirst24hMm != null ? Number(obsForm.rainInFirst24hMm) : undefined,
      washoffWarning: obsForm.washoffWarning || undefined,
      dailyRainTimeline: Array.isArray(obsForm.dailyRainTimeline) ? obsForm.dailyRainTimeline : undefined,
      recentRainMm: obsForm.recentRainMm !== '' && obsForm.recentRainMm != null ? Number(obsForm.recentRainMm) : undefined,
      regrowthDriver: obsForm.regrowthDriver || undefined,
      regrowthPatternNote: obsForm.regrowthPatternNote || undefined
    };
    // Remove undefined fields to keep records clean
    if (newObs.phytotoxicityPct === undefined) delete newObs.phytotoxicityPct;
    if (!newObs.phytotoxicityNotes) delete newObs.phytotoxicityNotes;
    if (!newObs.potHeights) delete newObs.potHeights;
    if (newObs.weedMortalityPct === undefined) delete newObs.weedMortalityPct;
    if (newObs.phytotoxicityScore10 === undefined) delete newObs.phytotoxicityScore10;
    if (newObs.freshBiomassGrams === undefined) delete newObs.freshBiomassGrams;
    if (newObs.dryBiomassGrams === undefined) delete newObs.dryBiomassGrams;
    if (newObs.cumulativeRainSinceApp === undefined) delete newObs.cumulativeRainSinceApp;
    if (newObs.gddSinceApp === undefined) delete newObs.gddSinceApp;
    if (newObs.soilTemp === undefined) delete newObs.soilTemp;
    if (newObs.soilMoisture === undefined) delete newObs.soilMoisture;
    if (!newObs.agronomicWeatherImpact) delete newObs.agronomicWeatherImpact;
    if (!newObs.rainfastnessRisk) delete newObs.rainfastnessRisk;
    if (newObs.rainInFirst6hMm === undefined) delete newObs.rainInFirst6hMm;
    if (newObs.rainInFirst24hMm === undefined) delete newObs.rainInFirst24hMm;
    if (!newObs.washoffWarning) delete newObs.washoffWarning;
    if (!newObs.dailyRainTimeline) delete newObs.dailyRainTimeline;
    if (newObs.recentRainMm === undefined) delete newObs.recentRainMm;
    if (!newObs.regrowthDriver) delete newObs.regrowthDriver;
    if (!newObs.regrowthPatternNote) delete newObs.regrowthPatternNote;

    catConfig.observationFields?.forEach(f => {
      const val = obsForm[f.key];
      newObs[f.key] = (val === '' || val === undefined || val === null) ? null : Number(val);
    });

    // Persist custom pot observation fields for pot trials
    const trialProj = activeTrial ? projects.find(p => String(p.ID) === String(activeTrial.ProjectID)) : null;
    const potFieldsList = trialProj?.PotFields || ['Plant Height', 'Branches', 'Flowers', 'Fruit Count', 'Yield'];
    potFieldsList.forEach(pf => {
      const fieldKey = typeof pf === 'object' ? (pf.key || pf.label) : String(pf);
      if (obsForm[fieldKey] !== undefined && obsForm[fieldKey] !== '') {
        const num = parseFloat(obsForm[fieldKey]);
        newObs[fieldKey] = isNaN(num) ? obsForm[fieldKey] : num;
      }
    });

    // Normalize observation to category-aware fields
    newObs = normalizeObservation(newObs, activeCategory);

    // ensure weedDetails present for herbicide
    if (primaryObsField === 'weedCover' && (!newObs.weedDetails || newObs.weedDetails.length === 0)) {
      newObs.weedDetails = [{ species: 'Total', cover: newObs.weedCover || 0, status: '', notes: obsForm.notes }];
    } else {
      newObs.weedDetails = newObs.weedDetails || obsForm.weedDetails || [];
    }

    // Attach bulk observation photos
    if (Array.isArray(obsForm.photos) && obsForm.photos.length > 0) {
      newObs.photos = obsForm.photos;
      if (!newObs.photoUrl && obsForm.photos[0]?.url) {
        newObs.photoUrl = obsForm.photos[0].url;
      }
    }

    if (editingObsIdx !== null) {
      const prevObs = efficacyData[editingObsIdx];
      catConfig.observationFields?.forEach(f => {
        if (newObs[f.key] !== prevObs[f.key]) {
          newObs[`_manual_${f.key}`] = true;
        } else if (prevObs[`_manual_${f.key}`]) {
          newObs[`_manual_${f.key}`] = true;
        }
      });
      if (prevObs.source === 'AI') {
        newObs.source = 'AI';
        newObs.verified = true;
        if (prevObs.aiConfidence) newObs.aiConfidence = prevObs.aiConfidence;
        if (prevObs.photoUrl) newObs.photoUrl = prevObs.photoUrl;
      }
      efficacyData[editingObsIdx] = newObs;
    }
    else {
      // Task 57: Baseline check — warn if first post-spray obs added with no baseline
      const daaNum = Number(obsForm.daa);
      const hasBaseline = efficacyData.some(o => Number(o.daa) === 0);
      if (daaNum > 0 && !hasBaseline && editingObsIdx === null) {
        // Store pending obs and show warning dialog instead of saving immediately
        setPendingObsSave({ newObs, efficacyData, activeTrial });
        setBaselineWarningOpen(true);
        return;
      }
      efficacyData.push(newObs);
    }
    efficacyData.sort((a, b) => a.daa - b.daa);

    const newResult = calculateResultRating(efficacyData, activeTrial.IsControl || false, activeCategory, activeTrial);

    // Synchronize observation photos into the trial's PhotoURLs collection
    let photosList = safeJsonParse(activeTrial.PhotoURLs, []);
    if (Array.isArray(obsForm.photos) && obsForm.photos.length > 0) {
      obsForm.photos.forEach(p => {
        const pUrl = typeof p === 'string' ? p : (p.url || p.fileData);
        if (pUrl && !photosList.some(existing => (typeof existing === 'string' ? existing : (existing.url || existing.fileData)) === pUrl)) {
          photosList.push({
            fileData: pUrl,
            url: pUrl,
            date: formatPhotoDate(new Date().toISOString()),
            daa: Number(obsForm.daa) || null,
            label: `DAA ${obsForm.daa ?? '?'} Observation Photo`,
            tag: `Observation DAA ${obsForm.daa ?? '?'}`
          });
        }
      });
    }

    const updated = {
      ...activeTrial,
      EfficacyDataJSON: JSON.stringify(efficacyData),
      PhotoURLs: JSON.stringify(photosList),
      Result: newResult
    };

    updateState({ trials: getAppState().trials.map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    setIsObsModalOpen(false);
    if (activeTrial) {
      localStorage.removeItem(`obs_draft_${activeTrial.ID}`);
    }
    try {
      await updateTrial({ ID: updated.ID, EfficacyDataJSON: updated.EfficacyDataJSON, PhotoURLs: updated.PhotoURLs, Result: updated.Result }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Observation saved', type: 'success' } }));
    } catch (err) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to save observation', type: 'error' } }));
    }
  };

  const handleSaveQuickEdit = async (e) => {
    e.preventDefault();
    if (!activeTrial || !quickEditObs) return;
    
    const efficacyData = validateEfficacyData(safeJsonParse(activeTrial.EfficacyDataJSON, []), activeCategory, true);
    const obs = efficacyData[quickEditObs.obsIdx];
    if (!obs) return;
    
    const val = quickEditObs.value;
    obs[quickEditObs.fieldKey] = (val === '' || val === undefined || val === null) ? null : Number(val);
    obs[`_manual_${quickEditObs.fieldKey}`] = true;
    if (obs.source === 'AI') {
      obs.verified = true;
    }
    
    // Real-time calculation of Root-to-Shoot Ratio if applicable
    if (quickEditObs.fieldKey === 'rootBiomass' || quickEditObs.fieldKey === 'shootBiomass') {
      const rb = parseFloat(obs.rootBiomass);
      const sb = parseFloat(obs.shootBiomass);
      if (!isNaN(rb) && !isNaN(sb) && sb > 0) {
        obs.rootToShootRatio = parseFloat((rb / sb).toFixed(3));
      }
    }
    
    efficacyData[quickEditObs.obsIdx] = obs;
    efficacyData.sort((a, b) => a.daa - b.daa);
    
    const newResult = calculateResultRating(efficacyData, activeTrial.IsControl || false, activeCategory, activeTrial);
    
    const updated = {
      ...activeTrial,
      EfficacyDataJSON: JSON.stringify(efficacyData),
      Result: newResult
    };
    
    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    setQuickEditObs(null);
    
    try {
      await updateTrial({ ID: updated.ID, EfficacyDataJSON: updated.EfficacyDataJSON, Result: updated.Result }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `${quickEditObs.label} saved successfully!`, type: 'success' } }));
    } catch (err) {
      console.error(err);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to save parameter', type: 'error' } }));
    }
  };

  // Task 57: Helper to finalize observation save after baseline warning "Proceed"
  const finalizePendingObsSave = async () => {
    if (!pendingObsSave) return;
    const { newObs, efficacyData, activeTrial: trial } = pendingObsSave;
    efficacyData.push(newObs);
    efficacyData.sort((a, b) => a.daa - b.daa);
    const newResult = calculateResultRating(efficacyData, trial.IsControl || false, activeCategory, trial);
    const updated = {
      ...trial,
      EfficacyDataJSON: JSON.stringify(efficacyData),
      Result: newResult
    };
    updateState({ trials: getAppState().trials.map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    setBaselineWarningOpen(false);
    setPendingObsSave(null);
    setIsObsModalOpen(false);
    if (trial) {
      localStorage.removeItem(`obs_draft_${trial.ID}`);
    }
    try {
      await updateTrial({ ID: updated.ID, EfficacyDataJSON: updated.EfficacyDataJSON, Result: updated.Result }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Observation saved', type: 'success' } }));
    } catch (err) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to save observation', type: 'error' } }));
    }
  };

  // --- Applications Log Logic ---
  const handleOpenAppModal = (app = null, idx = null) => {
    const currentTrial = detailTrial || activeTrial;
    const cat = currentTrial?.Category || activeCategory;
    const defaultType = cat === 'nutrition' ? 'fertilizer'
      : cat === 'fungicide' ? 'fungicide'
      : cat === 'pesticide' ? 'pesticide'
      : cat === 'biostimulant' ? 'biostimulant'
      : 'fertilizer';

    if (app) {
      setEditingAppIdx(idx);
      setAppForm({
        code: app.code || '',
        inputType: app.inputType || defaultType,
        productName: app.productName || currentTrial?.FormulationName || '',
        activeIngredient: app.activeIngredient || '',
        date: app.date || toDatetimeLocal(new Date()),
        dosage: app.dosage || currentTrial?.Dosage || '',
        dosageUnit: app.dosageUnit || 'L/ha',
        cropStage: app.cropStage || '',
        targetStage: app.targetStage || '',
        method: app.method || 'Foliar Spray',
        targetPurpose: app.targetPurpose || '',
        operator: app.operator || '',
        appliedScope: app.appliedScope || 'Plot-level',
        temp: app.temp || '',
        humidity: app.humidity || '',
        windspeed: app.windspeed || '',
        rain: app.rain || 'No',
        notes: app.notes || '',
        adjuvant: app.adjuvant || '',
        tankMix: app.tankMix || '',
      });
    } else {
      setEditingAppIdx(null);
      // Auto-sequence application code/name: App A, App B, App C...
      const currentApps = safeJsonParse(currentTrial?.ApplicationLogJSON, []);
      const nextLetter = String.fromCharCode(65 + currentApps.length); // A, B, C...
      setAppForm({
        code: `App ${nextLetter}`,
        inputType: defaultType,
        productName: currentTrial?.FormulationName || '',
        activeIngredient: '',
        date: toDatetimeLocal(new Date()),
        dosage: currentTrial?.Dosage || '',
        dosageUnit: 'L/ha',
        cropStage: '',
        targetStage: '',
        method: 'Foliar Spray',
        targetPurpose: '',
        operator: '',
        appliedScope: 'Plot-level',
        temp: '',
        humidity: '',
        windspeed: '',
        rain: 'No',
        notes: '',
        adjuvant: '',
        tankMix: '',
      });
    }
    setIsAppModalOpen(true);
  };

  const handleSaveApp = async (e) => {
    e.preventDefault();
    const currentTrial = detailTrial || activeTrial;
    if (!currentTrial) return;

    const currentApps = safeJsonParse(currentTrial.ApplicationLogJSON, []);
    const newApp = normalizeApplicationItem({ ...appForm });

    if (editingAppIdx !== null) {
      currentApps[editingAppIdx] = newApp;
    } else {
      currentApps.push(newApp);
    }
    currentApps.sort((a, b) => new Date(a.date) - new Date(b.date));

    const updated = {
      ...currentTrial,
      ApplicationLogJSON: JSON.stringify(currentApps)
    };

    updateState({ trials: getAppState().trials.map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    setIsAppModalOpen(false);

    try {
      await updateTrial({ ID: updated.ID, ApplicationLogJSON: updated.ApplicationLogJSON }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Application saved successfully', type: 'success' } }));
    } catch (err) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to save application', type: 'error' } }));
    }
  };

  const handleDeleteApp = async (idx) => {
    const currentTrial = detailTrial || activeTrial;
    if (!currentTrial || !window.confirm('Delete this application entry? This cannot be undone.')) return;

    const currentApps = safeJsonParse(currentTrial.ApplicationLogJSON, []);
    currentApps.splice(idx, 1);

    const updated = {
      ...currentTrial,
      ApplicationLogJSON: JSON.stringify(currentApps)
    };

    updateState({ trials: getAppState().trials.map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);

    try {
      await updateTrial({ ID: updated.ID, ApplicationLogJSON: updated.ApplicationLogJSON }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Application deleted', type: 'success' } }));
    } catch (err) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to delete application', type: 'error' } }));
    }
  };

  const handleFetchAppWeather = async () => {
    const lat = activeTrial.Lat;
    const lon = activeTrial.Lon;
    const dateStr = appForm.date;

    if (!lat || !lon) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Trial location coordinates (GPS) are missing.', type: 'warning' } }));
      return;
    }

    setIsFetchingAppWeather(true);
    try {
      const weather = await fetchWeather(lat, lon, dateStr, getAppState);
      if (weather) {
        setAppForm(prev => ({
          ...prev,
          temp: weather.temp !== undefined ? String(weather.temp) : prev.temp,
          humidity: weather.humidity !== undefined ? String(weather.humidity) : prev.humidity,
          windspeed: weather.windspeed !== undefined ? String(weather.windspeed) : prev.windspeed,
          rain: weather.rain !== undefined ? String(weather.rain) : prev.rain,
          dewPoint: weather.dewPoint !== undefined ? String(weather.dewPoint) : prev.dewPoint,
          cloudCover: weather.cloudCover !== undefined ? String(weather.cloudCover) : prev.cloudCover,
          sunlight: weather.sunlight !== undefined ? String(weather.sunlight) : prev.sunlight,
        }));
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Weather data fetched successfully!', type: 'success' } }));
      }
    } catch (e) {
      console.error(e);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to fetch weather data.', type: 'error' } }));
    } finally {
      setIsFetchingAppWeather(false);
    }
  };

  const getObservedWeedsList = (efficacyData) => {
    const species = new Set();
    const targetLabel = catConfig.targetLabel;
    efficacyData.forEach(obs => {
      (obs.weedDetails || []).forEach(wd => {
        if (wd.species && wd.species !== `No ${targetLabel.toLowerCase()}s detected` && wd.species !== 'No weeds detected') {
          species.add(wd.species);
        }
      });
    });
    return species.size > 0 ? Array.from(species).join(', ') : `No ${targetLabel.toLowerCase()}s detected`;
  };

  const handleDeleteObs = async (idx) => {
    if (!activeTrial || !window.confirm('Delete this observation?')) return;
    const efficacyData = validateEfficacyData(safeJsonParse(activeTrial.EfficacyDataJSON, []), activeCategory, true);
    efficacyData.splice(idx, 1);

    const resultRating = calculateResultRating(efficacyData, activeTrial?.IsControl === true || activeTrial?.IsControl === 'true', activeCategory, activeTrial);
    const observedWeeds = getObservedWeedsList(efficacyData);

    const targetField = catConfig.targetField || 'WeedSpecies';
    const updated = { 
      ...activeTrial, 
      EfficacyDataJSON: JSON.stringify(efficacyData),
      Result: resultRating,
      WeedSpecies: observedWeeds,
      [targetField]: observedWeeds,
      AISummariesJSON: '{}'
    };
    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    setAiSummary('');
    try { 
      await updateTrial({ 
        ID: updated.ID, 
        EfficacyDataJSON: updated.EfficacyDataJSON, 
        Result: updated.Result,
        WeedSpecies: updated.WeedSpecies,
        [targetField]: updated[targetField],
        AISummariesJSON: '{}' 
      }, getAppState); 
    } catch (e) {}
  };

  const handleAutoReconcileTimeline = async () => {
    const trialToReconcile = detailTrial || activeTrial;
    if (!trialToReconcile) return;
    const category = trialToReconcile.Category || activeCategory;
    const rawEfficacy = safeJsonParse(trialToReconcile.EfficacyDataJSON, []);
    const reconciled = validateEfficacyData(rawEfficacy, category, true);

    const isControl = trialToReconcile.IsControl === true || trialToReconcile.IsControl === 'true';
    const resultRating = calculateResultRating(reconciled, isControl, category, trialToReconcile);
    const observedTargets = getObservedWeedsList(reconciled);
    const tCatConf = getCategoryConfig(category);
    const targetField = tCatConf.targetField || 'WeedSpecies';

    const updated = {
      ...trialToReconcile,
      EfficacyDataJSON: JSON.stringify(reconciled),
      Result: resultRating,
      ...(category === 'herbicide' ? { WeedSpecies: observedTargets } : {}),
      [targetField]: observedTargets
    };

    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    if (activeTrial && activeTrial.ID === updated.ID) setActiveTrial(updated);

    try {
      await updateTrial({
        ID: updated.ID,
        EfficacyDataJSON: updated.EfficacyDataJSON,
        Result: updated.Result,
        ...(category === 'herbicide' ? { WeedSpecies: updated.WeedSpecies } : {}),
        [targetField]: updated[targetField]
      }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI Reconciled: observation timeline & ratings automatically synchronized with field evidence!', type: 'success' } }));
    } catch (e) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to save reconciled data.', type: 'error' } }));
    }
  };

  // ── DETAIL TRIAL DERIVATIONS ──────────────────────────────────────
  const detailEfficacy = detailTrial ? validateEfficacyData(safeJsonParse(detailTrial.EfficacyDataJSON, []), activeCategory, true) : [];
  const detailPhotos = detailTrial ? safeJsonParse(detailTrial.PhotoURLs, []).filter(p => !p.deleted) : [];
  const detailIsCompleted = detailTrial?.IsCompleted === true || detailTrial?.IsCompleted === 'true';

  // Calculate cumulative harvest totals from an array of pickings
  const calculateHarvestTotals = useCallback((pickingsList = []) => {
    return calcHarvestTotalsScientific(pickingsList);
  }, []);

  useEffect(() => {
    if (detailTrial) {
      const data = safeJsonParse(detailTrial.HarvestDataJSON, {});
      let pickings = Array.isArray(data.pickings) ? [...data.pickings] : [];
      // Upgrade legacy single harvest into Picking 1 if no pickings array exists yet
      if (pickings.length === 0 && (data.harvestDate || data.actualMarketableWeight || data.actualFruitCount)) {
        pickings = [{
          id: 'p_legacy_1',
          pickingNumber: 1,
          harvestDate: data.harvestDate ?? '',
          actualMarketableWeight: data.actualMarketableWeight ?? '',
          actualUnmarketableWeight: data.actualUnmarketableWeight ?? '',
          actualFruitCount: data.actualFruitCount ?? '',
          yieldUnit: data.yieldUnit || 'g/plant',
          plotAreaM2: data.plotAreaM2 || (detailTrial.PlotSize ? parseFloat(detailTrial.PlotSize) : ''),
          moisturePct: data.moisturePct ?? '',
          brixScore: data.brixScore ?? '',
          cullReason: data.cullReason || '',
          notes: data.notes ?? '',
          photos: data.photos ?? []
        }];
      }
      const totals = calcHarvestTotalsScientific(pickings);
      setHarvestForm({
        pickings,
        actualFruitCount: totals.actualFruitCount !== '' ? totals.actualFruitCount : (data.actualFruitCount ?? ''),
        actualMarketableWeight: totals.actualMarketableWeight !== '' ? totals.actualMarketableWeight : (data.actualMarketableWeight ?? ''),
        actualUnmarketableWeight: totals.actualUnmarketableWeight !== '' ? totals.actualUnmarketableWeight : (data.actualUnmarketableWeight ?? ''),
        yieldUnit: data.yieldUnit || totals.yieldUnit || 'g/plant',
        plotAreaM2: data.plotAreaM2 || totals.plotAreaM2 || (detailTrial.PlotSize ? parseFloat(detailTrial.PlotSize) : ''),
        harvestDate: totals.harvestDate || (data.harvestDate ?? ''),
        notes: data.notes ?? '',
        photos: data.photos ?? []
      });
    }
  }, [detailTrial]);

  // Picking CRUD Handlers
  const handleOpenPickingModal = (picking = null, idx = null) => {
    const defaultUnit = harvestForm.yieldUnit || 'g/plant';
    const defaultArea = harvestForm.plotAreaM2 || (detailTrial?.PlotSize ? parseFloat(detailTrial.PlotSize) : '');
    if (picking && idx !== null) {
      setEditingPickingIdx(idx);
      setPickingForm({
        pickingNumber: picking.pickingNumber || (idx + 1),
        harvestDate: picking.harvestDate || '',
        actualMarketableWeight: picking.actualMarketableWeight ?? picking.marketableWeight ?? '',
        actualUnmarketableWeight: picking.actualUnmarketableWeight ?? picking.unmarketableWeight ?? '',
        actualFruitCount: picking.actualFruitCount ?? picking.fruitCount ?? '',
        yieldUnit: picking.yieldUnit || defaultUnit,
        plotAreaM2: picking.plotAreaM2 ?? defaultArea,
        moisturePct: picking.moisturePct ?? '',
        brixScore: picking.brixScore ?? '',
        cullReason: picking.cullReason || '',
        cropStage: picking.cropStage || '',
        notes: picking.notes ?? '',
        photos: picking.photos ?? []
      });
    } else {
      setEditingPickingIdx(null);
      const nextNum = (harvestForm.pickings || []).length + 1;
      setPickingForm({
        pickingNumber: nextNum,
        harvestDate: new Date().toISOString().split('T')[0],
        actualMarketableWeight: '',
        actualUnmarketableWeight: '',
        actualFruitCount: '',
        yieldUnit: defaultUnit,
        plotAreaM2: defaultArea,
        moisturePct: '',
        brixScore: '',
        cullReason: '',
        cropStage: '',
        notes: '',
        photos: []
      });
    }
    setIsPickingModalOpen(true);
  };

  const handleSavePicking = async (e) => {
    e.preventDefault();
    const currentTrial = detailTrial || activeTrial;
    if (!currentTrial) return;

    const currentPickings = [...(harvestForm.pickings || [])];
    const newPicking = normalizePickingItem({
      ...pickingForm,
      id: editingPickingIdx !== null ? currentPickings[editingPickingIdx]?.id || `p_${Date.now()}` : `p_${Date.now()}`,
      pickingNumber: Number(pickingForm.pickingNumber) || (editingPickingIdx !== null ? editingPickingIdx + 1 : currentPickings.length + 1),
    });

    if (editingPickingIdx !== null) {
      currentPickings[editingPickingIdx] = newPicking;
    } else {
      currentPickings.push(newPicking);
    }
    currentPickings.sort((a, b) => (a.pickingNumber - b.pickingNumber) || (new Date(a.harvestDate) - new Date(b.harvestDate)));

    const totals = calcHarvestTotalsScientific(currentPickings);
    const updatedForm = {
      ...harvestForm,
      ...totals,
      yieldUnit: newPicking.yieldUnit || harvestForm.yieldUnit || 'g/plant',
      plotAreaM2: newPicking.plotAreaM2 || harvestForm.plotAreaM2 || '',
      pickings: currentPickings
    };

    setHarvestForm(updatedForm);
    setIsPickingModalOpen(false);

    const updatedTrial = {
      ...currentTrial,
      HarvestDataJSON: JSON.stringify(updatedForm),
      YieldValue: totals.actualMarketableWeight !== '' ? totals.actualMarketableWeight : totals.totalWeight,
      YieldUnit: updatedForm.yieldUnit
    };

    updateState({ trials: getAppState().trials.map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
    setActiveTrial(updatedTrial);

    try {
      await updateTrial({
        ID: updatedTrial.ID,
        HarvestDataJSON: updatedTrial.HarvestDataJSON,
        YieldValue: updatedTrial.YieldValue,
        YieldUnit: updatedTrial.YieldUnit
      }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Harvest Picking #${newPicking.pickingNumber} saved!`, type: 'success' } }));
    } catch (err) {
      console.error(err);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to save harvest picking', type: 'error' } }));
    }
  };

  const handleDeletePicking = async (idx) => {
    const currentTrial = detailTrial || activeTrial;
    if (!currentTrial || !window.confirm('Delete this harvest picking entry?')) return;

    const currentPickings = (harvestForm.pickings || []).filter((_, i) => i !== idx);
    const totals = calculateHarvestTotals(currentPickings);
    const updatedForm = {
      ...harvestForm,
      ...totals,
      pickings: currentPickings
    };

    setHarvestForm(updatedForm);

    const updatedTrial = {
      ...currentTrial,
      HarvestDataJSON: JSON.stringify(updatedForm)
    };

    updateState({ trials: getAppState().trials.map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
    setActiveTrial(updatedTrial);

    try {
      await updateTrial({ ID: updatedTrial.ID, HarvestDataJSON: updatedTrial.HarvestDataJSON }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Harvest picking deleted', type: 'success' } }));
    } catch (err) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to delete harvest picking', type: 'error' } }));
    }
  };

  // Helper for statistics
  const interpretCV = useCallback((cv) => {
    if (!isFinite(cv)) return '';
    if (cv <= 10) return 'Excellent';
    if (cv <= 20) return 'Good';
    if (cv <= 30) return 'Acceptable';
    return 'Poor';
  }, []);

  const calcStats = useCallback(async () => {
    if (isViewer) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot calculate statistics.', type: 'error' } }));
      return;
    }
    if (!detailTrial) return;
    const efficacy = validateEfficacyData(safeJsonParse(detailTrial.EfficacyDataJSON, []), activeCategory);
    if (efficacy.length < 2) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Need at least 2 observations to calculate statistics', type: 'error' } }));
      return;
    }
    const sorted = [...efficacy].sort((a, b) => (a.daa ?? 0) - (b.daa ?? 0));
    const baseline = sorted[0];
    const primaryObsField = getPrimaryObservationField(activeCategory);
    const rawBaseVal = getObservationPrimaryValue(activeCategory, baseline);
    const baseVal = (rawBaseVal !== null && rawBaseVal !== undefined && !isNaN(Number(rawBaseVal))) ? Number(rawBaseVal) : 100;
    const wceRows = sorted.map(obs => {
      const rawVal = getObservationPrimaryValue(activeCategory, obs);
      const val = (rawVal !== null && rawVal !== undefined && !isNaN(Number(rawVal))) ? Number(rawVal) : 0;
      const wce = Number(obs.daa) === Number(baseline?.daa) ? null : calculateEfficacy(activeCategory, val, baseVal);
      let rating = 'Baseline';
      if (wce !== null) {
        if (activeCategory === 'nutrition' || activeCategory === 'biostimulant') {
          rating = wce >= 15 ? 'Excellent' : wce >= 8 ? 'Good' : wce >= 3 ? 'Fair' : 'Poor';
        } else {
          rating = wce >= 85 ? 'Excellent' : wce >= 70 ? 'Good' : wce >= 50 ? 'Fair' : 'Poor';
        }
      }
      const targetField = catConfig.targetField || 'WeedSpecies';
      const sp = (obs.weedDetails || []).map(w => w.species).filter(Boolean).join(', ') || (detailTrial[targetField] || 'Mixed');
      return { species: sp, initialCover: baseVal.toFixed(1), finalCover: val.toFixed(1), wce: wce !== null ? parseFloat(wce.toFixed(1)) : null, controlRating: rating, daa: obs.daa };
    });

    // Run ANOVA or appropriate Design calculations
    const trtGroups = {};
    const repGroups = {};
    const values = [];

    efficacy.forEach(obs => {
      const rawObsVal = getObservationPrimaryValue(activeCategory, obs);
      const val = rawObsVal !== null && rawObsVal !== undefined ? parseFloat(rawObsVal) : NaN;
      const trt = parseInt(obs.treatmentNumber || obs.treatment || 1);
      const rep = parseInt(obs.replication || obs.rep || 1);
      if (!isNaN(val)) {
        values.push(val);
        if (!trtGroups[trt]) trtGroups[trt] = [];
        trtGroups[trt].push(val);
        if (!repGroups[rep]) repGroups[rep] = [];
        repGroups[rep].push(val);
      }
    });

    const N = values.length;
    const t = Object.keys(trtGroups).length;
    const b = Object.keys(repGroups).length;

    const trialDesign = detailTrial.TrialDesign || 'RCBD';
    const isSupportedAnova = trialDesign === 'RCBD' || trialDesign === 'CRD';

    let anovaResults = null;
    let lsdResults = null;

    if (!isSupportedAnova) {
      // Return informational message/warnings for unsupported design analyses
      anovaResults = {
        isDescriptiveOnly: true,
        designWarning: true,
        message: `Significance testing (ANOVA/LSD) for design "${trialDesign}" is not supported locally. Statistics are limited to descriptive metrics.`,
        n: values.length,
        mean: values.length ? parseFloat((values.reduce((a,b)=>a+b,0)/values.length).toFixed(2)) : 0,
        stdDev: 0,
        cv: 0,
        min: values.length ? Math.min(...values) : 0,
        max: values.length ? Math.max(...values) : 0
      };
    } else if (N >= 4 && t >= 2 && b >= 2) {
      const grandMean = values.reduce((a, b) => a + b, 0) / N;
      let ssTotal = 0;
      values.forEach(y => { ssTotal += Math.pow(y - grandMean, 2); });

      let ssTreat = 0;
      Object.keys(trtGroups).forEach(trt => {
        const trtVals = trtGroups[trt];
        const trtMean = trtVals.reduce((a, b) => a + b, 0) / trtVals.length;
        ssTreat += trtVals.length * Math.pow(trtMean - grandMean, 2);
      });

      let ssBlock = 0;
      Object.keys(repGroups).forEach(rep => {
        const repVals = repGroups[rep];
        const repMean = repVals.reduce((a, b) => a + b, 0) / repVals.length;
        ssBlock += repVals.length * Math.pow(repMean - grandMean, 2);
      });

      // Adjust analysis based on design (CRD has no blocking term)
      const ssError = trialDesign === 'CRD' ? Math.max(0, ssTotal - ssTreat) : Math.max(0, ssTotal - ssTreat - ssBlock);
      const dfTreat = t - 1;
      const dfBlock = trialDesign === 'CRD' ? 0 : b - 1;
      const dfError = trialDesign === 'CRD' ? N - t : dfTreat * dfBlock;
      const dfTotal = N - 1;

      const msTreat = ssTreat / dfTreat;
      const msBlock = dfBlock > 0 ? ssBlock / dfBlock : 0;
      const msError = dfError > 0 ? ssError / dfError : 0;

      const fVal = msError > 0 ? msTreat / msError : 0;
      const fBlock = (msError > 0 && trialDesign === 'RCBD') ? msBlock / msError : 0;

      const pVal = (msError > 0 && typeof jStat !== 'undefined') ? 1 - jStat.centralF.cdf(fVal, dfTreat, dfError) : 1;
      const pBlock = (msError > 0 && trialDesign === 'RCBD' && typeof jStat !== 'undefined') ? 1 - jStat.centralF.cdf(fBlock, dfBlock, dfError) : 1;

      const cVals = trtGroups[1] || [];
      const tVals = trtGroups[2] || [];
      const cMean = cVals.length ? cVals.reduce((a, b) => a + b, 0) / cVals.length : 0;
      const tMean = tVals.length ? tVals.reduce((a, b) => a + b, 0) / tVals.length : 0;

      const tValCrit = (dfError > 0 && typeof jStat !== 'undefined') ? jStat.studentt.inv(1 - (0.05 / 2), dfError) : 2.05;
      const lsd = tValCrit * Math.sqrt((2 * msError) / b);
      const sem = Math.sqrt(msError / b);
      const cv = grandMean > 0 ? (Math.sqrt(msError) / grandMean) * 100 : 0;

      const diff = Math.abs(tMean - cMean);
      let control_group = 'a';
      let treatment_group = 'a';
      if (diff > lsd) {
        if (tMean > cMean) {
          control_group = 'b';
          treatment_group = 'a';
        } else {
          control_group = 'a';
          treatment_group = 'b';
        }
      }

      anovaResults = {
        trialDesign,
        anovaTable: {
          treatment: { source: 'Treatment', df: dfTreat, ss: parseFloat(ssTreat.toFixed(2)), ms: parseFloat(msTreat.toFixed(2)), f: parseFloat(fVal.toFixed(2)), p: parseFloat(pVal.toFixed(4)), sig: pVal < 0.01 ? '**' : pVal < 0.05 ? '*' : 'ns' },
          ...(trialDesign === 'RCBD' ? {
            block: { source: 'Replications (Block)', df: dfBlock, ss: parseFloat(ssBlock.toFixed(2)), ms: parseFloat(msBlock.toFixed(2)), f: parseFloat(fBlock.toFixed(2)), p: parseFloat(pBlock.toFixed(4)), sig: pBlock < 0.01 ? '**' : pBlock < 0.05 ? '*' : 'ns' }
          } : {}),
          error: { source: 'Error', df: dfError, ss: parseFloat(ssError.toFixed(2)), ms: parseFloat(msError.toFixed(2)), f: null, p: null, sig: '' },
          total: { source: 'Total', df: dfTotal, ss: parseFloat(ssTotal.toFixed(2)), ms: null, f: null, p: null, sig: '' }
        },
        diagnostics: {
          cv: parseFloat(cv.toFixed(2)),
          r_squared: parseFloat((1 - (ssError / (ssTotal || 1))).toFixed(4)),
          sem: parseFloat(sem.toFixed(4)),
          lsd: parseFloat(lsd.toFixed(4))
        }
      };

      lsdResults = {
        alpha: 0.05,
        lsd: parseFloat(lsd.toFixed(4)),
        groupings: [
          { name: 'Control (Trt 1)', mean: cMean, grouping: control_group },
          { name: 'Treated (Trt 2)', mean: tMean, grouping: treatment_group }
        ]
      };
    } else {
      // Fallback descriptive statistics for single-replicate / trend observations
      const wces = wceRows.map(r => r.wce).filter(v => v !== null);
      const meanWce = wces.length ? wces.reduce((s, v) => s + v, 0) / wces.length : 0;
      const nVal = wces.length;
      let stdDev = 0;
      let cv = 0;
      if (nVal > 1) {
        const squaredDiffs = wces.map(v => Math.pow(v - meanWce, 2));
        const variance = squaredDiffs.reduce((s, v) => s + v, 0) / (nVal - 1);
        stdDev = Math.sqrt(variance);
        cv = meanWce > 0 ? (stdDev / meanWce) * 100 : 0;
      }
      anovaResults = {
        isDescriptiveOnly: true,
        n: nVal,
        mean: parseFloat(meanWce.toFixed(2)),
        stdDev: parseFloat(stdDev.toFixed(2)),
        cv: parseFloat(cv.toFixed(2)),
        min: wces.length ? parseFloat(Math.min(...wces).toFixed(2)) : 0,
        max: wces.length ? parseFloat(Math.max(...wces).toFixed(2)) : 0,
      };
    }

    const result = {
      wce: wceRows,
      anovaResults,
      lsdResults,
      calculatedAt: new Date().toISOString()
    };
    const updated = { ...detailTrial, StatisticsJSON: JSON.stringify(result) };
    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    try { await updateTrial({ ID: updated.ID, StatisticsJSON: updated.StatisticsJSON }, getAppState); } catch(e) {}
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Statistics calculated', type: 'success' } }));
  }, [detailTrial, updateState, trials, getAppState, activeCategory, catConfig]);

  // Stats data parsing
  const statsData = useMemo(() => {
    const stats = detailTrial?.StatisticsJSON ? (() => { try { return JSON.parse(detailTrial.StatisticsJSON); } catch(e) { return null; } })() : null;
    const hasStats = stats && (stats.wce || stats.anovaResults);
    const renderWces = (stats?.wce || []).map(r => r.wce).filter(v => v !== null && isFinite(v));
    const renderMeanWce = renderWces.length ? renderWces.reduce((s, v) => s + v, 0) / renderWces.length : 0;
    return { stats, hasStats, renderWces, renderMeanWce };
  }, [detailTrial]);

  // ── PHOTOS ────────────────────────────────────────────────────────
  const openCropperFor = (dataUrl, callback) => {
    setCropSource(dataUrl);
    cropCallbackRef.current = callback;
    setCropperOpen(true);
  };

  const handleCropComplete = async (croppedUrl) => {
    setCropperOpen(false);
    setCropSource(null);
    if (cropCallbackRef.current) {
      let finalUrl = croppedUrl;
      try {
        finalUrl = await compressImage(croppedUrl);
      } catch (err) {
        console.warn('[Trials] Crop compression failed:', err);
      }
      cropCallbackRef.current(finalUrl);
      cropCallbackRef.current = null;
    }
  };

  const saveAndAnalyzePhoto = async (dataUrl, photoDateStr, targetTrialOverride = null, photoTag = 'Whole Canopy') => {
    const targetTrial = targetTrialOverride || activeTrial;
    if (!targetTrial) return;
    
    try {
      dataUrl = await compressImage(dataUrl);
    } catch (compressErr) {
      console.warn('[Trials] Non-critical image compression failed:', compressErr);
    }

    setAiGenRunning(dataUrl || true);

    const photoDate = formatPhotoDate(photoDateStr || new Date().toISOString());
    const safeTag = String(photoTag || 'Whole Canopy')
      .replace(/[^a-zA-Z0-9\(\)\s\-_]/g, '')
      .replace(/\s+/g, '_');
    let daaVal = 0;
    if (targetTrial.Date && photoDateStr) {
      try {
        const diff = new Date(photoDateStr) - new Date(targetTrial.Date);
        if (!isNaN(diff)) {
          daaVal = Math.max(0, Math.round(diff / 86400000));
        }
      } catch (e) {
        console.warn('Failed to calculate DAA for filename:', e);
      }
    }
    const fileName = `photo_${targetTrial.ID}_${safeTag}_DAA-${daaVal}_${Date.now()}.jpg`;
    const tempId = `local_${Date.now()}`;

    // Build Drive folder path — same convention as HTML app:
    // Standard trial (no ProjectID): ['Ungrouped Projects', 'FormulationName (date)']
    // RCBD trial (has ProjectID):    ['ProjectName', 'FormulationName (date)']
    const project = targetTrial.ProjectID
      ? (state.projects || []).find(p => p.ID === targetTrial.ProjectID)
      : null;
    const projectName = project ? project.Name : 'Ungrouped Projects';
    const dosageSuffix = targetTrial.Dosage ? ` (${targetTrial.Dosage})` : '';
    const idSuffix = targetTrial.ID ? ` - ${String(targetTrial.ID).slice(-5)}` : '';
    const trialNameWithDate = `${targetTrial.FormulationName || 'Unknown Formulation'}${dosageSuffix} (${targetTrial.Date ? targetTrial.Date.split('T')[0] : photoDate})${idSuffix}`.trim();
    
    const rawCategory = targetTrial.Category || project?.Category || state?.activeCategory || 'herbicide';
    const categoryLower = String(rawCategory).trim().toLowerCase();
    const categoryName = categoryLower === 'herbicide' ? 'Herbicide' :
                         categoryLower === 'fungicide' ? 'Fungicide' :
                         categoryLower === 'pesticide' ? 'Pesticide' :
                         categoryLower === 'nutrition' ? 'Nutrition' :
                         categoryLower === 'biostimulant' ? 'Biostimulant' :
                         categoryLower.charAt(0).toUpperCase() + categoryLower.slice(1);

    const userName = String(
      state?.auth?.user?.Name || 
      state?.auth?.user?.Username || 
      state?.auth?.Name || 
      state?.auth?.Username || 
      targetTrial.InvestigatorName || 
      'Default User'
    ).trim() || 'Default User';

    const folderPath = [categoryName, userName, projectName, trialNameWithDate];

    // Build per-photo tag fields from observation context (Requirements 2.1, 2.2, 2.4, 2.5)
    let photoTagFields;
    if (isObsModalOpen) {
      const efficacyData = safeJsonParse(targetTrial.EfficacyDataJSON, []);
      const obsIdx = editingObsIdx != null && editingObsIdx >= 0 ? editingObsIdx : (efficacyData.length > 0 ? efficacyData.length - 1 : null);
      photoTagFields = {
        treatment: targetTrial?.FormulationName ?? null,
        daa: parseInt(obsForm?.daa) || null,
        plotNumber: targetTrial?.PlotNumber ?? null,
        observationId: obsIdx != null ? obsIdx : null,
        direction: null,
      };
    } else {
      photoTagFields = {
        treatment: null,
        daa: null,
        plotNumber: null,
        observationId: null,
        direction: null,
      };
    }

    // Optimistically add a placeholder with tempId so the photo appears immediately
    const photoEntry = { tempId, fileData: dataUrl, date: photoDate, label: cameraMode === 'weed' ? 'Weed Photo' : 'Field Observation', tag: photoTag, identifications: [], aiStatus: 'pending', ...photoTagFields };
    const currentLiveTrial = getAppState().trials.find(t => t.ID === targetTrial.ID) || targetTrial;
    const photosOptimistic = [...safeJsonParse(currentLiveTrial.PhotoURLs, []), photoEntry];
    const optimisticTrial = { ...currentLiveTrial, PhotoURLs: JSON.stringify(photosOptimistic) };
    updateState({ trials: getAppState().trials.map(t => t.ID === optimisticTrial.ID ? optimisticTrial : t) });
    if (activeTrial?.ID === targetTrial.ID) setActiveTrial(optimisticTrial);

    // --- OFFLINE CHECK & QUEUE ---
    if (!navigator.onLine || getAppState().isOnline === false) {
      const syncItem = {
        id: `sync_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        type: cameraMode === 'weed' ? 'weed_upload' : 'general_upload',
        status: 'pending',
        trialId: targetTrial.ID,
        timestamp: Date.now(),
        photo: {
          tempId: tempId,
          fileData: dataUrl,
          mimeType: 'image/jpeg',
          fileName: fileName,
          date: photoDate,
          label: photoEntry.label
        },
        attempts: 0
      };

      dispatch({ type: 'ADD_SYNC_ITEM', payload: syncItem });
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'App is offline. Photo queued for sync.', type: 'info' } }));
      return;
    }

    // ONLINE PATH: Temporarily show in the Sync Queue UI as uploading
    const onlineSyncItem = {
      id: `online_${tempId}`,
      action: `Upload Photo for ${targetTrial.FormulationName || 'Trial'}${dosageSuffix}`,
      status: 'uploading',
      trialId: targetTrial.ID,
      timestamp: Date.now(),
      photo: {
        tempId: tempId,
        fileName: fileName,
        label: photoEntry.label
      }
    };
    updateState({ syncQueue: [...getAppState().syncQueue, onlineSyncItem] });

    let driveUrl = null;
    let driveFileId = null;

    try {
      // 1. Upload photo to Google Drive via dataLayer (serialized to prevent Apps Script concurrency collisions)
      const uploadResult = await (_directUploadLock = _directUploadLock.catch(() => {}).then(async () => {
        return await uploadPhoto({
          trialId: targetTrial.ID,
          fileData: dataUrl,
          mimeType: 'image/jpeg',
          fileName,
          isWeed: cameraMode === 'weed',
          label: photoEntry.label,
          date: photoDate,
          folderPath,
        }, getAppState);
      }));

      if (uploadResult?._errType) {
        console.warn(`[Trials] Direct photo upload encountered ${uploadResult._errType}: ${uploadResult.message}. Auto-queuing into persistent background sync queue...`);
        const fallbackSyncItem = {
          id: `sync_${tempId}`,
          type: cameraMode === 'weed' ? 'weed_upload' : 'general_upload',
          status: 'pending',
          trialId: targetTrial.ID,
          timestamp: Date.now(),
          photo: {
            tempId: tempId,
            fileData: dataUrl,
            mimeType: 'image/jpeg',
            fileName: fileName,
            date: photoDate,
            label: photoEntry.label
          },
          attempts: 0
        };
        dispatch({ type: 'ADD_SYNC_ITEM', payload: fallbackSyncItem });
        saveSyncQueueOffline([...(getAppState().syncQueue || []), fallbackSyncItem]).catch(console.error);

        window.dispatchEvent(new CustomEvent('app:toast', { detail: {
          msg: uploadResult._errType === 'config'
            ? '⚙️ Script URL not set. Photo safely saved locally; add Script URL in Settings to sync to Drive.'
            : 'Photo saved! Queued for Google Drive upload in background.',
          type: 'info'
        }}));

        if (typeof window !== 'undefined' && typeof window.processSyncQueue === 'function') {
          setTimeout(() => window.processSyncQueue(), 500);
        }
      } else {
        driveUrl = uploadResult?.url || uploadResult?.fileUrl || null;
        driveFileId = uploadResult?.id || (driveUrl ? getDriveFileId(driveUrl) : null);
      }

      // 2. CRITICAL: Fetch the fresh latest trial from state! Do NOT use stale closure targetTrial!
      const latestTrial = getAppState().trials.find(t => t.ID === targetTrial.ID) || targetTrial;
      const currentPhotos = safeJsonParse(latestTrial.PhotoURLs, []).filter(p => p.tempId !== tempId);
      const finalEntry = driveUrl
        ? { url: driveUrl, driveId: driveFileId, date: photoDate, label: photoEntry.label, tag: photoTag, identifications: [], aiStatus: 'processing', ...photoTagFields }
        : { ...photoEntry, tempId: tempId, aiStatus: 'pending' };
      
      const isAlreadyPresent = currentPhotos.some(p => 
        (driveUrl && p.url === driveUrl) ||
        (driveFileId && (p.driveId === driveFileId || p.fileId === driveFileId))
      );
      if (!isAlreadyPresent) {
        currentPhotos.push(finalEntry);
      }

      const updatedTrial = {
        ...latestTrial,
        PhotoURLs: JSON.stringify(currentPhotos),
        IsCompleted: false,
        ControlFinalized: false,
        FinalizationDate: '',
        FinalControlDuration: '',
        AutoFinalized: false,
        IsLive: true
      };
      updateState({ trials: getAppState().trials.map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
      if (activeTrial?.ID === targetTrial.ID) setActiveTrial(updatedTrial);

      if (driveUrl) {
        try {
          await updateTrial({
            ID: updatedTrial.ID,
            PhotoURLs: updatedTrial.PhotoURLs,
            IsCompleted: false,
            ControlFinalized: false,
            FinalizationDate: '',
            FinalControlDuration: '',
            AutoFinalized: false,
            IsLive: true
          }, getAppState);
        } catch (saveErr) {
          console.warn('Initial photo link save to backend:', saveErr);
        }
      }

      const daa = calculateDAA(photoDate, targetTrial.Date);

      // Auto-fetch observation-day microclimate + cumulative interval metrics
      let resolvedLat = targetTrial?.Lat || null;
      let resolvedLon = targetTrial?.Lon || null;
      if (!resolvedLat || !resolvedLon) {
        if (typeof navigator !== 'undefined' && navigator.geolocation) {
          try {
            const pos = await new Promise((res, rej) => {
              navigator.geolocation.getCurrentPosition(res, rej, {
                enableHighAccuracy: true,
                timeout: 5000,
                maximumAge: 60000
              });
            });
            resolvedLat = pos.coords.latitude.toFixed(8);
            resolvedLon = pos.coords.longitude.toFixed(8);
          } catch (geoErr) {
            console.warn('[Photo Weather] Geolocation fallback unavailable:', geoErr.message);
          }
        }
      }

      let photoWeather = null;
      if (resolvedLat && resolvedLon) {
        try {
          photoWeather = await fetchObservationWeather(resolvedLat, resolvedLon, photoDate, targetTrial.Date, getAppState, { category: targetTrial.Category || activeCategory });
          if (photoWeather) {
            setObsForm(prev => ({
              ...prev,
              weatherTemp: photoWeather.temp !== null ? photoWeather.temp : prev.weatherTemp,
              weatherHumidity: photoWeather.humidity !== null ? photoWeather.humidity : prev.weatherHumidity,
              weatherWind: photoWeather.wind !== null ? photoWeather.wind : prev.weatherWind,
              weatherRain: photoWeather.rain !== null ? photoWeather.rain : prev.weatherRain,
              cumulativeRainSinceApp: photoWeather.cumulativeRainSinceApp ?? prev.cumulativeRainSinceApp,
              gddSinceApp: photoWeather.gddSinceApp ?? prev.gddSinceApp,
              soilTemp: photoWeather.soilTemp ?? prev.soilTemp,
              soilMoisture: photoWeather.soilMoisture ?? prev.soilMoisture,
              agronomicWeatherImpact: photoWeather.agronomicImpact ?? prev.agronomicWeatherImpact,
              rainfastnessRisk: photoWeather.rainfastnessRisk ?? prev.rainfastnessRisk,
              rainInFirst6hMm: photoWeather.rainInFirst6hMm ?? prev.rainInFirst6hMm,
              rainInFirst24hMm: photoWeather.rainInFirst24hMm ?? prev.rainInFirst24hMm,
              washoffWarning: photoWeather.washoffWarning ?? prev.washoffWarning,
              dailyRainTimeline: photoWeather.dailyRainTimeline ?? prev.dailyRainTimeline,
              recentRainMm: photoWeather.recentRainMm ?? prev.recentRainMm,
              regrowthDriver: photoWeather.regrowthDriver ?? prev.regrowthDriver,
              regrowthPatternNote: photoWeather.regrowthPatternNote ?? prev.regrowthPatternNote,
            }));
          }
        } catch (we) {
          console.warn('[Photo Weather] Auto-fetch failed:', we.message);
        }
      }

      const photoKeyToUpdate = driveUrl || dataUrl;
      await updatePhotoAiStatus(targetTrial.ID, photoKeyToUpdate, 'processing', '', null, photoWeather);
      
      // Safety timeout for photo analysis (max 60s) so UI doesn't hang in "Analyzing"
      const analyzePromise = analyzePhoto(dataUrl, {
        category: targetTrial.Category || activeCategory,
        treatment: targetTrial.FormulationName,
        daa,
        rep: targetTrial.Replication || 1,
        photoTag: photoTag
      }, (msg) => {
        console.log(`[AI Status] ${msg}`);
      });
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('AI analysis timed out after 60s')), 60000)
      );

      let result;
      try {
        result = await Promise.race([analyzePromise, timeoutPromise]);
      } catch (aiErr) {
        result = { success: false, error: aiErr.message };
      }

      if (result.success) {
        await createObservationFromAI(targetTrial, daa, result.data, photoDate, photoKeyToUpdate, photoWeather);
        await updatePhotoAiStatus(targetTrial.ID, photoKeyToUpdate, 'completed', '', result.data, photoWeather);
        const wxSummary = photoWeather?.intervalSummary ? ` [${photoWeather.intervalSummary}]` : '';
        const targetCount = result.data.weeds?.length || result.data.weedDetails?.length || result.data.targets?.length || 0;
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `AI complete! Logged ${targetCount} targets at DAA ${daa}${wxSummary}`, type: photoWeather?.rainfastnessRisk === 'HIGH' ? 'warning' : 'success' } }));
        // Auto-run cover detection in background
        detectWeedCoverAI(dataUrl).then(coverResult => {
          if (coverResult?.cover != null) {
            console.log(`[Cover Detection] Detected: ${coverResult.cover}% (${coverResult.source})`);
          }
        }).catch(() => {});
      } else {
        await updatePhotoAiStatus(targetTrial.ID, photoKeyToUpdate, 'failed', result.error || 'AI analysis skipped', null, photoWeather);
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI analysis: ' + (result.error || 'Skipped'), type: 'warning' } }));
      }
    } catch (e) {
      console.error('[Trials] Photo process error:', e);
      if (!driveUrl) {
        const fallbackSyncItem = {
          id: `sync_${tempId}`,
          type: cameraMode === 'weed' ? 'weed_upload' : 'general_upload',
          status: 'pending',
          trialId: targetTrial.ID,
          timestamp: Date.now(),
          photo: {
            tempId: tempId,
            fileData: dataUrl,
            mimeType: 'image/jpeg',
            fileName: fileName,
            date: photoDate,
            label: photoEntry.label
          },
          attempts: 0
        };
        dispatch({ type: 'ADD_SYNC_ITEM', payload: fallbackSyncItem });
        saveSyncQueueOffline([...(getAppState().syncQueue || []), fallbackSyncItem]).catch(console.error);
        if (typeof window !== 'undefined' && typeof window.processSyncQueue === 'function') {
          setTimeout(() => window.processSyncQueue(), 500);
        }
      }
      await updatePhotoAiStatus(targetTrial.ID, driveUrl || dataUrl, 'failed', e.message);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Photo saved locally! Queued for Google Drive upload in background.', type: 'info' } }));
    } finally {
      setAiGenRunning(false);
      updateState({ syncQueue: getAppState().syncQueue.filter(item => item.id !== `online_${tempId}`) });
    }
  };

  const promptPhotoDate = (dataUrl, targetTrial = null) => {
    setPendingPhotoAnalysis({ dataUrl, date: toDatetimeLocal(new Date()), targetTrial });
  };

  const handleBatchCapturesDone = (captures) => {
    if (!captures || captures.length === 0) return;
    const mapped = captures.map((c, idx) => {
      const trial = c.targetTrial || (state.trials || []).find(t => t.ID === c.trialId) || activeTrial;
      const proj = (state.projects || []).find(p => String(p.ID) === String(trial?.ProjectID));
      const isPotTrial = (trial?.TrialDesign === 'PotTrial' || trial?.TrialDesign === 'rcbd-pot' || !!trial?.PotLabel) || (proj?.Design === 'PotTrial' || proj?.Design === 'rcbd-pot');
      const potObsMode = proj?.PotObsMode || trial?.PotObsMode || 'row-wise';
      const autoPotPrefix = isPotTrial ? getAutomaticPotPrefix(trial, state.trials) : '';
      const defaultTag = isPotTrial 
        ? (autoPotPrefix 
            ? `${autoPotPrefix} - Whole Canopy (Standard)` 
            : (potObsMode === 'pot-wise' 
                ? `Pot ${trial?.PotLabel || 'Single Pot'} - Whole Canopy (Standard)`
                : `Plant ${idx + 1} (Pot A) - Whole Canopy (Standard)`))
        : 'Whole Canopy (Standard)';

      return {
        id: c.id || `${Date.now()}_${idx}_${Math.random().toString(36).substr(2, 5)}`,
        dataUrl: c.dataUrl,
        targetTrial: trial,
        date: toDatetimeLocal(new Date()),
        tag: defaultTag,
        potLabel: trial?.PotLabel || trial?.PlotNumber || `Pot #${idx + 1}`
      };
    });

    setPendingBatchPhotos(prev => {
      if (!prev || prev.length === 0) return mapped;
      // Preserve any existing user edits for photos that were already in previous batch
      const existingMap = new Map(prev.map(p => [p.id, p]));
      return mapped.map(item => existingMap.has(item.id) ? { ...item, ...existingMap.get(item.id) } : item);
    });
  };

  const handleCapturePhoto = (dataUrl) => {
    const targetTrial = quickActionTrialRef.current || activeTrial;
    if (!targetTrial) return;
    quickActionTrialRef.current = null;
    setIsCameraOpen(false);

    // If we were retaking a specific photo inside the Batch Photo Review modal:
    if (retakingBatchIndex !== null && retakingBatchIndex >= 0) {
      const replaceIdx = retakingBatchIndex;
      setRetakingBatchIndex(null);
      openCropperFor(dataUrl, (croppedUrl) => {
        setPendingBatchPhotos(prev => {
          if (!prev) return prev;
          const next = [...prev];
          if (next[replaceIdx]) {
            next[replaceIdx] = {
              ...next[replaceIdx],
              dataUrl: croppedUrl,
              targetTrial: targetTrial
            };
          }
          return next;
        });
        window.dispatchEvent(new CustomEvent('app:toast', {
          detail: { msg: 'Photo retaken and updated in batch review', type: 'success' }
        }));
      });
      return;
    }

    if (cameraMode === 'harvest') {
      openCropperFor(dataUrl, async (url) => {
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Adding harvest photo...', type: 'info' } }));
        let finalUrl = url;
        if (navigator.onLine && getAppState().isOnline !== false) {
          try {
            const userName = user?.displayName || user?.email || 'User';
            const folderPath = [activeCategory, userName, 'Harvest', targetTrial.FormulationName || 'Trial'];
            const fileName = `harvest_${targetTrial.ID}_${Date.now()}.jpg`;
            const uploadResult = await uploadPhoto({
              trialId: targetTrial.ID,
              fileData: url,
              mimeType: 'image/jpeg',
              fileName,
              isWeed: false,
              label: 'Harvest Photo',
              date: new Date().toISOString().split('T')[0],
              folderPath
            }, getAppState);
            if (uploadResult && !uploadResult._errType) {
              finalUrl = uploadResult.url || uploadResult.fileUrl || url;
            }
          } catch (err) {
            console.warn('Harvest photo upload failed, using local URL:', err.message);
          }
        }
        setHarvestForm(prev => ({
          ...prev,
          photos: [...(prev.photos || []), finalUrl]
        }));
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Harvest photo added successfully!', type: 'success' } }));
      });
    } else {
      openCropperFor(dataUrl, (url) => promptPhotoDate(url, targetTrial));
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    const targetTrial = quickActionTrialRef.current || activeTrial;
    if (!file || !targetTrial) return;
    quickActionTrialRef.current = null;
    const reader = new FileReader();
    reader.onload = (ev) => {
      e.target.value = '';
      if (cameraMode === 'harvest') {
        openCropperFor(ev.target.result, async (url) => {
          window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Adding harvest photo...', type: 'info' } }));
          let finalUrl = url;
          if (navigator.onLine && getAppState().isOnline !== false) {
            try {
              const userName = user?.displayName || user?.email || 'User';
              const folderPath = [activeCategory, userName, 'Harvest', targetTrial.FormulationName || 'Trial'];
              const fileName = `harvest_${targetTrial.ID}_${Date.now()}.jpg`;
              const uploadResult = await uploadPhoto({
                trialId: targetTrial.ID,
                fileData: url,
                mimeType: 'image/jpeg',
                fileName,
                isWeed: false,
                label: 'Harvest Photo',
                date: new Date().toISOString().split('T')[0],
                folderPath
              }, getAppState);
              if (uploadResult && !uploadResult._errType) {
                finalUrl = uploadResult.url || uploadResult.fileUrl || url;
              }
            } catch (err) {
              console.warn('Harvest photo upload failed, using local URL:', err.message);
            }
          }
          setHarvestForm(prev => ({
            ...prev,
            photos: [...(prev.photos || []), finalUrl]
          }));
          window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Harvest photo added successfully!', type: 'success' } }));
        });
      } else {
        openCropperFor(ev.target.result, (url) => promptPhotoDate(url, targetTrial));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCropExistingPhoto = (idx, currentSrc) => {
    openCropperFor(currentSrc, async (croppedUrl) => {
      const photos = safeJsonParse(activeTrial.PhotoURLs, []);
      photos[idx] = { ...photos[idx], fileData: croppedUrl, url: undefined, bounds: undefined, identifications: [] };
      const updated = { ...activeTrial, PhotoURLs: JSON.stringify(photos) };
      updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
      setActiveTrial(updated);
      try { await updateTrial({ ID: updated.ID, PhotoURLs: updated.PhotoURLs }, getAppState); } catch (e) {}
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Photo cropped & saved', type: 'success' } }));
    });
  };

  const handleDeletePhoto = async (idx) => {
    if (!activeTrial || !window.confirm('Delete this photo?')) return;
    const photos = safeJsonParse(activeTrial.PhotoURLs, []);
    const activePhotos = photos.filter(p => !p.deleted);
    const deletedPhoto = activePhotos[idx];
    
    let deletedDriveId = null;
    let deletedFileName = null;
    let deletedUrl = null;
    if (deletedPhoto) {
      deletedUrl = typeof deletedPhoto === 'string' ? deletedPhoto : (deletedPhoto.fileData || deletedPhoto.url);
      deletedDriveId = deletedPhoto.driveId || deletedPhoto.fileId || getDriveFileId(deletedUrl);
      deletedFileName = deletedPhoto.fileName || null;

      const rawIdx = photos.indexOf(deletedPhoto);
      if (rawIdx !== -1) {
        if (typeof photos[rawIdx] === 'string') {
          const isDrive = photos[rawIdx].includes('drive.google.com');
          photos[rawIdx] = {
            [isDrive ? 'url' : 'fileData']: photos[rawIdx],
            deleted: true
          };
        } else {
          photos[rawIdx].deleted = true;
        }
      }
    }

    // Accumulate into tombstone list DeletedPhotoDriveIDs so Drive sync NEVER restores this photo
    const existingDeletedIds = safeJsonParse(activeTrial.DeletedPhotoDriveIDs, []);
    const updatedDeletedDriveIds = Array.from(new Set([
      ...existingDeletedIds,
      deletedDriveId,
      deletedFileName
    ].filter(Boolean)));

    // Find and delete the corresponding AI-generated observation(s) linked to this photo
    let efficacyData = validateEfficacyData(safeJsonParse(activeTrial.EfficacyDataJSON, []), activeCategory, true);
    if (deletedUrl) {
      efficacyData = efficacyData.filter(obs => obs.photoUrl !== deletedUrl);
    }

    const resultRating = calculateResultRating(efficacyData, activeTrial?.IsControl === true || activeTrial?.IsControl === 'true', activeTrial?.Category || activeCategory, activeTrial);
    const observedWeeds = getObservedWeedsList(efficacyData);

    const targetField = catConfig.targetField || 'WeedSpecies';
    const updated = { 
      ...activeTrial, 
      PhotoURLs: JSON.stringify(photos),
      DeletedPhotoDriveIDs: JSON.stringify(updatedDeletedDriveIds),
      EfficacyDataJSON: JSON.stringify(efficacyData),
      Result: resultRating,
      WeedSpecies: observedWeeds,
      [targetField]: observedWeeds,
      AISummariesJSON: '{}'
    };
    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    setAiSummary('');

    // Attempt to trash the file in Google Drive if on Google Drive
    if (deletedDriveId && navigator.onLine) {
      apiCall('deletePhotoFromDrive', { fileId: deletedDriveId, url: deletedUrl }, false, getAppState)
        .catch(err => console.warn('Could not trash photo in Drive:', err));
    }

    try { 
      await updateTrial({ 
        ID: updated.ID, 
        PhotoURLs: updated.PhotoURLs, 
        DeletedPhotoDriveIDs: updated.DeletedPhotoDriveIDs,
        EfficacyDataJSON: updated.EfficacyDataJSON,
        Result: updated.Result,
        WeedSpecies: updated.WeedSpecies,
        [targetField]: updated[targetField],
        AISummariesJSON: '{}'
      }, getAppState); 
    } catch (e) {}
  };

  const handleGridResult = async (coverPct) => {
    if (!activeTrial) return;
    setIsGridOpen(false);
    setObsForm(prev => ({ ...prev, weedCover: coverPct, weedDetails: [{ species: 'Total', cover: coverPct, status: '', notes: 'Measured via grid tool' }] }));
    setEditingObsIdx(null);
    setIsObsModalOpen(true);
  };

  // ── AI PHOTO ANALYSIS ─────────────────────────────────────────────
  const createObservationFromAI = async (trial, daa, aiData, obsDate = null, photoUrl = null, weatherData = null) => {
    const latestTrial = getAppState().trials.find(t => t.ID === trial.ID) || trial;
    const trialCat = latestTrial.Category || activeCategory;
    const catConfig = getCategoryConfig(trialCat);
    const efficacyData = validateEfficacyData(safeJsonParse(latestTrial.EfficacyDataJSON, []), trialCat, true);

    const getNormalizedTargetName = (name) => {
      if (!name) return 'Unknown';
      const clean = name.trim().toLowerCase();
      if (clean.includes('leafminer') || clean.includes('leaf miner') || clean.includes('leaf mining')) {
        return 'Leafminer Damage';
      }
      if (clean.includes('plant vigor') || clean.includes('general vigor') || clean.includes('visual vigor')) {
        return 'General Plant Vigor';
      }
      if (clean.includes('plant health') || clean.includes('general plant health')) {
        return 'General Plant Health';
      }
      if (clean.includes('leaf health') || clean.includes('general leaf health')) {
        return 'General Leaf Health';
      }
      if (clean.includes('foliage') || clean.includes('general foliage')) {
        return 'General Foliage';
      }
      if (clean.includes('vegetative development') || clean.includes('vegetative growth')) {
        return 'General Vegetative Development';
      }
      return name.replace(/\b\w/g, c => c.toUpperCase());
    };

    // Normalize target details list
    const isHerbicide = trialCat === 'herbicide';
    let aiTargetsList = isHerbicide ? (aiData.weeds || aiData.weedDetails || []) : (aiData.targets || []);
    if (!isHerbicide && (!aiTargetsList || aiTargetsList.length === 0) && aiData.details) {
      if (Array.isArray(aiData.details.identifiedDiseases) && aiData.details.identifiedDiseases.length > 0) {
        aiTargetsList = aiData.details.identifiedDiseases.map(d => ({
          name: d,
          value: aiData.metrics?.diseaseSeverity ?? 0,
          status: (aiData.metrics?.diseaseSeverity ?? 0) > 0 ? 'Symptomatic' : 'Healthy',
          confidence: aiData.details.confidence === 'High' ? 90 : aiData.details.confidence === 'Medium' ? 70 : 50,
          notes: Array.isArray(aiData.details.symptoms) ? aiData.details.symptoms.join(', ') : (aiData.details.notes || '')
        }));
      } else if (Array.isArray(aiData.details.identifiedPests) && aiData.details.identifiedPests.length > 0) {
        aiTargetsList = aiData.details.identifiedPests.map(p => ({
          name: p,
          value: aiData.metrics?.pestCount ?? 0,
          status: (aiData.metrics?.pestCount ?? 0) > 0 ? 'Symptomatic' : 'Healthy',
          confidence: aiData.details.confidence === 'High' ? 90 : aiData.details.confidence === 'Medium' ? 70 : 50,
          notes: Array.isArray(aiData.details.damageTypes) ? aiData.details.damageTypes.join(', ') : (aiData.details.notes || '')
        }));
      } else if (Array.isArray(aiData.details.deficiencySymptoms) && aiData.details.deficiencySymptoms.length > 0) {
        aiTargetsList = aiData.details.deficiencySymptoms.map(s => ({
          name: typeof s === 'string' ? s : (s.name || 'Deficiency'),
          value: aiData.metrics?.deficiencySeverity ?? 0,
          status: (aiData.metrics?.deficiencySeverity ?? 0) > 0 ? 'Deficient' : 'Sufficient',
          confidence: 85,
          notes: aiData.details.notes || ''
        }));
      }
    }
    
    const isDetectedVal = (coverVal, statusStr) => {
      const s = String(statusStr || '').toLowerCase();
      return s !== 'not detected' && s !== 'absent' && parseFloat(coverVal || 0) > 0;
    };

    const normalizedWeeds = aiTargetsList.map(w => {
      let rawStatus = String(w.status || '').trim();
      if (!isHerbicide && (rawStatus === 'Unaffected' || !rawStatus)) {
        rawStatus = 'Healthy';
      }
      const rawSpecies = w.species || w.name || 'Unknown';
      const cleanSpecies = isHerbicide ? rawSpecies : getNormalizedTargetName(rawSpecies);
      
      // Stage-appropriate metrics (Growth-Stage Filtering)
      const isReproductiveMetric = ['fruit count', 'marketable yield', 'unmarketable yield'].includes(cleanSpecies.toLowerCase());
      let isEarlyStage = false;
      const bbchVal = aiData.bbchStage || '';
      const m = bbchVal.match(/BBCH\s*(\d+)/i);
      const bbchNum = m ? parseInt(m[1], 10) : null;
      if (bbchNum !== null) {
        if (bbchNum < 60) isEarlyStage = true;
      } else if (Number(daa) < 30) {
        isEarlyStage = true;
      }

      if (!isHerbicide && isReproductiveMetric && isEarlyStage) {
        return {
          species: cleanSpecies,
          cover: 0,
          status: 'N/A',
          growthStage: '',
          notes: 'Not applicable at early growth stage',
          confidence: null,
          detectedCount: 0,
          incidence: 0.0
        };
      }

      const coverVal = typeof w.cover === 'number' ? w.cover : parseFloat(w.cover || w.value || 0);
      const det = isDetectedVal(coverVal, rawStatus) ? 1 : 0;
      return {
        species: cleanSpecies,
        cover: coverVal,
        status: rawStatus,
        growthStage: String(w.growthStage || '').trim(),
        notes: String(w.notes || '').trim(),
        confidence: w.confidence !== undefined ? parseInt(w.confidence, 10) : null,
        detectedCount: det,
        incidence: det ? 100.0 : 0.0
      };
    });

    // Domain & Validity Verification: detect non-plot images (commercial packaging, flyers, lab bottles)
    // Never trigger on generic words like "commercial product" or "packaging", because trials evaluate products named "Commercial Product" or "Commercial Zn c b", and pot trials use nursery pots.
    const explicitlyInvalid = aiData.isValidPlotPhoto === false || aiData.isPlotPhoto === false || aiData.isPrecluded === true;
    const explicitPreclusionPhrase = /(?:evaluation precluded: non-plot|rather than an experimental crop canopy|not an experimental (?:crop|plot|canopy))/i.test(
      `${aiData.notes || ''} ${aiData.efficacyAssessment || ''} ${aiData.overallAssessment || ''} ${aiData.invalidationReason || ''}`
    );
    const hasTargetsOrWeeds = (Array.isArray(aiData.targets) && aiData.targets.length > 0) ||
                              (Array.isArray(aiData.weeds) && aiData.weeds.length > 0);
    const hasCanopyMetrics = aiData.metrics && typeof aiData.metrics === 'object' && Object.values(aiData.metrics).some(v => typeof v === 'number' && v > 0);

    const isInvalidImage = (explicitlyInvalid || explicitPreclusionPhrase) && (!hasTargetsOrWeeds && !hasCanopyMetrics);

    // Calculate primary values
    const primaryObsField = getPrimaryObservationField(trialCat);
    let primaryValue = 0;
    
    if (isInvalidImage) {
      primaryValue = null;
    } else if (isHerbicide) {
      primaryValue = typeof aiData.totalWeedCover === 'number'
        ? aiData.totalWeedCover
        : normalizedWeeds.reduce((sum, w) => sum + (w.cover || 0), 0);
    } else {
      if (aiData.metrics && typeof aiData.metrics[primaryObsField] === 'number') {
        primaryValue = aiData.metrics[primaryObsField];
      } else if (aiData.metrics && aiData.metrics[primaryObsField] !== undefined) {
        primaryValue = parseFloat(aiData.metrics[primaryObsField] || 0);
      } else {
        primaryValue = normalizedWeeds.reduce((sum, w) => sum + (w.cover || 0), 0);
      }
    }

    const deduplicateText = (existingText, newText) => {
      if (!existingText) return newText || '';
      if (!newText) return existingText || '';
      const splitSentences = (txt) => {
        return txt.split(/[.|;\n]/).map(s => s.trim()).filter(s => s.length > 5);
      };
      const getWordSet = (str) => new Set(str.toLowerCase().replace(/[.,\/#!$%\^&\*;:{}=\-_`~()]/g, "").split(/\s+/).filter(Boolean));
      const getSimilarity = (s1, s2) => {
        const set1 = getWordSet(s1);
        const set2 = getWordSet(s2);
        if (set1.size === 0 || set2.size === 0) return 0;
        const intersection = new Set([...set1].filter(x => set2.has(x)));
        return intersection.size / Math.min(set1.size, set2.size);
      };
      
      const existingParts = splitSentences(existingText);
      const newParts = splitSentences(newText);
      const combined = [...existingParts];
      newParts.forEach(part => {
        const words = part.split(/\s+/).filter(Boolean).length;
        const threshold = words < 10 || part.length < 50 ? 0.75 : 0.65;
        const isDuplicate = combined.some(existingPart => {
          const sim = getSimilarity(existingPart, part);
          return sim > threshold;
        });
        if (!isDuplicate) {
          combined.push(part);
        }
      });
      return combined.join('. ') + (combined.length > 0 && !combined[combined.length - 1].endsWith('.') ? '.' : '');
    };

    const aiNotes = [];
    if (aiData.efficacyAssessment || aiData.overallAssessment) aiNotes.push(aiData.efficacyAssessment || aiData.overallAssessment);
    if (aiData.notes) aiNotes.push(aiData.notes);

    let cleanNotes = aiNotes.length > 0 ? deduplicateText('', aiNotes.join('. ')) : `AI-analyzed on ${formatDateTime(new Date())}`;
    let cleanEfficacy = aiData.efficacyAssessment || aiData.overallAssessment || '';

    if (Number(daa) > 0) {
      const rxDaa = new RegExp(`\\b(at|on|for|from|during)\\s+daa\\s*0\\b`, 'gi');
      const rxDay = new RegExp(`\\b(at|on|for|from|during)\\s+day\\s*0\\b`, 'gi');
      cleanNotes = cleanNotes.replace(rxDaa, `$1 DAA ${daa}`).replace(rxDay, `$1 Day ${daa}`);
      cleanEfficacy = cleanEfficacy.replace(rxDaa, `$1 DAA ${daa}`).replace(rxDay, `$1 Day ${daa}`);
      
      // Also catch direct occurrences of "DAA 0" or "Day 0"
      cleanNotes = cleanNotes.replace(/\bDAA\s*0\b/g, `DAA ${daa}`).replace(/\bDay\s*0\b/g, `Day ${daa}`);
      cleanEfficacy = cleanEfficacy.replace(/\bDAA\s*0\b/g, `DAA ${daa}`).replace(/\bDay\s*0\b/g, `Day ${daa}`);
    }

    const newObs = {
      date: obsDate || toDatetimeLocal(new Date()),
      daa: Number(daa),
      isInvalid: isInvalidImage ? true : false,
      invalidReason: isInvalidImage ? (aiData.preclusionReason || cleanNotes || 'Non-plot image (commercial product / flyer / packaging)') : null,
      [primaryObsField]: isInvalidImage ? null : primaryValue,
      weedCover: isHerbicide ? (isInvalidImage ? null : primaryValue) : null,
      weedDetails: isInvalidImage ? [] : (normalizedWeeds.length > 0 ? normalizedWeeds : [{ species: isHerbicide ? 'No weeds detected' : 'Healthy Crop (No Symptoms)', cover: 0, status: isHerbicide ? '' : 'Healthy', notes: aiData.notes || 'AI-analyzed: No symptoms detected', confidence: 95, detectedCount: 0, incidence: 0.0 }]),
      notes: cleanNotes,
      aiConfidence: isInvalidImage ? 'LOW' : (aiData.confidence || 'MEDIUM'),
      aiEfficacyAssessment: cleanEfficacy,
      competitionLevel: isInvalidImage ? '' : (aiData.competitionLevel || ''),
      status: isInvalidImage ? 'Invalid (Non-plot)' : 'Analyzed',
      source: 'AI',
      photoUrl: photoUrl || '',
      bbchStage: isInvalidImage ? '' : (aiData.bbchStage || ''),
      weatherTemp: (weatherData?.temp !== undefined && weatherData?.temp !== null) ? weatherData.temp : (obsForm?.weatherTemp || ''),
      weatherHumidity: (weatherData?.humidity !== undefined && weatherData?.humidity !== null) ? weatherData.humidity : (obsForm?.weatherHumidity || ''),
      weatherWind: (weatherData?.wind !== undefined && weatherData?.wind !== null) ? weatherData.wind : (obsForm?.weatherWind || ''),
      weatherRain: (weatherData?.rain !== undefined && weatherData?.rain !== null) ? weatherData.rain : (obsForm?.weatherRain || ''),
      soilTemp: weatherData?.soilTemp ?? null,
      soilMoisture: weatherData?.soilMoisture ?? null,
      cumulativeRainSinceApp: weatherData?.cumulativeRainSinceApp ?? null,
      gddSinceApp: weatherData?.gddSinceApp ?? null,
      agronomicWeatherImpact: weatherData?.agronomicImpact || null,
      rainfastnessRisk: weatherData?.rainfastnessRisk || null,
      rainInFirst6hMm: weatherData?.rainInFirst6hMm ?? null,
      rainInFirst24hMm: weatherData?.rainInFirst24hMm ?? null,
      washoffWarning: weatherData?.washoffWarning || null,
      dailyRainTimeline: weatherData?.dailyRainTimeline || null,
      recentRainMm: weatherData?.recentRainMm ?? null,
      regrowthDriver: weatherData?.regrowthDriver || null,
      regrowthPatternNote: weatherData?.regrowthPatternNote || null,
      weatherSource: weatherData?.provider || (weatherData ? 'Auto-Weather' : null),
    };

    if (isInvalidImage) {
      window.dispatchEvent(new CustomEvent('app:toast', { 
        detail: { 
          msg: '⚠️ Non-plot image detected (commercial product/packaging). Observation precluded from efficacy metrics.', 
          type: 'warning' 
        } 
      }));
    }

    // Save all dynamic metrics fields directly into the observation
    if (aiData.metrics && typeof aiData.metrics === 'object' && !isInvalidImage) {
      Object.entries(aiData.metrics).forEach(([k, v]) => {
        if (v === null || v === undefined || v === '') return;
        const num = parseFloat(v);
        if (!isNaN(num)) {
          newObs[k] = num;
        } else if (typeof v === 'string') {
          newObs[k] = v;
        }
      });
    }

    const existingIdx = efficacyData.findIndex(o => Number(o.daa) === Number(daa));
    if (existingIdx >= 0) {
      const existing = efficacyData[existingIdx];
      
      // If incoming photo is non-plot/invalid and existing observation is already valid, do not overwrite valid field metrics
      if (isInvalidImage && !existing.isInvalid && existing[primaryObsField] !== null) {
        console.warn('Skipping non-plot photo merge into existing valid observation at DAA', daa);
        return;
      }
      
      const count = Number(existing.sampleCount || 1);
      
      const existingPrimaryValue = parseFloat(existing[primaryObsField] ?? 0) || 0;
      const mergedPrimaryValue = isInvalidImage ? null : parseFloat(((existingPrimaryValue * count) + (primaryValue || 0)) / (count + 1));
      
      const mergedObs = {
        ...existing,
        sampleCount: count + 1,
        [primaryObsField]: Number(mergedPrimaryValue.toFixed(2)),
        weatherTemp: (weatherData?.temp !== undefined && weatherData?.temp !== null) ? weatherData.temp : existing.weatherTemp,
        weatherHumidity: (weatherData?.humidity !== undefined && weatherData?.humidity !== null) ? weatherData.humidity : existing.weatherHumidity,
        weatherWind: (weatherData?.wind !== undefined && weatherData?.wind !== null) ? weatherData.wind : existing.weatherWind,
        weatherRain: (weatherData?.rain !== undefined && weatherData?.rain !== null) ? weatherData.rain : existing.weatherRain,
        soilTemp: (weatherData?.soilTemp !== undefined && weatherData?.soilTemp !== null) ? weatherData.soilTemp : existing.soilTemp,
        soilMoisture: (weatherData?.soilMoisture !== undefined && weatherData?.soilMoisture !== null) ? weatherData.soilMoisture : existing.soilMoisture,
        cumulativeRainSinceApp: (weatherData?.cumulativeRainSinceApp !== undefined && weatherData?.cumulativeRainSinceApp !== null) ? weatherData.cumulativeRainSinceApp : existing.cumulativeRainSinceApp,
        gddSinceApp: (weatherData?.gddSinceApp !== undefined && weatherData?.gddSinceApp !== null) ? weatherData.gddSinceApp : existing.gddSinceApp,
        agronomicWeatherImpact: weatherData?.agronomicImpact || existing.agronomicWeatherImpact,
        rainfastnessRisk: weatherData?.rainfastnessRisk || existing.rainfastnessRisk,
        rainInFirst6hMm: (weatherData?.rainInFirst6hMm !== undefined && weatherData?.rainInFirst6hMm !== null) ? weatherData.rainInFirst6hMm : existing.rainInFirst6hMm,
        rainInFirst24hMm: (weatherData?.rainInFirst24hMm !== undefined && weatherData?.rainInFirst24hMm !== null) ? weatherData.rainInFirst24hMm : existing.rainInFirst24hMm,
        washoffWarning: weatherData?.washoffWarning || existing.washoffWarning,
        dailyRainTimeline: weatherData?.dailyRainTimeline || existing.dailyRainTimeline,
        recentRainMm: (weatherData?.recentRainMm !== undefined && weatherData?.recentRainMm !== null) ? weatherData.recentRainMm : existing.recentRainMm,
        regrowthDriver: weatherData?.regrowthDriver || existing.regrowthDriver,
        regrowthPatternNote: weatherData?.regrowthPatternNote || existing.regrowthPatternNote,
      };
      if (primaryObsField === 'weedCover') {
        mergedObs.weedCover = Number(mergedPrimaryValue.toFixed(2));
      } else {
        mergedObs.weedCover = existing.weedCover ?? null;
      }

      // Average all dynamic metrics
      if (aiData.metrics && typeof aiData.metrics === 'object') {
        Object.entries(aiData.metrics).forEach(([k, v]) => {
          if (v === null || v === undefined || v === '') return;
          const num = parseFloat(v);
          if (!isNaN(num)) {
            const oldVal = parseFloat(existing[k]);
            if (!isNaN(oldVal)) {
              mergedObs[k] = Number((((oldVal * count) + num) / (count + 1)).toFixed(2));
            } else {
              mergedObs[k] = num;
            }
          } else if (typeof v === 'string') {
            mergedObs[k] = v;
          }
        });
      }

      // Deduplicate and synthesize notes locally without burning API quota
      if (newObs.notes || existing.notes) {
        mergedObs.notes = deduplicateText(existing.notes, newObs.notes);
      }

      // Deduplicate efficacy assessments locally without burning API quota
      if (newObs.aiEfficacyAssessment || existing.aiEfficacyAssessment) {
        mergedObs.aiEfficacyAssessment = deduplicateText(existing.aiEfficacyAssessment, newObs.aiEfficacyAssessment);
      }

      // Merge photoUrls (comma separated list)
      if (photoUrl) {
        const urls = existing.photoUrl ? existing.photoUrl.split(',').map(u => u.trim()).filter(Boolean) : [];
        if (!urls.includes(photoUrl)) {
          urls.push(photoUrl);
        }
        mergedObs.photoUrl = urls.join(', ');
      }

      // Merge targets/weeds details list with clean normalization match
      const mergedWeedDetails = [...(existing.weedDetails || [])];
      normalizedWeeds.forEach(newW => {
        const matchIdx = mergedWeedDetails.findIndex(w => {
          const wName = getNormalizedTargetName(w.species || w.name).toLowerCase();
          const newName = getNormalizedTargetName(newW.species || newW.name).toLowerCase();
          return wName === newName;
        });
        if (matchIdx >= 0) {
          const oldW = mergedWeedDetails[matchIdx];
          const oldConf = oldW.confidence !== undefined && oldW.confidence !== null ? parseFloat(oldW.confidence) : null;
          const newConf = newW.confidence !== undefined && newW.confidence !== null ? parseFloat(newW.confidence) : null;
          let mergedConf = null;
          if (oldConf !== null && newConf !== null) {
            mergedConf = Math.round(((oldConf * count) + newConf) / (count + 1));
          } else {
            mergedConf = newConf !== null ? newConf : oldConf;
          }
          
          const oldDetCount = oldW.detectedCount !== undefined ? parseInt(oldW.detectedCount, 10) : (isDetectedVal(oldW.cover || 0, oldW.status) ? count : 0);
          const newDetCount = isDetectedVal(newW.cover, newW.status) ? 1 : 0;
          const mergedDetCount = oldDetCount + newDetCount;
          const mergedIncidence = parseFloat((mergedDetCount / (count + 1) * 100).toFixed(1));

          mergedWeedDetails[matchIdx] = {
            ...oldW,
            species: getNormalizedTargetName(oldW.species || oldW.name),
            status: newW.status === 'N/A' || oldW.status === 'N/A' ? 'N/A' : (newW.status || oldW.status),
            cover: newW.status === 'N/A' || oldW.status === 'N/A' ? 0 : Number((((parseFloat(oldW.cover || 0) * count) + newW.cover) / (count + 1)).toFixed(2)),
            confidence: newW.status === 'N/A' || oldW.status === 'N/A' ? null : mergedConf,
            detectedCount: mergedDetCount,
            incidence: mergedIncidence,
            notes: deduplicateText(oldW.notes, newW.notes)
          };
        } else {
          const det = isDetectedVal(newW.cover, newW.status) ? 1 : 0;
          mergedWeedDetails.push({
            ...newW,
            species: getNormalizedTargetName(newW.species || newW.name),
            detectedCount: det,
            incidence: parseFloat((det / (count + 1) * 100).toFixed(1))
          });
        }
      });
      mergedObs.weedDetails = mergedWeedDetails;

      efficacyData[existingIdx] = mergedObs;
    } else {
      newObs.sampleCount = 1;
      efficacyData.push(newObs);
    }
    efficacyData.sort((a, b) => a.daa - b.daa);

    // Calculate Result rating dynamically based on remaining severity/cover
    let resultRating = 'Unrated';
    if (efficacyData.length > 0) {
      resultRating = calculateResultRating(efficacyData, latestTrial.IsControl || false, trialCat, latestTrial);
    }

    const targetField = catConfig.targetField || 'WeedSpecies';
    const targetsString = normalizedWeeds.length > 0 ? normalizedWeeds.map(w => w.species).join(', ') : 'None detected';

    const updated = {
      ...latestTrial,
      EfficacyDataJSON: JSON.stringify(efficacyData),
      Result: resultRating,
      [targetField]: targetsString,
      ...(isHerbicide ? { WeedSpecies: targetsString } : {}),
      ...(Number(daa) === 0 ? {
        ApplicationTiming: latestTrial.ApplicationTiming || aiData.applicationTiming || '',
        WeedGrowthStage: latestTrial.WeedGrowthStage || aiData.overallWeedGrowthStage || ''
      } : {})
    };

    updateState({ trials: getAppState().trials.map(t => t.ID === updated.ID ? updated : t) });
    if (activeTrial?.ID === latestTrial.ID) setActiveTrial(updated);

    const patch = {
      ID: latestTrial.ID,
      EfficacyDataJSON: updated.EfficacyDataJSON,
      Result: updated.Result,
      [targetField]: updated[targetField],
      ...(isHerbicide ? { WeedSpecies: updated.WeedSpecies } : {}),
      ...(Number(daa) === 0 ? {
        ApplicationTiming: updated.ApplicationTiming,
        WeedGrowthStage: updated.WeedGrowthStage
      } : {})
    };

    try {
      await updateTrial(patch, getAppState);
    } catch (e) {
      console.error('Failed to save AI observation:', e);
    }
  };

  const handleSyncPhotosFromDrive = async (targetTrial = null, healOnly = syncHealOnly) => {
    const baseTrial = targetTrial || activeTrial;
    if (!baseTrial) return;
    const trial = getAppState().trials.find(t => t.ID === baseTrial.ID) || baseTrial;

    try {
      setSyncingPhotos(true);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Scanning Google Drive for missing photos...', type: 'info' } }));
      
      const rawPhotoURLs = safeJsonParse(trial.PhotoURLs, []);
      let photoURLs = deduplicatePhotoList(rawPhotoURLs);
      const initialRawCount = rawPhotoURLs.length;

      const brokenPhotos = photoURLs.filter(p => isPhotoBroken(p) && !p.deleted).map(p => ({
        date: p.date || '',
        label: p.label || '',
        tag: p.tag || ''
      }));

      const projectObj = state.projects?.find(p => String(p.ID) === String(trial.ProjectID));
      const projectName = projectObj ? projectObj.Name : '';

      const result = await apiCall('listTrialPhotosFromDrive', {
        trialId: trial.ID,
        formulation: trial.FormulationName,
        date: trial.Date,
        dosage: trial.Dosage || '',
        category: trial.Category || '',
        projectId: trial.ProjectID || '',
        projectName: projectName,
        potLabel: trial.PotLabel || '',
        plotNumber: trial.PlotNumber || '',
        brokenPhotos: brokenPhotos
      }, false, getAppState);

      if (result._errType || !result.success) {
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Failed to scan Drive: ${result.message || 'Unknown error'}`, type: 'error' } }));
        return;
      }

      if (!result.photos || result.photos.length === 0) {
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `No photos found: ${result.message || 'Check your Drive folder structure.'}`, type: 'warning' } }));
        return;
      }

      // Filter out files that might not be images
      const images = result.photos.filter(f => /\.(jpg|jpeg|png|gif|webp|bmp|heic|heif|tif|tiff)$/i.test(f.name));
      if (images.length === 0) {
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'No image files found in Drive folder.', type: 'warning' } }));
        return;
      }

      // Sort discovered images by name or createdTime to ensure consistent chronological order
      images.sort((a, b) => {
        const nameA = String(a.name || '');
        const nameB = String(b.name || '');
        return nameA.localeCompare(nameB);
      });

      let addedCount = 0;
      let healedCount = 0;

      const normalize = (str) => {
        if (!str) return '';
        return String(str).toLowerCase().replace(/[^a-z0-9]/g, '');
      };

      // 1. Gather all tombstoned / user-deleted identifiers (Drive IDs and fileNames)
      const deletedDriveIds = new Set(safeJsonParse(trial.DeletedPhotoDriveIDs, []));
      photoURLs.forEach(p => {
        if (p && typeof p === 'object' && p.deleted) {
          const id = p.driveId || p.fileId || p.driveFileId || getDriveFileId(p.url || p.src || p.fileUrl);
          if (id) deletedDriveIds.add(id);
          if (p.fileName) deletedDriveIds.add(p.fileName);
        }
      });

      // Collect indices of broken/unavailable photos to heal sequentially
      const brokenPhotoIndices = [];
      photoURLs.forEach((p, idx) => {
        if (isPhotoBroken(p) && !p.deleted) {
          brokenPhotoIndices.push(idx);
        }
      });

      images.forEach(img => {
        // STRICT SAFETY GUARD: If this photo was previously deleted by the user, DO NOT RESTORE IT!
        if (deletedDriveIds.has(img.id) || (img.name && deletedDriveIds.has(img.name))) {
          console.log(`[Drive Sync] Skipping user-deleted photo: ${img.name} (${img.id})`);
          return;
        }

        // Smart parsing from filename using parsePhotoInfoFromFilename
        const info = parsePhotoInfoFromFilename(img.name, trial.Date);
        let photoDate = info.date ? info.date.split('T')[0] : (img.createdTime ? img.createdTime.split('T')[0] : new Date().toISOString().split('T')[0]);
        const parsedTag = info.tag || 'Field Observation';
        const parsedLabel = info.label || 'Field Observation';
        const parsedDaa = info.daa;
        const normDriveLabel = normalize(parsedTag !== 'Field Observation' ? parsedTag : parsedLabel);
        const webViewUrl = `https://drive.google.com/uc?export=view&id=${img.id}`;

        // Find if there is an existing entry matching this drive ID, filename, or identical timestamp + label
        const existingPhoto = photoURLs.find(p => 
          p.driveId === img.id || 
          p.fileId === img.id || 
          p.driveFileId === img.id || 
          getDriveFileId(p.url || p.src) === img.id ||
          (p.fileName && img.name && p.fileName.toLowerCase() === img.name.toLowerCase()) ||
          (p.date && photoDate && p.date === photoDate && (
            (p.daa !== undefined && parsedDaa !== undefined && Number(p.daa) === Number(parsedDaa)) ||
            (p.label && parsedLabel && normalize(p.label) === normDriveLabel)
          ))
        );

        if (existingPhoto) {
          if (existingPhoto.deleted) {
            // Photo was marked deleted by the user — NEVER resurrect it!
            return;
          } else if (isPhotoBroken(existingPhoto) || !existingPhoto.url || existingPhoto.url.includes('[base64-removed]')) {
            existingPhoto.url = webViewUrl;
            existingPhoto.driveId = img.id;
            existingPhoto.fileName = img.name;
            existingPhoto.importedFrom = 'Drive';
            if (!existingPhoto.date && photoDate) existingPhoto.date = photoDate;
            healedCount++;
          }
          return; // Skip adding a duplicate
        }

        let healed = false;

        // 1. Attempt to find an unmatched broken/unavailable entry that matches this photo by label/tag
        for (let i = 0; i < photoURLs.length; i++) {
          const p = photoURLs[i];
          if (isPhotoBroken(p) && !p.deleted) {
            const normExistingLabel = normalize(p.label);
            const normExistingTag = normalize(p.tag);
            
            const isMatch = (normExistingLabel && normDriveLabel && (
              normExistingLabel.indexOf(normDriveLabel) !== -1 ||
              normDriveLabel.indexOf(normExistingLabel) !== -1
            )) || (normExistingTag && normDriveLabel && (
              normExistingTag.indexOf(normDriveLabel) !== -1 ||
              normDriveLabel.indexOf(normExistingTag) !== -1
            ));

            if (isMatch) {
              p.url = webViewUrl;
              p.driveId = img.id;
              p.fileName = img.name;
              p.importedFrom = 'Drive';
              if (!p.date && photoDate) p.date = photoDate;
              healed = true;
              healedCount++;
              const idxInBroken = brokenPhotoIndices.indexOf(i);
              if (idxInBroken !== -1) {
                brokenPhotoIndices.splice(idxInBroken, 1);
              }
              break;
            }
          }
        }

        // 2. Sequential fallback: If not healed by label, match to the first remaining broken photo sequentially
        if (!healed && brokenPhotoIndices.length > 0) {
          const targetIdx = brokenPhotoIndices.shift();
          const p = photoURLs[targetIdx];
          p.url = webViewUrl;
          p.driveId = img.id;
          p.fileName = img.name;
          p.importedFrom = 'Drive';
          if (!p.date && photoDate) p.date = photoDate;
          healed = true;
          healedCount++;
        }

        // 3. Append as new photo ONLY if this image is not already present with same timestamp/driveId
        if (!healed && !healOnly) {
          const isAlreadyPresent = photoURLs.some(p => 
            p.driveId === img.id || 
            p.fileId === img.id || 
            p.fileName === img.name ||
            getDriveFileId(p.url || p.src) === img.id ||
            (p.date && photoDate && p.date === photoDate && (
              (p.daa !== undefined && parsedDaa !== undefined && Number(p.daa) === Number(parsedDaa)) ||
              (p.label && parsedLabel && normalize(p.label) === normDriveLabel)
            ))
          );
          if (!isAlreadyPresent) {
            photoURLs.push({
              url: webViewUrl,
              fileName: img.name,
              date: photoDate,
              label: parsedLabel,
              importedFrom: 'Drive',
              driveId: img.id,
              tag: parsedTag,
              daa: parsedDaa,
              aiStatus: 'pending'
            });
            addedCount++;
          }
        }
      });

      // Deduplicate all photos to ensure zero repeated items with same timestamp / Drive ID
      const cleanPhotoURLs = deduplicatePhotoList(photoURLs);
      const duplicatesRemoved = Math.max(0, initialRawCount - (cleanPhotoURLs.length - addedCount));

      if (addedCount > 0 || healedCount > 0 || duplicatesRemoved > 0) {
        const updatedPhotoURLs = JSON.stringify(cleanPhotoURLs);
        const updatedTrial = { ...trial, PhotoURLs: updatedPhotoURLs };
        
        updateState({ trials: getAppState().trials.map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
        if (activeTrial?.ID === updatedTrial.ID) setActiveTrial(updatedTrial);

        await updateTrial({
          ID: trial.ID,
          PhotoURLs: updatedPhotoURLs
        }, getAppState);

        const msgParts = [];
        if (healedCount > 0) msgParts.push(`Restored ${healedCount} unavailable photo(s)`);
        if (addedCount > 0) msgParts.push(`Imported ${addedCount} photo(s) from Drive`);
        if (duplicatesRemoved > 0) msgParts.push(`Removed ${duplicatesRemoved} duplicate photo(s) with identical timestamp`);

        const msg = msgParts.join(', ') || 'All Google Drive photos synced and deduplicated!';
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg, type: 'success' } }));
      } else {
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'All Google Drive photos are already synced.', type: 'info' } }));
      }
    } catch (err) {
      console.error('Sync photos from Drive error:', err);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Error syncing photos: ${err.message}`, type: 'error' } }));
    } finally {
      setSyncingPhotos(false);
    }
  };

  const handleSyncAllPhotosFromDrive = async (healOnly = syncHealOnly, isSilent = false) => {
    const trialsToScan = healOnly
      ? (state.trials || []).filter(t => {
          const photos = safeJsonParse(t.PhotoURLs, []);
          return Array.isArray(photos) && photos.some(p => isPhotoBroken(p) && !p.deleted);
        })
      : (state.trials || []);

    if (trialsToScan.length === 0) {
      if (!isSilent) {
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: healOnly ? 'All trial photos are already synchronized and healthy!' : 'No trials found to synchronize.', type: 'info' } }));
      }
      return;
    }

    try {
      setSyncingAllPhotos(true);
      if (!isSilent) {
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { toastId: 'batch-photo-sync', msg: `Starting batch sync for ${trialsToScan.length} trial(s)...`, type: 'info' } }));
      }

      let totalHealed = 0;
      let totalAdded = 0;
      let processedCount = 0;

      for (const trial of trialsToScan) {
        processedCount++;
        if (!isSilent) {
          window.dispatchEvent(new CustomEvent('app:toast', { 
            detail: { 
              toastId: 'batch-photo-sync',
              msg: `Syncing photos for "${trial.FormulationName || 'Trial'}" (${processedCount}/${trialsToScan.length})...`, 
              type: 'info' 
            } 
          }));
        }

        const rawPhotoURLs = safeJsonParse(trial.PhotoURLs, []);
        let photoURLs = deduplicatePhotoList(rawPhotoURLs);
        const initialRawCount = rawPhotoURLs.length;

        const brokenPhotos = photoURLs.filter(p => isPhotoBroken(p) && !p.deleted).map(p => ({
          date: p.date || '',
          label: p.label || '',
          tag: p.tag || ''
        }));

        const projectObj = state.projects?.find(p => String(p.ID) === String(trial.ProjectID));
        const projectName = projectObj ? projectObj.Name : '';

        const result = await apiCall('listTrialPhotosFromDrive', {
          trialId: trial.ID,
          formulation: trial.FormulationName,
          date: trial.Date,
          dosage: trial.Dosage || '',
          category: trial.Category || '',
          projectId: trial.ProjectID || '',
          projectName: projectName,
          potLabel: trial.PotLabel || '',
          plotNumber: trial.PlotNumber || '',
          brokenPhotos: brokenPhotos
        }, false, getAppState);

        if (result && result.success && result.photos && result.photos.length > 0) {
          const images = result.photos.filter(f => /\.(jpg|jpeg|png|gif|webp|bmp|heic|heif|tif|tiff)$/i.test(f.name));
          if (images.length > 0) {
            images.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

            // Gather all tombstoned / user-deleted identifiers
            const deletedDriveIds = new Set(safeJsonParse(trial.DeletedPhotoDriveIDs, []));
            photoURLs.forEach(p => {
              if (p && typeof p === 'object' && p.deleted) {
                const id = p.driveId || p.fileId || p.driveFileId || getDriveFileId(p.url || p.src || p.fileUrl);
                if (id) deletedDriveIds.add(id);
                if (p.fileName) deletedDriveIds.add(p.fileName);
              }
            });

            const brokenPhotoIndices = [];
            photoURLs.forEach((p, idx) => {
              if (isPhotoBroken(p) && !p.deleted) {
                brokenPhotoIndices.push(idx);
              }
            });

            let localHealed = 0;
            let localAdded = 0;

            images.forEach(img => {
              // STRICT SAFETY GUARD: Never restore user-deleted photo
              if (deletedDriveIds.has(img.id) || (img.name && deletedDriveIds.has(img.name))) {
                return;
              }

              // Smart parsing from filename using parsePhotoInfoFromFilename
              const info = parsePhotoInfoFromFilename(img.name, trial.Date);
              let photoDate = info.date ? info.date.split('T')[0] : (img.createdTime ? img.createdTime.split('T')[0] : new Date().toISOString().split('T')[0]);
              const parsedTag = info.tag || 'Field Observation';
              const parsedLabel = info.label || 'Field Observation';
              const parsedDaa = info.daa;
              const normDriveLabel = (parsedTag !== 'Field Observation' ? parsedTag : parsedLabel).toLowerCase().replace(/[^a-z0-9]/g, '');
              const webViewUrl = `https://drive.google.com/uc?export=view&id=${img.id}`;

              // Find if there is an existing entry matching this drive ID, filename, or identical timestamp + label
              const existingPhoto = photoURLs.find(p => 
                p.driveId === img.id || 
                p.fileId === img.id || 
                p.driveFileId === img.id || 
                getDriveFileId(p.url || p.src) === img.id ||
                (p.fileName && img.name && p.fileName.toLowerCase() === img.name.toLowerCase()) ||
                (p.date && photoDate && p.date === photoDate && (
                  (p.daa !== undefined && parsedDaa !== undefined && Number(p.daa) === Number(parsedDaa)) ||
                  (p.label && parsedLabel && (p.label || '').toLowerCase().replace(/[^a-z0-9]/g, '') === normDriveLabel)
                ))
              );

              if (existingPhoto) {
                if (existingPhoto.deleted) {
                  // Photo was marked deleted — NEVER resurrect it!
                  return;
                } else if (isPhotoBroken(existingPhoto) || !existingPhoto.url || existingPhoto.url.includes('[base64-removed]')) {
                  existingPhoto.url = webViewUrl;
                  existingPhoto.driveId = img.id;
                  existingPhoto.fileName = img.name;
                  existingPhoto.importedFrom = 'Drive';
                  if (!existingPhoto.date && photoDate) existingPhoto.date = photoDate;
                  localHealed++;
                  totalHealed++;
                }
                return;
              }

              let healed = false;
              for (let i = 0; i < photoURLs.length; i++) {
                const p = photoURLs[i];
                if (isPhotoBroken(p) && !p.deleted) {
                  const normExistingLabel = (p.label || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                  const normExistingTag = (p.tag || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                  
                  const isMatch = (normExistingLabel && normDriveLabel && (
                    normExistingLabel.indexOf(normDriveLabel) !== -1 ||
                    normDriveLabel.indexOf(normExistingLabel) !== -1
                  )) || (normExistingTag && normDriveLabel && (
                    normExistingTag.indexOf(normDriveLabel) !== -1 ||
                    normDriveLabel.indexOf(normExistingTag) !== -1
                  ));

                  if (isMatch) {
                    p.url = webViewUrl;
                    p.driveId = img.id;
                    p.fileName = img.name;
                    p.importedFrom = 'Drive';
                    if (!p.date && photoDate) p.date = photoDate;
                    healed = true;
                    localHealed++;
                    totalHealed++;
                    const idxInBroken = brokenPhotoIndices.indexOf(i);
                    if (idxInBroken !== -1) {
                      brokenPhotoIndices.splice(idxInBroken, 1);
                    }
                    break;
                  }
                }
              }

              if (!healed && brokenPhotoIndices.length > 0) {
                const targetIdx = brokenPhotoIndices.shift();
                const p = photoURLs[targetIdx];
                p.url = webViewUrl;
                p.driveId = img.id;
                p.fileName = img.name;
                p.importedFrom = 'Drive';
                if (!p.date && photoDate) p.date = photoDate;
                healed = true;
                localHealed++;
                totalHealed++;
              }

              if (!healed && !healOnly) {
                const isAlreadyPresent = photoURLs.some(p => 
                  p.driveId === img.id || 
                  p.fileId === img.id || 
                  p.fileName === img.name ||
                  getDriveFileId(p.url || p.src) === img.id ||
                  (p.date && photoDate && p.date === photoDate && (
                    (p.daa !== undefined && parsedDaa !== undefined && Number(p.daa) === Number(parsedDaa)) ||
                    (p.label && parsedLabel && (p.label || '').toLowerCase().replace(/[^a-z0-9]/g, '') === normDriveLabel)
                  ))
                );
                if (!isAlreadyPresent) {
                  photoURLs.push({
                    url: webViewUrl,
                    fileName: img.name,
                    date: photoDate,
                    label: parsedLabel,
                    importedFrom: 'Drive',
                    driveId: img.id,
                    tag: parsedTag,
                    daa: parsedDaa,
                    aiStatus: 'pending'
                  });
                  localAdded++;
                  totalAdded++;
                }
              }
            });

            // Clean duplicates across this trial
            const cleanPhotoURLs = deduplicatePhotoList(photoURLs);
            const duplicatesRemoved = Math.max(0, initialRawCount - (cleanPhotoURLs.length - localAdded));

            if (localHealed > 0 || localAdded > 0 || duplicatesRemoved > 0) {
              const updatedPhotoURLs = JSON.stringify(cleanPhotoURLs);
              const updatedTrial = { ...trial, PhotoURLs: updatedPhotoURLs };

              updateState({ trials: getAppState().trials.map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });

              await updateTrial({
                ID: trial.ID,
                PhotoURLs: updatedPhotoURLs
              }, getAppState);
            }
          }
        }
      }

      if (totalHealed > 0 || totalAdded > 0) {
        if (!isSilent) {
          window.dispatchEvent(new CustomEvent('app:toast', { 
            detail: { 
              toastId: 'batch-photo-sync',
              msg: `Batch sync complete! Restored ${totalHealed} photo(s) and added ${totalAdded} photo(s) across trials!`, 
              type: 'success' 
            } 
          }));
        } else {
          console.log(`[AutoHeal] Silent sync healed ${totalHealed} photo(s), added ${totalAdded} photo(s).`);
        }
      } else {
        if (!isSilent) {
          window.dispatchEvent(new CustomEvent('app:toast', { detail: { toastId: 'batch-photo-sync', msg: 'Batch sync complete. All photo URLs are up to date.', type: 'info' } }));
        }
      }
    } catch (err) {
      console.error('Batch sync photos error:', err);
      if (!isSilent) {
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { toastId: 'batch-photo-sync', msg: `Batch sync failed: ${err.message}`, type: 'error' } }));
      }
    } finally {
      setSyncingAllPhotos(false);
    }
  };

  const handlePrecacheOfflinePhotos = useCallback(async () => {
    const trialsToCache = filteredTrials.length > 0 ? filteredTrials : (state.trials || []);
    if (trialsToCache.length === 0) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'No trials found to cache for offline use.', type: 'info' } }));
      return;
    }

    setPrecachingOfflinePhotos(true);
    window.dispatchEvent(new CustomEvent('app:toast', { 
      detail: { 
        toastId: 'offline-precache',
        msg: `Caching field photos for ${trialsToCache.length} trial plots...`, 
        type: 'info' 
      } 
    }));

    try {
      const res = await prefetchTrialPhotos(trialsToCache, (p) => {
        if (p.current % 5 === 0 || p.current === p.total) {
          window.dispatchEvent(new CustomEvent('app:toast', { 
            detail: { 
              toastId: 'offline-precache',
              msg: `Downloading field photos: ${p.current}/${p.total} (${p.percent}%)...`, 
              type: 'info' 
            } 
          }));
        }
      });

      window.dispatchEvent(new CustomEvent('app:toast', { 
        detail: { 
          toastId: 'offline-precache',
          msg: `✓ ${res.cachedCount} photos stored in offline cache! Ready for zero-coverage field work.`, 
          type: 'success' 
        } 
      }));
    } catch (err) {
      console.error(err);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Offline photo caching encountered an issue: ' + err.message, type: 'error' } }));
    } finally {
      setPrecachingOfflinePhotos(false);
    }
  }, [filteredTrials, state.trials]);

  const handleAnalyzeAllPhotos = async (specificTrial = null) => {
    const targetTrial = (specificTrial && specificTrial.ID) ? specificTrial : activeTrial;
    if (!targetTrial) return;

    // Scan only the photos belonging to this respective trial
    const allTrials = [targetTrial];

    // Collect all photos with their DAA calculated from photo date vs trial date
    const photosToAnalyze = [];
    const daaCoverageMap = new Map(); // trialId -> Set of DAAs

    allTrials.forEach(trial => {
      const photos = safeJsonParse(trial.PhotoURLs, []);
      const existingObs = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []), trial.Category || activeCategory, true);
      const existingDAAs = new Set(existingObs.map(o => o.daa));
      daaCoverageMap.set(trial.ID, existingDAAs);

      photos.forEach((photo, idx) => {
        const src = resolvePhotoSrc(photo);
        if (!src) return;

        // Calculate DAA from photo date
        const daa = calculateDAA(photo.date, trial.Date);

        photosToAnalyze.push({
          imageData: src,
          trialId: trial.ID,
          treatment: trial.FormulationName,
          daa,
          rep: trial.Replication || 1,
          trialDate: trial.Date,
          photoDate: photo.date,
          category: trial.Category || activeCategory,
        });
      });
    });

    if (photosToAnalyze.length === 0) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'No photos found to analyze', type: 'warning' } }));
      return;
    }

    // Sort photos by date to process chronologically
    photosToAnalyze.sort((a, b) => new Date(a.photoDate || 0) - new Date(b.photoDate || 0));

    setAiBatchModalOpen(false);
    setAiBatchRunning(true);
    setAiBatchProgress({ current: 0, total: photosToAnalyze.length, message: `Analyzing ${photosToAnalyze.length} photos across ${allTrials.length} trials...` });

    const analyzedDAAs = new Map(); // trialId -> Set of DAAs analyzed

    await analyzePhotosBatch(
      photosToAnalyze,
      ({ current, total, trialId, imageData, message }) => {
        setAiBatchProgress({ current, total, message });
        if (trialId && imageData) {
          updatePhotoAiStatus(trialId, imageData, 'processing');
        }
      },
      async ({ trialId, daa, data, photoDate, imageData, success, error }) => {
        const trial = getAppState().trials.find(t => t.ID === trialId);
        if (trial) {
          if (success && data) {
            let batchWx = null;
            if (trial.Lat && trial.Lon) {
              batchWx = await fetchObservationWeather(trial.Lat, trial.Lon, photoDate, trial.Date, getAppState, { category: trial.Category || activeCategory }).catch(() => null);
            }
            await createObservationFromAI(trial, daa, data, photoDate, imageData, batchWx);
            await updatePhotoAiStatus(trialId, imageData, 'completed', '', data, batchWx);
          } else {
            await updatePhotoAiStatus(trialId, imageData, 'failed', error || 'AI analysis skipped');
          }
          if (!analyzedDAAs.has(trialId)) analyzedDAAs.set(trialId, new Set());
          analyzedDAAs.get(trialId).add(daa);
        }
      }
    );

    // Build summary of DAA coverage
    let summaryMsg = `Complete! ${photosToAnalyze.length} photos analyzed.`;
    const coverageDetails = [];
    allTrials.forEach(trial => {
      const prevDAAs = daaCoverageMap.get(trial.ID) || new Set();
      const newDAAs = analyzedDAAs.get(trial.ID) || new Set();
      const addedCount = [...newDAAs].filter(d => !prevDAAs.has(d)).length;
      const allDAAs = new Set([...prevDAAs, ...newDAAs]);
      if (addedCount > 0) {
        coverageDetails.push(`${trial.FormulationName}: ${addedCount} new DAA observations`);
      }
    });

    setAiBatchRunning(false);
    setAiBatchProgress({ current: photosToAnalyze.length, total: photosToAnalyze.length, message: summaryMsg });

    if (coverageDetails.length > 0) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `${summaryMsg} ${coverageDetails.join(', ')}`, type: 'success' } }));
    } else {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: summaryMsg, type: 'success' } }));
    }

    setTimeout(() => setAiBatchProgress({ current: 0, total: 0, message: '' }), 5000);
  };

  const updatePhotoAiStatus = useCallback(async (trialId, photoSrc, status, errorMsg = '', aiData = null, photoWeather = null) => {
    const currentTrials = getAppState().trials || [];
    const trial = currentTrials.find(t => t.ID === trialId);
    if (!trial) return;
    const photos = safeJsonParse(trial.PhotoURLs, []);
    const targetDriveId = getDriveFileId(photoSrc);
    let matched = false;
    const updatedPhotos = photos.map(p => {
      const pObj = typeof p === 'string' ? { url: p } : p;
      const src = resolvePhotoSrc(pObj);
      const pDriveId = pObj.driveId || pObj.fileId || getDriveFileId(pObj.url || pObj.src || src);
      const isMatch = (
        (photoSrc && src === photoSrc) ||
        (pObj.tempId && pObj.tempId === photoSrc) ||
        (targetDriveId && pDriveId && targetDriveId === pDriveId) ||
        (photoSrc && src && typeof photoSrc === 'string' && typeof src === 'string' && (photoSrc.includes(src) || src.includes(photoSrc)))
      );
      if (isMatch) {
        matched = true;
        let compactAiData = null;
        if (aiData) {
          compactAiData = {
            weeds: aiData.weeds || aiData.targets || [],
            totalWeedCover: aiData.totalWeedCover ?? aiData.cover ?? null,
            confidence: aiData.confidence || null,
            notes: String(aiData.notes || aiData.efficacyAssessment || '').slice(0, 500)
          };
        }
        const isNonPlot = Boolean(
          aiData?.isValidPlotPhoto === false || 
          aiData?.isInvalidPlotPhoto === true ||
          (aiData?.efficacyAssessment && String(aiData.efficacyAssessment).toLowerCase().includes('precluded'))
        );
        return {
          ...pObj,
          aiStatus: status,
          aiError: errorMsg || '',
          ...(isNonPlot ? { isNonPlot: true } : {}),
          ...(status === 'failed' ? { aiFailedAt: Date.now() } : {}),
          ...(compactAiData ? { aiData: compactAiData } : {}),
          ...(photoWeather ? { weather: photoWeather } : {})
        };
      }
      return pObj;
    });

    // Also check WeedPhotosJSON in case photo belongs to weed gallery
    let weedPhotosUpdated = false;
    const weedPhotos = safeJsonParse(trial.WeedPhotosJSON, []);
    const updatedWeedPhotos = weedPhotos.map(p => {
      const pObj = typeof p === 'string' ? { url: p } : p;
      const src = resolvePhotoSrc(pObj);
      const pDriveId = pObj.driveId || pObj.fileId || getDriveFileId(pObj.url || pObj.src || src);
      const isMatch = (
        (photoSrc && src === photoSrc) ||
        (pObj.tempId && pObj.tempId === photoSrc) ||
        (targetDriveId && pDriveId && targetDriveId === pDriveId) ||
        (photoSrc && src && typeof photoSrc === 'string' && typeof src === 'string' && (photoSrc.includes(src) || src.includes(photoSrc)))
      );
      if (isMatch) {
        weedPhotosUpdated = true;
        const isNonPlot = Boolean(
          aiData?.isValidPlotPhoto === false || 
          aiData?.isInvalidPlotPhoto === true ||
          (aiData?.efficacyAssessment && String(aiData.efficacyAssessment).toLowerCase().includes('precluded'))
        );
        return {
          ...pObj,
          aiStatus: status,
          aiError: errorMsg || '',
          ...(isNonPlot ? { isNonPlot: true } : {})
        };
      }
      return pObj;
    });

    // Fallback: If no exact match found and status is resolved, update the last photo that was processing/pending
    if (!matched && updatedPhotos.length > 0 && (status === 'completed' || status === 'failed')) {
      for (let i = updatedPhotos.length - 1; i >= 0; i--) {
        if (updatedPhotos[i].aiStatus === 'processing' || updatedPhotos[i].aiStatus === 'pending') {
          const isNonPlot = Boolean(
            aiData?.isValidPlotPhoto === false || 
            aiData?.isInvalidPlotPhoto === true ||
            (aiData?.efficacyAssessment && String(aiData.efficacyAssessment).toLowerCase().includes('precluded'))
          );
          updatedPhotos[i] = {
            ...updatedPhotos[i],
            aiStatus: status,
            aiError: errorMsg || '',
            ...(isNonPlot ? { isNonPlot: true } : {})
          };
          break;
        }
      }
    }

    const patch = { ID: trial.ID, PhotoURLs: JSON.stringify(updatedPhotos) };
    if (weedPhotosUpdated) {
      patch.WeedPhotosJSON = JSON.stringify(updatedWeedPhotos);
    }
    const updatedTrial = { ...trial, ...patch };
    updateState({ trials: currentTrials.map(t => t.ID === trialId ? updatedTrial : t) });
    if (getAppState().activeTrial?.ID === trialId || activeTrial?.ID === trialId) {
      setActiveTrial(updatedTrial);
    }
    try {
      await updateTrial(patch, getAppState);
    } catch (e) {
      console.error('Failed to update photo AI status:', e);
    }
  }, [getAppState, updateState, activeTrial]);

  const handleAnalyzeSinglePhoto = async (photoSrc, photoDate) => {
    if (!activeTrial || aiGenRunning) return;
    setAiGenRunning(photoSrc || true);
    const daa = calculateDAA(photoDate, activeTrial.Date);

    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Analyzing photo with AI (DAA ${daa})...`, type: 'info' } }));
    try {
      await updatePhotoAiStatus(activeTrial.ID, photoSrc, 'processing');
      const result = await analyzePhoto(photoSrc, {
        category: activeTrial.Category || activeCategory, // Ensure category context for AI analysis
        treatment: activeTrial.FormulationName,
        trialDesign: activeTrial.TrialDesign || (activeTrial.PotLabel ? 'PotTrial' : 'FieldTrial'),
        crop: activeTrial.Crop || activeTrial.CropName || '',
        daa,
        rep: activeTrial.Replication || 1,
      }, (msg) => window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg, type: 'info' } })));

      if (result.success) {
        let singleWx = null;
        if (activeTrial.Lat && activeTrial.Lon) {
          singleWx = await fetchObservationWeather(activeTrial.Lat, activeTrial.Lon, photoDate, activeTrial.Date, getAppState, { category: activeTrial.Category || activeCategory }).catch(() => null);
        }
        await createObservationFromAI(activeTrial, daa, result.data, photoDate, photoSrc, singleWx);
        await updatePhotoAiStatus(activeTrial.ID, photoSrc, 'completed', '', result.data, singleWx);
        const wxSummary = singleWx?.intervalSummary ? ` [${singleWx.intervalSummary}]` : '';
        const targetCount = result.data.weeds?.length || result.data.weedDetails?.length || result.data.targets?.length || 0;
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `AI complete! Detected ${targetCount} targets at DAA ${daa}${wxSummary}. Observation saved.`, type: singleWx?.rainfastnessRisk === 'HIGH' ? 'warning' : 'success' } }));
      } else {
        await updatePhotoAiStatus(activeTrial.ID, photoSrc, 'failed', result.error || 'AI analysis skipped');
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI analysis failed: ' + (result.error || 'Unknown error'), type: 'error' } }));
      }
    } catch (e) {
      await updatePhotoAiStatus(activeTrial.ID, photoSrc, 'failed', e.message);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI analysis error: ' + e.message, type: 'error' } }));
    } finally {
      setAiGenRunning(false);
    }
  };

  // ── AUTOMATIC BACKGROUND PHOTO AI HEALER ─────────────────────────
  const isAutoHealingRef = useRef(false);
  const isPausedRef = useRef(false);
  const isCancelledRef = useRef(false);
  const [autoHealProgress, setAutoHealProgress] = useState(null);
  const [isAutoHealingPaused, setIsAutoHealingPaused] = useState(false);

  const analyzeTrialPhoto = useCallback(async (trial, photo) => {
    const photoSrc = resolvePhotoSrc(photo);
    if (!trial || !photoSrc) return { success: false, error: 'No photo source' };
    const effectiveTrialDate = trial.Date || trial.StartDate || trial.CreatedAt || (trial.ProjectID ? (getAppState().projects?.find(p => p.ID === trial.ProjectID)?.StartDate || getAppState().projects?.find(p => p.ID === trial.ProjectID)?.Date) : null);
    const photoDate = photo.date || effectiveTrialDate || toDatetimeLocal(new Date());
    const daa = (photo.daa !== undefined && photo.daa !== null && !isNaN(Number(photo.daa)))
      ? Number(photo.daa)
      : calculateDAA(photoDate, effectiveTrialDate);

    await updatePhotoAiStatus(trial.ID, photoSrc, 'processing');
    try {
      const result = await analyzePhoto(photoSrc, {
        category: trial.Category || activeCategory,
        treatment: trial.FormulationName,
        trialDesign: trial.TrialDesign || (trial.PotLabel ? 'PotTrial' : 'FieldTrial'),
        crop: trial.Crop || trial.CropName || '',
        daa,
        rep: trial.Replication || 1,
        photoTag: photo.tag || ''
      });

      if (result.success && result.data) {
        let singleWx = null;
        if (trial.Lat && trial.Lon) {
          singleWx = await fetchObservationWeather(trial.Lat, trial.Lon, photoDate, effectiveTrialDate || photoDate, getAppState, { category: trial.Category || activeCategory }).catch(() => null);
        }
        await createObservationFromAI(trial, daa, result.data, photoDate, photoSrc, singleWx);
        await updatePhotoAiStatus(trial.ID, photoSrc, 'completed', '', result.data, singleWx);
        return { success: true };
      } else {
        await updatePhotoAiStatus(trial.ID, photoSrc, 'failed', result.error || 'AI analysis skipped');
        return { success: false, error: result.error };
      }
    } catch (e) {
      await updatePhotoAiStatus(trial.ID, photoSrc, 'failed', e.message);
      return { success: false, error: e.message };
    }
  }, [activeCategory, getAppState, createObservationFromAI, updatePhotoAiStatus]);

  const findPhotosNeedingObservation = useCallback(() => {
    const trials = getAppState().trials || [];
    const candidates = [];
    const seen = new Set();

    for (const trial of trials) {
      const trialCat = trial.Category || activeCategory;
      const p1 = safeJsonParse(trial.PhotoURLs, []);
      const p2 = safeJsonParse(trial.WeedPhotosJSON, []);
      const allPhotos = [
        ...(Array.isArray(p1) ? p1 : []),
        ...(Array.isArray(p2) ? p2 : [])
      ];

      const efficacyData = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []), trialCat, true);

      for (const p of allPhotos) {
        const pObj = typeof p === 'string' ? { url: p } : p;
        const src = resolvePhotoSrc(pObj);
        if (!src) continue;

        const uniqueKey = `${trial.ID}_${src}`;
        if (seen.has(uniqueKey)) continue;

        const pDriveId = pObj.driveId || pObj.fileId || getDriveFileId(pObj.url || pObj.src || src);
        const pDateKey = pObj.date ? toDateKey(pObj.date) : null;
        const effectiveTrialDate = trial.Date || trial.StartDate || trial.CreatedAt || (trial.ProjectID ? (getAppState().projects?.find(p => p.ID === trial.ProjectID)?.StartDate || getAppState().projects?.find(p => p.ID === trial.ProjectID)?.Date) : null);
        const pDaa = (pObj.daa !== undefined && pObj.daa !== null && !isNaN(Number(pObj.daa)))
          ? Number(pObj.daa)
          : ((pObj.date && effectiveTrialDate) ? calculateDAA(pObj.date, effectiveTrialDate) : null);

        // Check if an observation is already linked to or matching this photo
        const hasMatchingObs = efficacyData.some(obs => {
          if (obs.isInvalid) return false;
          const obsUrls = String(obs.photoUrl || '');
          if (src && (obsUrls.includes(src) || src.includes(obsUrls))) return true;
          if (pDriveId && obsUrls.includes(pDriveId)) return true;
          const obsDateKey = obs.date ? toDateKey(obs.date) : null;
          if (pDateKey && obsDateKey && pDateKey === obsDateKey) return true;
          if (pDaa !== null && Number(obs.daa) === Number(pDaa)) return true;
          return false;
        });

        const isCompleted = pObj.aiStatus === 'completed';
        if (isCompleted) {
          // Photo has already been successfully analyzed by AI — do not re-process!
          continue;
        }

        const isFailed = pObj.aiStatus === 'failed';
        // Avoid auto-retrying photos that failed recently (within 10 minutes) during background scans
        if (isFailed && pObj.aiFailedAt && (Date.now() - pObj.aiFailedAt) < 600000) {
          continue;
        }

        const isPending = pObj.aiStatus === 'pending';
        // Old photos captured before AI status or never processed
        const isOldUnprocessedPhoto = !pObj.aiStatus && !hasMatchingObs;

        if (isPending || isOldUnprocessedPhoto || isFailed) {
          seen.add(uniqueKey);
          candidates.push({
            trial,
            photo: pObj,
            hasMatchingObs,
            reason: isFailed ? 'failed' : (isPending ? 'pending' : 'unprocessed')
          });
        }
      }
    }

    // Sort: most recent photo dates first so latest trials get observations right away
    candidates.sort((a, b) => {
      const dateA = new Date(a.photo?.date || a.trial?.Date || 0).getTime();
      const dateB = new Date(b.photo?.date || b.trial?.Date || 0).getTime();
      return dateB - dateA;
    });

    return candidates;
  }, [activeCategory, getAppState]);

  const runAutoPhotoHealer = useCallback(async (manual = false) => {
    if (isAutoHealingRef.current) return;
    const candidates = findPhotosNeedingObservation();
    if (candidates.length === 0) {
      if (manual) {
        window.dispatchEvent(new CustomEvent('app:toast', {
          detail: { msg: '✓ All captured photos already have observations!', type: 'success' }
        }));
      }
      return;
    }

    isAutoHealingRef.current = true;
    isCancelledRef.current = false;
    isPausedRef.current = false;
    setIsAutoHealingPaused(false);
    setAutoHealProgress({ current: 0, total: candidates.length });
    console.log(`[AutoPhotoHealer] Starting background auto-analysis for ${candidates.length} photo(s)...`);
    let completed = 0;

    for (let i = 0; i < candidates.length; i++) {
      if (isCancelledRef.current) {
        console.log('[AutoPhotoHealer] Stopped by user.');
        break;
      }

      // Thermal protection: pause heavy background AI/network analysis while camera sensor is open,
      // and resume automatically the moment the camera closes.
      while ((isPausedRef.current || (typeof document !== 'undefined' && document.body.classList.contains('camera-active'))) && !isCancelledRef.current) {
        await new Promise(r => setTimeout(r, 1000));
      }
      if (isCancelledRef.current) break;

      const currentTrials = getAppState().trials || [];
      const { trial, photo } = candidates[i];
      const freshTrial = currentTrials.find(t => t.ID === trial.ID) || trial;
      const freshPhotos = [
        ...safeJsonParse(freshTrial.PhotoURLs, []),
        ...safeJsonParse(freshTrial.WeedPhotosJSON, [])
      ];
      const pSrc = resolvePhotoSrc(photo);
      const targetDriveId = getDriveFileId(pSrc);
      const freshP = freshPhotos.find(p => {
        const s = resolvePhotoSrc(p);
        const pDriveId = p.driveId || p.fileId || getDriveFileId(p.url || p.src || s);
        return (pSrc && s === pSrc) || (targetDriveId && pDriveId && targetDriveId === pDriveId);
      });

      // Re-verify if observation was already added by another process
      const freshEffData = validateEfficacyData(safeJsonParse(freshTrial.EfficacyDataJSON, []), freshTrial.Category || activeCategory, true);
      const freshDateKey = photo.date ? toDateKey(photo.date) : null;
      const effectiveFreshDate = freshTrial.Date || freshTrial.StartDate || freshTrial.CreatedAt || (freshTrial.ProjectID ? (getAppState().projects?.find(p => p.ID === freshTrial.ProjectID)?.StartDate || getAppState().projects?.find(p => p.ID === freshTrial.ProjectID)?.Date) : null);
      const freshDaa = (photo.daa !== undefined && photo.daa !== null && !isNaN(Number(photo.daa)))
        ? Number(photo.daa)
        : ((photo.date && effectiveFreshDate) ? calculateDAA(photo.date, effectiveFreshDate) : null);
      const alreadyHasObs = freshEffData.some(obs => {
        if (obs.isInvalid) return false;
        const obsUrls = String(obs.photoUrl || '');
        if (pSrc && (obsUrls.includes(pSrc) || pSrc.includes(obsUrls))) return true;
        if (targetDriveId && obsUrls.includes(targetDriveId)) return true;
        const obsDateKey = obs.date ? toDateKey(obs.date) : null;
        if (freshDateKey && obsDateKey && freshDateKey === obsDateKey) return true;
        if (freshDaa !== null && Number(obs.daa) === Number(freshDaa)) return true;
        return false;
      });

      if (freshP && freshP.aiStatus === 'completed') {
        completed++;
        setAutoHealProgress({ current: completed, total: candidates.length });
        continue;
      }

      setAutoHealProgress({
        current: completed + 1,
        total: candidates.length,
        trialName: freshTrial.FormulationName || 'Trial'
      });

      const res = await analyzeTrialPhoto(freshTrial, freshP || photo);
      if (res.success) {
        completed++;
      } else {
        const errStr = String(res.error || '').toLowerCase();
        if (errStr.includes('429') || errStr.includes('quota') || errStr.includes('exhausted') || errStr.includes('high demand') || errStr.includes('unavailable')) {
          console.warn('[AutoPhotoHealer] AI rate limit, quota, or service demand reached. Pausing background auto-analysis.');
          break;
        }
      }

      if (i < candidates.length - 1) {
        await new Promise(r => setTimeout(r, 4500));
      }
    }

    isAutoHealingRef.current = false;
    setAutoHealProgress(null);
    setIsAutoHealingPaused(false);

    if (completed > 0) {
      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: {
          msg: `✓ Auto-Analysis Complete! Added observations for ${completed} photo(s).`,
          type: 'success'
        }
      }));
    }
  }, [findPhotosNeedingObservation, analyzeTrialPhoto, getAppState, activeCategory]);

  const runAutoPhotoHealerRef = useRef(runAutoPhotoHealer);
  runAutoPhotoHealerRef.current = runAutoPhotoHealer;

  useEffect(() => {
    // Only run once on page mount after initial data load has settled
    const timer = setTimeout(() => {
      if (runAutoPhotoHealerRef.current) {
        runAutoPhotoHealerRef.current(false);
      }
    }, 6000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && (document.hidden || document.body.classList.contains('camera-active'))) {
        return;
      }
      if (!isAutoHealingRef.current && navigator.onLine) {
        const candidates = findPhotosNeedingObservation();
        if (candidates.length > 0 && runAutoPhotoHealerRef.current) {
          runAutoPhotoHealerRef.current(false);
        }
      }
    }, 300000);
    return () => clearInterval(interval);
  }, [findPhotosNeedingObservation]);

  useEffect(() => {
    window.autoHealTrialPhotos = () => runAutoPhotoHealer(true);
    return () => { delete window.autoHealTrialPhotos; };
  }, [runAutoPhotoHealer]);

  // ── AUTOMATIC DRIVE PHOTO RECONCILER (Fail-safe for continuous clicking) ──
  const reconcileUnuploadedPhotos = useCallback(() => {
    const trials = getAppState().trials || [];
    const currentQueue = getAppState().syncQueue || [];
    const queuedTempIds = new Set(
      currentQueue.map(q => q.photo?.tempId || q.id).filter(Boolean)
    );
    const newQueueItems = [];

    trials.forEach(trial => {
      ['PhotoURLs', 'WeedPhotosJSON'].forEach(field => {
        const pList = safeJsonParse(trial[field], []);
        pList.forEach(p => {
          const pObj = typeof p === 'string' ? { url: p } : p;
          const urlStr = String(pObj.url || '');
          const hasDriveUrl = (
            urlStr.includes('drive.google.com') ||
            urlStr.includes('googleusercontent.com') ||
            pObj.driveId ||
            pObj.fileId ||
            (urlStr.startsWith('http') && !urlStr.includes('localhost'))
          );
          const hasLocalData = (pObj.fileData && pObj.fileData.length > 50) || (urlStr.startsWith('data:image'));

          if (!hasDriveUrl && hasLocalData) {
            const tempId = pObj.tempId || `heal_${trial.ID}_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
            if (!queuedTempIds.has(tempId) && !queuedTempIds.has(`sync_${tempId}`)) {
              queuedTempIds.add(tempId);
              queuedTempIds.add(`sync_${tempId}`);
              const syncItem = {
                id: `sync_${tempId}`,
                type: field === 'WeedPhotosJSON' ? 'weed_upload' : 'general_upload',
                status: 'pending',
                trialId: trial.ID,
                timestamp: Date.now(),
                photo: {
                  tempId: tempId,
                  fileData: pObj.fileData || pObj.url,
                  mimeType: 'image/jpeg',
                  fileName: `reconciled_${trial.ID}_${Date.now()}.jpg`,
                  date: pObj.date || trial.Date || new Date().toISOString().split('T')[0],
                  label: pObj.label || 'Recovered Field Photo'
                },
                attempts: 0
              };
              newQueueItems.push(syncItem);
            }
          }
        });
      });
    });

    if (newQueueItems.length > 0) {
      console.log(`[DriveReconciler] Auto-healed ${newQueueItems.length} photo(s) missing Drive URLs. Queuing for upload...`);
      const updatedQueue = [...currentQueue, ...newQueueItems];
      updateState({ syncQueue: updatedQueue });
      saveSyncQueueOffline(updatedQueue).catch(console.error);
      if (typeof window !== 'undefined' && typeof window.processSyncQueue === 'function') {
        setTimeout(() => window.processSyncQueue(), 500);
      }
    }
  }, [getAppState, updateState]);

  useEffect(() => {
    // Reconcile and heal any photos that previously failed to upload to Google Drive
    const timer = setTimeout(() => {
      reconcileUnuploadedPhotos();
    }, 2000);

    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && (document.hidden || document.body.classList.contains('camera-active'))) {
        return;
      }
      if (navigator.onLine) {
        reconcileUnuploadedPhotos();
      }
    }, 60000); // Check every 60 seconds

    const handleOnline = () => {
      setTimeout(() => reconcileUnuploadedPhotos(), 1000);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        reconcileUnuploadedPhotos();
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [reconcileUnuploadedPhotos]);

  // ── AI SUMMARY GENERATION ─────────────────────────────────────────
  const generateAISummary = async (trial = activeTrial) => {
    if (!trial) return;
    const efficacyData = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []), trial.Category || activeCategory, true);
    if (efficacyData.length < 2) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Need at least 2 observations to generate summary', type: 'warning' } }));
      return;
    }

    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Generating AI trial summary...', type: 'info' } }));

    const sorted = [...efficacyData].sort((a, b) => (a.daa ?? 0) - (b.daa ?? 0));
    const baseline = sorted[0];
    const latest = sorted[sorted.length - 1];
    const primaryObsField = getPrimaryObservationField(activeCategory);
    const baseVal = parseFloat(baseline?.[primaryObsField] ?? 100) || 100;
    const finalVal = parseFloat(latest?.[primaryObsField] ?? 0) || 0;
    const wce = calculateEfficacy(activeCategory, finalVal, baseVal);
    const metricLabel = catConfig.primaryMetric.label;
    const metricKey = catConfig.primaryMetric.key;

    // Collect all unique weed species/targets across all observations
    const allSpecies = new Set();
    const speciesControlStatus = {};
    const baselineDaaVal = sorted.length > 0 ? (sorted[0].daa ?? 0) : 0;
    sorted.forEach(obs => {
      (obs.weedDetails || []).forEach(wd => {
        const canonicalSp = canonicalizeWeedSpecies(wd.species);
        allSpecies.add(canonicalSp);
        if (!speciesControlStatus[canonicalSp]) {
          speciesControlStatus[canonicalSp] = { initial: wd.cover, final: wd.cover, status: wd.status, firstDaa: obs.daa ?? 0 };
        } else {
          speciesControlStatus[canonicalSp].final = wd.cover;
          speciesControlStatus[canonicalSp].status = wd.status;
        }
      });
    });

    // Build summary text
    const daysTracked = latest.daa - baseline.daa;
    let controlRating = 'Poor';
    if (activeCategory === 'nutrition' || activeCategory === 'biostimulant') {
      controlRating = wce >= 15 ? 'Excellent' : wce >= 8 ? 'Good' : wce >= 3 ? 'Fair' : 'Poor';
    } else {
      controlRating = wce >= 85 ? 'Excellent' : wce >= 70 ? 'Good' : wce >= 50 ? 'Fair' : 'Poor';
    }

    let summaryText = `**${catConfig.name} Trial Summary**\n`;
    summaryText += `Treatment: ${trial.FormulationName || 'Unknown'}\n`;
    summaryText += `Duration: ${daysTracked} days (DAA ${baseline.daa} to ${latest.daa})\n`;
    summaryText += `Initial ${metricLabel}: ${baseVal.toFixed(1)}${catConfig.primaryMetric.unit || ''} → Final: ${finalVal.toFixed(1)}${catConfig.primaryMetric.unit || ''}\n`;
    summaryText += `${metricLabel} (${metricKey}): ${wce.toFixed(1)}% - ${controlRating} Rating\n\n`;

    summaryText += `**Targets Observed:** ${Array.from(allSpecies).join(', ') || 'None identified'}\n`;
    summaryText += `**Status by Target:**\n`;
    Object.entries(speciesControlStatus).forEach(([sp, data]) => {
      const presentAtBaseline = (data.firstDaa ?? 0) <= baselineDaaVal;
      if (presentAtBaseline && data.initial > 0) {
        const spEfficacy = (activeCategory === 'nutrition' || activeCategory === 'biostimulant'
           ? ((data.final / data.initial - 1) * 100).toFixed(0)
           : ((1 - data.final / data.initial) * 100).toFixed(0));
        summaryText += `- ${sp}: ${data.initial}% → ${data.final}% (${metricKey}: ${spEfficacy}%, Status: ${data.status || 'Unknown'})\n`;
      } else if (!presentAtBaseline) {
        summaryText += `- ${sp}: First detected at DAA ${data.firstDaa} as ${data.status || 'controlled'} (not at baseline)\n`;
      } else {
        summaryText += `- ${sp}: ${data.initial}% → ${data.final}% (Status: ${data.status || 'Unknown'})\n`;
      }
    });

    summaryText += `\n**Conclusion:** `;
    if (activeCategory === 'nutrition' || activeCategory === 'biostimulant') {
      if (wce >= 15) {
        summaryText += `The treatment demonstrated excellent growth and yield enhancement with sustained improvement throughout the trial period.`;
      } else if (wce >= 8) {
        summaryText += `The treatment provided good growth enhancement with significant improvement over control.`;
      } else if (wce >= 3) {
        summaryText += `Moderate improvement observed. Consider refining rate or timing for optimization.`;
      } else {
        summaryText += `Limited improvement observed. Review application details or soil factors.`;
      }
    } else {
      if (wce >= 85) {
        summaryText += `The treatment demonstrated excellent control efficacy with sustained suppression throughout the trial period.`;
      } else if (wce >= 70) {
        summaryText += `The treatment provided good control with significant reduction in pressure. Continued monitoring recommended.`;
      } else if (wce >= 50) {
        summaryText += `Moderate control observed. Consider reapplication or tank-mix options for improved efficacy.`;
      } else {
        summaryText += `Limited control observed. Review application timing, rate, or consider alternative chemistry.`;
      }
    }

    // Update trial with AI-generated conclusion
    const updated = { ...trial, Conclusion: summaryText };
    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    if (activeTrial?.ID === trial.ID) setActiveTrial(updated);

    try {
      await updateTrial({ ID: trial.ID, Conclusion: summaryText }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI summary generated and saved to Conclusions', type: 'success' } }));
    } catch (e) {
      console.error('Failed to save AI summary:', e);
    }
  };

  // ── BULK SELECT (Stable callbacks preserve TrialCard memoization) ─
  const toggleBulk = useCallback((id) => setSelectedForBulk(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; }), []);
  const clearBulk = useCallback(() => setSelectedForBulk(new Set()), []);
  const selectAllTrials = useCallback((trialsList) => setSelectedForBulk(prev => { const n = new Set(prev); trialsList.forEach(t => n.add(t.ID)); return n; }), []);
  const deselectAllTrials = useCallback((trialsList) => setSelectedForBulk(prev => { const n = new Set(prev); trialsList.forEach(t => n.delete(t.ID)); return n; }), []);
  const isAllSelected = (trialsList) => trialsList.length > 0 && trialsList.every(t => selectedForBulk.has(t.ID));
  const navigateToCompare = () => {
    // Filter selected trials to only include those from the active category
    const categoryFilteredTrials = trials.filter(t => 
      selectedForBulk.has(t.ID) && ((t.Category || 'herbicide') === activeCategory)
    );
    
    // Show warning if some trials were filtered out due to category mismatch
    if (categoryFilteredTrials.length < selectedForBulk.size) {
      const filteredOutCount = selectedForBulk.size - categoryFilteredTrials.length;
      window.dispatchEvent(new CustomEvent('app:toast', { 
        detail: { 
          msg: `${filteredOutCount} trial(s) from other categories excluded from comparison. Only ${activeCategory} trials can be compared.`, 
          type: 'warning' 
        } 
      }));
    }

    if (categoryFilteredTrials.length < 2) {
      window.dispatchEvent(new CustomEvent('app:toast', { 
        detail: { 
          msg: `At least 2 trials from the current (${activeCategory}) category are required for comparison.`, 
          type: 'warning' 
        } 
      }));
      return;
    }
    
    updateState({ selectedTrials: categoryFilteredTrials });
    navigate('/compare');
  };
  const handleBulkDelete = async () => {
    if (isViewer) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot delete trials.', type: 'error' } }));
      return;
    }
    if (!window.confirm(`Delete ${selectedForBulk.size} trial(s)?`)) return;
    const ids = Array.from(selectedForBulk);
    updateState({ trials: (getAppState().trials || state.trials || []).filter(t => !ids.includes(t.ID)) });
    clearBulk();
    for (const id of ids) { try { await deleteTrial({ ID: id }, getAppState); } catch (e) {} }
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `${ids.length} trial(s) deleted`, type: 'success' } }));
  };

  const handleBulkFinalize = async () => {
    if (isViewer) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot finalize trials.', type: 'error' } }));
      return;
    }
    if (!window.confirm(`Finalize ${selectedForBulk.size} trial(s)?`)) return;
    const ids = Array.from(selectedForBulk);
    const today = new Date().toISOString();
    const updated = (getAppState().trials || state.trials || []).map(t => ids.includes(t.ID) ? { ...t, IsCompleted: true, FinalizationDate: today } : t);
    updateState({ trials: updated });
    clearBulk();
    for (const id of ids) {
      try {
        await updateTrial({ ID: id, IsCompleted: true, FinalizationDate: today }, getAppState);
      } catch (e) {}
    }
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `${ids.length} trial(s) finalized`, type: 'success' } }));
  };

  // ── TRIAL CARD SORTING FOR PRINTING ──────────────────────────────
  const getTrialColNumber = (t) => {
    if (t.PotCol != null && t.PotCol !== '') {
      const m = String(t.PotCol).match(/(\d+)/);
      if (m) return parseInt(m[1], 10);
    }
    if (t.PotLabel) {
      const m = String(t.PotLabel).match(/C(\d+)/i) || String(t.PotLabel).match(/Col\s*(\d+)/i);
      if (m) return parseInt(m[1], 10);
    }
    if (t.PlotNumber) {
      const m = String(t.PlotNumber).match(/C(\d+)/i) || String(t.PlotNumber).match(/Col\s*(\d+)/i);
      if (m) return parseInt(m[1], 10);
    }
    return null;
  };

  const getTrialRowNumber = (t) => {
    if (t.PotRow != null && t.PotRow !== '') {
      const m = String(t.PotRow).match(/(\d+)/);
      if (m) return parseInt(m[1], 10);
    }
    if (t.PotLabel) {
      const m = String(t.PotLabel).match(/R(\d+)/i) || String(t.PotLabel).match(/Row\s*(\d+)/i);
      if (m) return parseInt(m[1], 10);
    }
    if (t.PlotNumber) {
      const m = String(t.PlotNumber).match(/R(\d+)/i) || String(t.PlotNumber).match(/Row\s*(\d+)/i);
      if (m) return parseInt(m[1], 10);
      const num = parseInt(String(t.PlotNumber).replace(/\D+/g, ''), 10);
      if (!isNaN(num)) return num;
    }
    if (t.Replication != null && t.Replication !== '') {
      const m = String(t.Replication).match(/(\d+)/);
      if (m) return parseInt(m[1], 10);
    }
    return null;
  };

  const getTrialRepNumber = (t) => {
    if (t.Replication != null && t.Replication !== '') {
      const m = String(t.Replication).match(/(\d+)/);
      if (m) return parseInt(m[1], 10);
    }
    return null;
  };

  const sortTrialsForCardPrinting = (list, mode = 'column', projects = []) => {
    return [...list].sort((a, b) => {
      // 1. Group by project if trials across multiple projects are selected
      if (String(a.ProjectID || '') !== String(b.ProjectID || '')) {
        const projA = projects.find(p => String(p.ID) === String(a.ProjectID))?.Name || String(a.ProjectID || '');
        const projB = projects.find(p => String(p.ID) === String(b.ProjectID))?.Name || String(b.ProjectID || '');
        const pCmp = projA.localeCompare(projB);
        if (pCmp !== 0) return pCmp;
      }

      const colA = getTrialColNumber(a);
      const colB = getTrialColNumber(b);
      const rowA = getTrialRowNumber(a);
      const rowB = getTrialRowNumber(b);
      const repA = getTrialRepNumber(a);
      const repB = getTrialRepNumber(b);

      if (mode === 'row') {
        // By Row: Row first, then Column
        if (rowA !== null && rowB !== null && rowA !== rowB) return rowA - rowB;
        if (colA !== null && colB !== null && colA !== colB) return colA - colB;
        if (repA !== null && repB !== null && repA !== repB) return repA - repB;
      } else if (mode === 'plot') {
        // By Plot Number
        const pNumA = parseInt(String(a.PlotNumber || '').replace(/\D+/g, ''), 10);
        const pNumB = parseInt(String(b.PlotNumber || '').replace(/\D+/g, ''), 10);
        if (!isNaN(pNumA) && !isNaN(pNumB) && pNumA !== pNumB) return pNumA - pNumB;
      } else {
        // mode === 'column' (DEFAULT & RECOMMENDED): Column first, then Row/Rep
        if (colA !== null && colB !== null && colA !== colB) return colA - colB;

        // If neither has a numeric column, group by Treatment/Formulation (Controls first)
        if (colA === null && colB === null) {
          const isCtrlA = a.IsControl === true || a.IsControl === 'true' || /control/i.test(a.FormulationName || '');
          const isCtrlB = b.IsControl === true || b.IsControl === 'true' || /control/i.test(b.FormulationName || '');
          if (isCtrlA !== isCtrlB) return isCtrlA ? -1 : 1;
          const trtA = String(a.FormulationName || a.TrialName || '');
          const trtB = String(b.FormulationName || b.TrialName || '');
          const tCmp = trtA.localeCompare(trtB);
          if (tCmp !== 0) return tCmp;
        } else if (colA !== null && colB === null) {
          return -1;
        } else if (colA === null && colB !== null) {
          return 1;
        }

        // Within the same column / treatment: sort sequentially by row or replication
        if (rowA !== null && rowB !== null && rowA !== rowB) return rowA - rowB;
        if (repA !== null && repB !== null && repA !== repB) return repA - repB;
      }

      // Tie-breakers
      const plotA = parseInt(String(a.PlotNumber || '').replace(/\D+/g, ''), 10);
      const plotB = parseInt(String(b.PlotNumber || '').replace(/\D+/g, ''), 10);
      if (!isNaN(plotA) && !isNaN(plotB) && plotA !== plotB) return plotA - plotB;

      const labelA = String(a.PotLabel || a.TrialName || a.ID || '');
      const labelB = String(b.PotLabel || b.TrialName || b.ID || '');
      return labelA.localeCompare(labelB);
    });
  };

  // ── BULK QR CARD PRINT ────────────────────────────────────────────
  const generateBulkQrCards = () => {
    const rawSelectedTrials = trials.filter(t => selectedForBulk.has(t.ID));
    if (rawSelectedTrials.length === 0) return;
    const selectedTrials = sortTrialsForCardPrinting(rawSelectedTrials, qrPrintOrder, state.projects || []);
    if (selectedTrials.length === 0) return;

    const sizeConfig = {
      'id-card': { width: '85mm', height: '54mm', cols: 2, qrSize: 120, fontSize: '10px' },
      'a6': { width: '148mm', height: '105mm', cols: 1, qrSize: 180, fontSize: '12px' },
      'a4': { width: '210mm', height: '297mm', cols: 2, qrSize: 200, fontSize: '14px' },
    };
    const config = sizeConfig[qrCardSize] || sizeConfig['id-card'];

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Please allow popups to print QR cards', type: 'error' } }));
      return;
    }

    // Build live URLs for each trial (scannable by any phone — no app needed)
    const appBase = window.location.origin + window.location.pathname;
    const trialUrls = {};
    selectedTrials.forEach(t => {
      trialUrls[t.ID] = `${appBase}#/live/${t.ID}`;
    });

    const fmtD = (d) => formatDate(d);

    const cardsHtml = selectedTrials.map(trial => {
      const trialCat = trial.Category || 'herbicide';
      const cConf = getCategoryConfig(trialCat);
      const targetLabel = cConf.targetLabel || 'Weed Species';
      const targetValue = trial[cConf.targetField] || trial.WeedSpecies || '';
      return `
        <div class="qr-card" style="
          width: ${config.width};
          min-height: ${config.height};
          border: 2px solid #0d9488;
          border-radius: 12px;
          padding: 14px 12px;
          margin: 8px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: space-between;
          background: white;
          box-shadow: 0 2px 8px rgba(0,0,0,0.1);
          page-break-inside: avoid;
          box-sizing: border-box;
        ">
          <div style="font-size: ${config.fontSize}; font-weight: 800; color: #0d9488; text-align: center; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: 6px;">
            ${trial.FormulationName || 'Trial'}
          </div>
          <canvas id="qr-${trial.ID}" style="display:block; margin: 4px auto;"></canvas>
          <div style="font-size: calc(${config.fontSize} - 1px); color: #475569; text-align: center; line-height: 1.5; margin-top: 6px; width: 100%;">
            ${trial.InvestigatorName ? `<div><b>Inv:</b> ${trial.InvestigatorName}</div>` : ''}
            ${trial.Location ? `<div><b>Loc:</b> ${trial.Location}</div>` : ''}
            ${trial.Date ? `<div><b>Date:</b> ${fmtD(trial.Date)}</div>` : ''}
            ${trial.Dosage ? `<div><b>Dose:</b> ${trial.Dosage}</div>` : ''}
            ${targetValue ? `<div style="font-size:9px; color:#64748b; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:100%;"><b>${targetLabel}:</b> ${targetValue}</div>` : ''}
            <div style="font-size: 8px; color: #94a3b8; margin-top: 5px; font-family: monospace;">ID: ${trial.ID.slice(-10)}</div>
          </div>
        </div>
      `;
    }).join('');

    // Serialize trial URLs as a JSON map for the inline script
    const urlMapJson = JSON.stringify(trialUrls).replace(/<\/script>/gi, '<\\/script>');

    printWindow.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>QR Trial Cards</title>
  <script src="https://cdn.jsdelivr.net/npm/qrcode/build/qrcode.min.js"><\/script>
  <style>
    @media print {
      body { margin: 0; padding: 0; }
      .no-print { display: none !important; }
      .qr-card { break-inside: avoid; }
    }
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; margin: 0; padding: 20px; }
    .controls { text-align: center; padding: 20px; background: white; border-radius: 12px; margin-bottom: 20px; box-shadow: 0 2px 8px rgba(0,0,0,0.1); }
    .print-btn { background: #0d9488; color: white; border: none; padding: 12px 24px; border-radius: 8px; font-size: 16px; cursor: pointer; }
    .print-btn:hover { background: #0f766e; }
    .cards-container { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
  </style>
</head>
<body>
  <div class="controls no-print">
    <h2 style="margin:0 0 8px;">QR Trial Cards &mdash; ${selectedTrials.length} card${selectedTrials.length > 1 ? 's' : ''}</h2>
    <p style="margin:0 0 12px; color:#64748b;">Size: ${qrCardSize.toUpperCase()} &bull; Each QR links to the live trial page</p>
    <button class="print-btn" onclick="window.print()">🖨 Print Cards</button>
  </div>
  <div class="cards-container">
    ${cardsHtml}
  </div>
  <script>
    var urlMap = ${urlMapJson};
    function generateAll() {
      var ids = Object.keys(urlMap);
      ids.forEach(function(id) {
        var canvas = document.getElementById('qr-' + id);
        if (!canvas) return;
        QRCode.toCanvas(canvas, urlMap[id], {
          width: ${config.qrSize},
          margin: 1,
          color: { dark: '#0d9488', light: '#ffffff' },
          errorCorrectionLevel: 'H'
        }, function(err) { if (err) console.error('QR error for', id, err); });
      });
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', generateAll);
    } else {
      generateAll();
    }
  <\/script>
</body>
</html>`);
    printWindow.document.close();
  };

  // ── RESULT BADGE ──────────────────────────────────────────────────
  const sanitizePrintHtml = useCallback((value) => {
    if (value == null) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }, []);

  const getTrialCardPrintSettings = useCallback(() => {
    const sizeMap = {
      'id-card': { cardWidth: 9, cardHeight: 6, label: 'ID' },
      a6: { cardWidth: 10, cardHeight: 14, label: 'A6' },
      a4: { cardWidth: 19, cardHeight: 13, label: 'A4' },
    };
    return sizeMap[qrCardSize] || sizeMap['id-card'];
  }, [qrCardSize]);

  const buildPrintableTrialUrl = useCallback((trial) => {
    const appBase = window.location.origin + window.location.pathname;
    const settings = state.settings;
    const trialCategory = trial.Category || activeCategory || 'herbicide';
    if (settings?.firebaseEnabled && settings?.firebaseConfig?.apiKey) {
      const config = settings.firebaseConfig;
      const params = new URLSearchParams({
        apiKey: config.apiKey || '',
        authDomain: config.authDomain || '',
        projectId: config.projectId || '',
        storageBucket: config.storageBucket || '',
        messagingSenderId: config.messagingSenderId || '',
        appId: config.appId || '',
        cat: trialCategory
      }).toString();
      return `${appBase}#/live/${trial.ID}?${params}`;
    }
    return `${appBase}#/live/${trial.ID}?cat=${trialCategory}`;
  }, [state.settings, activeCategory]);

  const syncTrialToQrScript = useCallback(async (trialPatch) => {
    const scriptUrl = String(state.settings?.scriptUrl || '').trim();
    const sheetId = String(state.settings?.sheetId || '').trim();
    if (!scriptUrl || !sheetId) return;
    const result = await apiCall('updateTrialRecord', trialPatch, false, getAppState);
    if (result?._errType) {
      throw new Error(result.message || 'Google Apps Script sync failed');
    }
  }, [getAppState, state.settings?.scriptUrl, state.settings?.sheetId]);

  const generateQrCodeDataUrl = useCallback(async (dataString) => {
    try {
      return await QRCodeLib.toDataURL(dataString, {
        width: 256,
        margin: 2,
        color: { dark: '#000000', light: '#ffffff' },
        errorCorrectionLevel: 'M',
      });
    } catch (error) {
      console.error('QR code generation failed:', error);
      return null;
    }
  }, []);

  const buildTrialCardsCss = useCallback((cardWidth, cardHeight) => `
      @page {
        size: auto;
        margin: 0mm;
      }
      @media print {
        body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .no-print { display: none !important; }
      }
      body { margin: 10mm; font-family: system-ui, -apple-system, sans-serif; background: #ffffff; }
      .print-header {
        margin-bottom: 0.5cm;
        padding: 0.35cm 0.45cm;
        border: 1px solid #e2e8f0;
        border-radius: 6px;
        background: #f8fafc;
      }
      .print-header h2 { margin: 0 0 0.15cm; font-size: 14pt; color: #0f172a; }
      .print-header p { margin: 0; font-size: 9pt; color: #64748b; }
      .page {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(${cardWidth}cm, 1fr));
        gap: 0.5cm;
        page-break-after: always;
      }
      .card {
        width: ${cardWidth}cm;
        height: ${cardHeight}cm;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        padding: 0px;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        page-break-inside: avoid;
        overflow: hidden;
        position: relative;
        background: #ffffff;
        box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05);
      }
      .card-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 10px;
        font-size: 8pt;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        border-bottom: 1px solid;
      }
      .block-theme-1 { background-color: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
      .block-theme-2 { background-color: #eff6ff; border-color: #bfdbfe; color: #1e40af; }
      .block-theme-3 { background-color: #faf5ff; border-color: #e9d5ff; color: #6b21a8; }
      .block-theme-4 { background-color: #fff7ed; border-color: #fed7aa; color: #9a3412; }
      .block-theme-5 { background-color: #fef2f2; border-color: #fecaca; color: #991b1b; }
      .block-theme-6 { background-color: #fefce8; border-color: #fef08a; color: #854d0e; }
      
      .card-content {
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        height: calc(100% - 28px);
        box-sizing: border-box;
        position: relative;
      }
      .card-title-row {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 8px;
        margin-bottom: 6px;
      }
      .card-title-row h3 {
        font-size: 11pt;
        margin: 0;
        font-weight: 800;
        color: #0f172a;
        line-height: 1.25;
      }
      .logo { max-width: 2.2cm; max-height: 1cm; object-fit: contain; flex-shrink: 0; }
      .card-body { padding-right: 2.6cm; flex-grow: 1; }
      .card-body p { font-size: 8pt; margin: 3px 0; color: #475569; display: flex; align-items: center; gap: 4px; }
      .card-body p strong { color: #1e293b; font-weight: 600; }
      .card-footer {
        position: absolute;
        right: 12px;
        bottom: 10px;
        text-align: right;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
      }
      .qr-code { width: 2.2cm; height: 2.2cm; display: block; border: 1px solid #f1f5f9; border-radius: 6px; padding: 2px; background: #ffffff; }
      .trial-id { font-size: 7.5px; color: #94a3b8; margin-top: 4px; font-family: monospace; }
      .coord-grid {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        margin-top: 6px;
      }
      .coord-item {
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 4px;
        padding: 3px 7px;
        font-size: 7.5pt;
        color: #334155;
        line-height: 1.3;
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .coord-item strong {
        color: #64748b;
        font-size: 6pt;
        text-transform: uppercase;
        font-weight: 700;
      }
      .coord-item span {
        color: #1e293b;
        font-weight: 700;
        letter-spacing: 0.01em;
      }
    `, []);

  const buildTrialCardsMarkup = useCallback(async (selectedTrials, companyLogo, fields, blocks) => {
    const cards = [];
    const emojiMap = ['🟢', '🔵', '🟣', '🟠', '🔴', '🟡'];
    
    for (const trial of selectedTrials) {
      const qrCodeUrl = await generateQrCodeDataUrl(buildPrintableTrialUrl(trial));
      const formattedDate = formatDateTime(trial.Date);
      
      const trialCat = trial.Category || 'herbicide';
      const cConf = getCategoryConfig(trialCat);
      const targetLabel = cConf.targetLabel || 'Weed Species';
      const targetValue = trialCat === 'herbicide'
        ? (trial.WeedSpecies || '')
        : (trial[cConf.targetField] || '');

      const blockIndex = blocks && trial.BlockID ? blocks.findIndex(b => String(b.ID) === String(trial.BlockID)) : -1;
      const blockColorIdx = blockIndex !== -1 ? (blockIndex % 6) : 0;
      const blockThemeClass = `block-theme-${blockColorIdx + 1}`;
      const blockEmoji = emojiMap[blockColorIdx] || '🟢';
      
      const blockName = trial.BlockID ? (blocks?.find(b => String(b.ID) === String(trial.BlockID))?.Name || '') : '';
      const rawDesignType = trial.TrialDesign || (trial.ProjectID ? 'RCBD' : 'Standard');
      const isOpenFieldMisdefaultedPot = rawDesignType === 'PotTrial' && !trial.ProjectID && !trial.PotRow && !trial.PotCol && !trial.PotLabel && (!trial.SiteType || /open field|fallow|non-crop/i.test(trial.SiteType));
      const isUngroupedMisdefaultedRcbd = rawDesignType === 'RCBD' && !trial.ProjectID && !trial.BlockID && !trial.PlotNumber && !trial.Replication;
      const designType = (isOpenFieldMisdefaultedPot || isUngroupedMisdefaultedRcbd) ? 'Standard' : rawDesignType;

      // Generic design label: show project name for Pot Trials, or Individual Field / Standard Trial when ungrouped
      const trialProj = state.projects?.find(p => p.ID === trial.ProjectID);
      const designLabel = designType === 'PotTrial'
        ? (trialProj?.Name || 'Pot Trials')
        : designType === 'Standard'
          ? (/pot|greenhouse|indoor|lab|shade/i.test(trial.SiteType || '') ? 'Standard Trial' : 'Individual Field')
          : designType;

      // Build a sensible banner title: skip block names that are internal layout descriptors
      const isLayoutDescriptor = /greenhouse|pot layout|polyhouse|grid layout/i.test(blockName);
      const meaningfulBlockName = blockName && !isLayoutDescriptor ? blockName : '';
      const bannerTitle = meaningfulBlockName
        ? `${blockEmoji} ${meaningfulBlockName}`
        : (designType === 'PotTrial' ? '🪴 Trial Card' : '📋 Trial Card');
      
      let designMarkup = '';
      if (fields.designDetails) {
        const items = [];
        if (designType === 'PotTrial') {
          // Build "Col X · Row Y · Rep Z" parts matching the UI trial card display
          const colNum = String(trial.PotCol || '').trim();
          const rowNum = String(trial.PotRow || '').trim();
          const repNum = String(trial.Replication || '').trim();
          const colParts = [];
          if (colNum) colParts.push(`Col ${colNum}`);
          if (rowNum) colParts.push(`Row ${rowNum}`);
          if (repNum) colParts.push(`Rep ${repNum}`);
          if (colParts.length > 0) {
            items.push(`<strong>Pos</strong><span>${sanitizePrintHtml(colParts.join(' · '))}</span>`);
          } else if (trial.PotLabel) {
            items.push(`<strong>Pot</strong><span>${sanitizePrintHtml(trial.PotLabel)}</span>`);
          }
        } else {
          if (blockName) items.push(`<strong>Block</strong><span>${sanitizePrintHtml(blockName)}</span>`);
          if (trial.Replication) items.push(`<strong>Rep</strong><span>${sanitizePrintHtml(trial.Replication)}</span>`);
          if (trial.PlotNumber) items.push(`<strong>Plot</strong><span>#${sanitizePrintHtml(trial.PlotNumber)}</span>`);
          if (trial.SubBlockID) items.push(`<strong>Sub-Blk</strong><span>${sanitizePrintHtml(trial.SubBlockID)}</span>`);
          if (trial.MainFactor) items.push(`<strong>Main Fac</strong><span>${sanitizePrintHtml(trial.MainFactor)}</span>`);
          if (trial.SubFactor) items.push(`<strong>Sub Fac</strong><span>${sanitizePrintHtml(trial.SubFactor)}</span>`);
        }
        
        if (items.length > 0) {
          designMarkup = `
            <div class="coord-grid">
              ${items.map(item => `<div class="coord-item">${item}</div>`).join('')}
            </div>
          `;
        }
      }

      const hasLogo = fields.logo && companyLogo && (
        companyLogo.startsWith('data:') || 
        companyLogo.startsWith('http') || 
        companyLogo.startsWith('/') || 
        companyLogo.startsWith('.')
      );

      cards.push(`
        <div class="card">
          <div class="card-banner ${blockThemeClass}">
            <span>${sanitizePrintHtml(bannerTitle)}</span>
            <span>${sanitizePrintHtml(designLabel)}</span>
          </div>
          <div class="card-content">
            <div>
              <div class="card-title-row">
                <h3>${fields.formulationName ? sanitizePrintHtml(trial.FormulationName || 'Untitled Trial') : 'Trial Card'}</h3>
                ${hasLogo ? `<img src="${companyLogo}" class="logo" alt="Logo">` : ''}
              </div>
              <div class="card-body">
                ${fields.investigator && trial.InvestigatorName ? `<p>👤 <strong>Inv:</strong> ${sanitizePrintHtml(trial.InvestigatorName)}</p>` : ''}
                ${fields.date && trial.Date ? `<p>📅 <strong>Date:</strong> ${sanitizePrintHtml(formattedDate)}</p>` : ''}
                ${fields.dosage && trial.Dosage ? `<p>🧪 <strong>Dose:</strong> ${sanitizePrintHtml(trial.Dosage)}</p>` : ''}
                ${fields.location && trial.Location ? `<p>📍 <strong>Loc:</strong> ${sanitizePrintHtml(trial.Location)}</p>` : ''}
                ${fields.targetField && targetValue ? `<p>🎯 <strong>${targetLabel}:</strong> ${sanitizePrintHtml(targetValue)}</p>` : ''}
                ${designMarkup}
              </div>
            </div>
            <div class="card-footer">
              ${qrCodeUrl ? `<img src="${qrCodeUrl}" class="qr-code" alt="QR Code">` : ''}
              ${fields.trialId ? `<div class="trial-id">ID: ${trial.ID.slice(-10)}</div>` : ''}
            </div>
          </div>
        </div>
      `);
    }
    return `<div class="page">${cards.join('')}</div>`;
  }, [buildPrintableTrialUrl, generateQrCodeDataUrl, sanitizePrintHtml]);

  const generateBulkQrCardsLegacy = useCallback(async () => {
    const rawSelectedTrials = trials.filter(t => selectedForBulk.has(t.ID));
    if (rawSelectedTrials.length === 0) return;

    // Order trials sequentially (e.g. Column 1 all pots/reps -> Column 2 -> Column 3)
    const selectedTrials = sortTrialsForCardPrinting(rawSelectedTrials, qrPrintOrder, state.projects || []);

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Please allow popups to print QR cards', type: 'error' } }));
      return;
    }

    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Generating print layout in sequential lane order...', type: 'info' } }));

    const firstTrial = selectedTrials[0];
    const proj = state.projects?.find(p => p.ID === firstTrial?.ProjectID);
    const titleName = proj ? proj.Name : (firstTrial?.FormulationName || 'Trials');
    const cleanTitle = titleName.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim() || 'Trial_Cards';
    const dateStr = new Date().toISOString().slice(0, 10);
    const documentTitle = `Trial_Cards_${cleanTitle.replace(/\s+/g, '_')}_${dateStr}`;

    const { cardWidth, cardHeight, label } = getTrialCardPrintSettings();
    const companyLogo = state.settings?.logoBase64 || '';
    const cardsMarkup = await buildTrialCardsMarkup(selectedTrials, companyLogo, qrFields, state.blocks);
    const cardsCss = buildTrialCardsCss(cardWidth, cardHeight);
    const orderTitle = qrPrintOrder === 'row' ? 'By Row / Replication' : qrPrintOrder === 'plot' ? 'By Plot Number' : 'By Column / Treatment (Lane Order)';

    printWindow.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${documentTitle}</title>
  <style>${cardsCss}</style>
</head>
<body>
  <div class="print-header no-print">
    <h2>Trial Cards</h2>
    <p>${selectedTrials.length} card${selectedTrials.length > 1 ? 's' : ''} • Size ${label} • Sequence: <b>${orderTitle}</b></p>
  </div>
  ${cardsMarkup}
</body>
</html>`);
    printWindow.document.close();
    setTimeout(() => {
      printWindow.focus();
      printWindow.print();
      printWindow.close();
    }, 500);
  }, [buildTrialCardsCss, buildTrialCardsMarkup, getTrialCardPrintSettings, selectedForBulk, state.settings?.logoBase64, trials, qrFields, state.blocks, state.projects, qrPrintOrder]);

  const ResultBadge = ({ result }) => {
    if (!result) return null;
    const cls = RESULT_COLORS[result] || 'bg-slate-100 text-slate-600';
    return <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${cls}`}>{result}</span>;
  };

  // ── TRIAL CARD HANDLERS ───────────────────────────────────────────
  const handleToggleMenu = useCallback((id) => {
    setOpenCardMenu(v => v === id ? null : id);
  }, []);

  const handleViewDetails = useCallback((trial) => {
    setActiveTrial(trial);
    setDetailTab('info');
  }, []);

  const handleDuplicate = useCallback((trial) => {
    setDuplicateFormulation(trial.FormulationName || '');
    setDuplicateDate(toDatetimeLocal(new Date()));
    setDuplicateDosage('');
    setDuplicateModal(trial);
  }, []);

  const handleDuplicateConfirm = useCallback(async () => {
    if (!duplicateModal) return;
    const trial = duplicateModal;
    const isControlOrCheck = trial.IsControl || 
                             duplicateFormulation === 'Untreated Check' || 
                             duplicateFormulation === 'Commercial Standard Check' ||
                             duplicateFormulation?.toLowerCase().includes('check') ||
                             duplicateFormulation?.toLowerCase().includes('control');

    const formMatch = eligibleFormulations.find(f => f.Name === duplicateFormulation) || formulations.find(f => f.Name === duplicateFormulation);
    if (!isControlOrCheck && (!formMatch || !isFormulationEligibleForTrial(formMatch))) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Please select an approved formulation or standard check to start the trial.', type: 'error' } }));
      return;
    }

    const proposedDosage = duplicateDosage.trim() !== '' ? duplicateDosage.trim() : (trial.Dosage || '');
    const activeCat = trial.Category || activeCategory || 'herbicide';

    const targetLabelVal = trial.DiseaseTarget || trial.PestTarget || trial.CropTarget || trial.WeedTarget || trial.WeedSpecies || trial.Target || '';

    // Duplicate Trial Check: Avoid redundant field plots with identical formulation + dosage + target
    const existingDuplicateTrial = !isControlOrCheck && formMatch ? findDuplicateTrial(
      {
        formulationName: formMatch.Name,
        formulationId: formMatch.ID,
        dosage: proposedDosage,
        targetWeed: targetLabelVal
      },
      trials,
      activeCat,
      trial.ID
    ) : null;

    if (existingDuplicateTrial) {
      const proceed = window.confirm(
        `⚠️ DUPLICATE TRIAL PARAMETERS DETECTED!\n\nA field trial with formulation "${formMatch.Name}" @ ${proposedDosage || 'N/A'} on target "${targetLabelVal || 'Default Target'}" already exists (Trial ID: ${existingDuplicateTrial.ID || 'N/A'}).\n\nDuplicating exact identical treatments leads to redundant plots and resource waste.\n\nDo you want to proceed anyway?`
      );
      if (!proceed) return;
    }

    setDuplicateModal(null);
    const finalFormName = formMatch ? formMatch.Name : duplicateFormulation;
    const payload = {
      ...trial,
      ID: undefined,
      FormulationName: finalFormName,
      FormulationID: formMatch ? formMatch.ID : (trial.FormulationID || ''),
      Date: duplicateDate || toDatetimeLocal(new Date()),
      Dosage: proposedDosage,
      IsCompleted: false, ControlFinalized: false,
      FinalizationDate: '', FinalControlDuration: '',
      PhotoURLs: '[]', WeedPhotosJSON: '[]',
      EfficacyDataJSON: '[]', StatisticsJSON: '',
      Result: '', Conclusion: '', IsLive: true,
    };
    delete payload.ID;
    try {
      const result = await addTrial(payload, getAppState);
      const newTrial = { ...payload, ID: result.ID || result.id || Date.now().toString() };
      updateState({ trials: [newTrial, ...(getAppState().trials || state.trials || [])] });
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Duplicated as "${finalFormName}"`, type: 'success' } }));
    } catch(e) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Duplicate failed', type: 'error' } }));
    }
  }, [duplicateModal, duplicateFormulation, duplicateDate, duplicateDosage, formulations, eligibleFormulations, state.trials, activeCategory, getAppState, updateState]);

  const handleQuickRate = useCallback((trial, rating) => {
    const newRating = trial.Result === rating ? '' : rating;
    const isManual = !!newRating;
    const updated = { ...trial, Result: newRating, isManualRating: isManual };
    updateState({ trials: (getAppState().trials || []).map(t => t.ID === updated.ID ? updated : t) });
    if (activeTrialRef.current?.ID === updated.ID) setActiveTrial(updated);
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: newRating ? `Rated "${newRating}"` : 'Rating cleared', type: 'success' } }));
    updateTrial({ ID: updated.ID, Result: newRating, isManualRating: isManual }, getAppState).catch(() => {});
  }, [getAppState, updateState]);

  const handleMarkComplete = useCallback((trial) => {
    if (!window.confirm(`Mark "${trial.FormulationName}" as completed? This will stop control day counting and deactivate the trial.`)) return;
    const finDate = toDatetimeLocal(new Date());
    const start = trial.Date ? new Date(trial.Date) : new Date();
    const days = Math.max(0, Math.round((new Date() - start) / 86400000));
    const finalDuration = trial.FinalControlDuration || String(days);
    const updated = { ...trial, IsCompleted: true, IsLive: false, FinalizationDate: finDate, FinalControlDuration: finalDuration };
    updateState({ trials: (getAppState().trials || []).map(t => t.ID === updated.ID ? updated : t) });
    if (activeTrialRef.current?.ID === updated.ID) setActiveTrial(updated);
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Trial completed — ${finalDuration} control days recorded`, type: 'success' } }));
    const patch = { ID: updated.ID, IsCompleted: true, IsLive: false, FinalizationDate: finDate, FinalControlDuration: finalDuration };
    updateTrial(patch, getAppState).catch(() => {});
    syncTrialToQrScript(patch).catch(() => {});
  }, [getAppState, updateState, syncTrialToQrScript]);

  const handleKanbanStageChange = useCallback((trial, newStage) => {
    let patch = {};
    if (newStage === 'completed') {
      const finDate = toDatetimeLocal(new Date());
      const start = trial.Date ? new Date(trial.Date) : new Date();
      const days = Math.max(0, Math.round((new Date() - start) / 86400000));
      const finalDuration = trial.FinalControlDuration || String(days);
      patch = { IsCompleted: true, IsLive: false, Status: 'Completed', FinalizationDate: finDate, FinalControlDuration: finalDuration };
    } else if (newStage === 'archived') {
      patch = { Status: 'Archived', IsArchived: true, IsLive: false };
    } else if (newStage === 'ongoing') {
      patch = { IsLive: true, IsCompleted: false, Status: 'Ongoing', IsArchived: false };
    } else if (newStage === 'planned') {
      patch = { IsLive: false, IsCompleted: false, Status: 'Planned', IsArchived: false };
    } else if (newStage === 'evaluated') {
      patch = { Status: 'Evaluated' };
    }

    const updated = { ...trial, ...patch };
    updateState({ trials: (getAppState().trials || []).map(t => t.ID === updated.ID ? updated : t) });
    if (activeTrialRef.current?.ID === updated.ID) setActiveTrial(updated);
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Trial moved to ${newStage}`, type: 'success' } }));
    updateTrial({ ID: updated.ID, ...patch }, getAppState).catch(e => console.error('Failed to update trial stage:', e));
  }, [getAppState, updateState]);

  const handleRecordWeather = useCallback(async (trial) => {
    if (!window.confirm(`Do you want to fetch and record the current real-time weather data for "${trial.FormulationName || 'this trial'}"?`)) {
      return;
    }
    let lat = trial.Lat;
    let lon = trial.Lon;
    const fetchAndSave = async (targetLat, targetLon) => {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Fetching current weather data...', type: 'info' } }));
      try {
        const todayStr = new Date().toISOString().split('T')[0];
        const weather = await fetchWeather(targetLat, targetLon, todayStr, getAppState);
        if (weather) {
          const patch = {
            ID: trial.ID,
            Temperature: weather.temp !== undefined ? String(weather.temp) : (trial.Temperature || ''),
            Humidity: weather.humidity !== undefined ? String(weather.humidity) : (trial.Humidity || ''),
            Windspeed: weather.wind !== undefined ? String(weather.wind) : (trial.Windspeed || ''),
            Rain: weather.rain !== undefined ? String(weather.rain) : (trial.Rain || ''),
            DewPoint: weather.dewPoint !== undefined ? String(weather.dewPoint) : (trial.DewPoint || ''),
            CloudCover: weather.cloudCover !== undefined ? String(weather.cloudCover) : (trial.CloudCover || ''),
            Sunlight: weather.sunlight !== undefined ? String(weather.sunlight) : (trial.Sunlight || '')
          };
          const updated = { ...trial, ...patch };
          updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
          await updateTrial(patch, getAppState);
          await syncTrialToQrScript(patch);
          window.dispatchEvent(new CustomEvent('app:toast', {
            detail: { 
              msg: `Weather updated: Temp ${weather.temp}°C, Humidity ${weather.humidity}%, Wind ${weather.wind} km/h`, 
              type: 'success' 
            } 
          }));
        } else {
          window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to fetch weather data.', type: 'error' } }));
        }
      } catch (err) {
        console.error("Failed to update weather:", err);
        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Error updating weather: ' + err.message, type: 'error' } }));
      }
    };
    if (lat && lon) {
      await fetchAndSave(lat, lon);
    } else if (navigator.geolocation) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'No trial coordinates. Using GPS location...', type: 'info' } }));
      navigator.geolocation.getCurrentPosition(
        pos => fetchAndSave(pos.coords.latitude.toFixed(8), pos.coords.longitude.toFixed(8)),
        () => {
          window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Geolocation denied. Cannot fetch weather.', type: 'error' } }));
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    } else {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Trial coordinates and Geolocation missing.', type: 'error' } }));
    }
  }, [state.trials, getAppState, updateState, syncTrialToQrScript]);

  const handleQuickPhoto = useCallback((trial) => {
    quickActionTrialRef.current = trial;
    setCameraMode('general');
    setIsCameraOpen(true);
  }, []);

  const handleQuickGalleryUpload = useCallback((trial) => {
    quickActionTrialRef.current = trial;
    setCameraMode('general');
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  }, []);

  const handleOpenPhotoComparison = useCallback((trial) => {
    setActivePhotoComparisonTrial(trial);
  }, []);

  const handleActivateToggle = useCallback((trial) => {
    const isCompleted = trial.IsCompleted === true || trial.IsCompleted === 'true' || trial.ControlFinalized === true || trial.ControlFinalized === 'true';
    const isCurrentlyLive = String(trial.IsLive) !== 'false' && !isCompleted;
    const patch = isCurrentlyLive
      ? { IsLive: false }
      : { 
          IsLive: true, 
          IsCompleted: false, 
          ControlFinalized: false, 
          AutoFinalized: false, 
          AutoFinalizedReason: '', 
          AutoFinalizedAt: '',
          FinalizationDate: '', 
          FinalControlDuration: '' 
        };
    const updated = { ...trial, ...patch };
    updateState({ trials: (getAppState().trials || []).map(t => t.ID === updated.ID ? updated : t) });
    if (activeTrialRef.current?.ID === updated.ID) setActiveTrial(updated);
    if (!isCurrentlyLive) window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Trial reactivated — set to Live active status', type: 'success' } }));
    updateTrial({ ID: updated.ID, ...patch }, getAppState).catch(() => {});
    syncTrialToQrScript({ ID: updated.ID, ...patch }).catch(() => {});
  }, [updateState, getAppState, syncTrialToQrScript]);

  const handleEditControlDays = useCallback((trial) => {
    const current = trial.FinalControlDuration || String(Math.max(0, Math.round((new Date() - new Date(trial.Date || Date.now())) / 86400000)));
    const promptLabel = activeCategory === 'nutrition' || activeCategory === 'biostimulant'
      ? `Edit monitoring duration (days) for "${trial.FormulationName}":`
      : activeCategory === 'fungicide'
      ? `Edit disease protection period (days) for "${trial.FormulationName}":`
      : activeCategory === 'pesticide'
      ? `Edit pest suppression period (days) for "${trial.FormulationName}":`
      : `Edit control days for "${trial.FormulationName}":`;
    const val = window.prompt(promptLabel, current);
    if (val === null || val.trim() === '') return;
    const days = parseInt(val.trim(), 10);
    if (isNaN(days) || days < 0) { window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Invalid number', type: 'error' } })); return; }
    const updated = { ...trial, FinalControlDuration: String(days) };
    updateState({ trials: (getAppState().trials || []).map(t => t.ID === updated.ID ? updated : t) });
    if (activeTrialRef.current?.ID === updated.ID) setActiveTrial(updated);
    const successToast = activeCategory === 'nutrition' || activeCategory === 'biostimulant'
      ? `Monitoring duration set to ${days} days`
      : activeCategory === 'fungicide'
      ? `Protection period set to ${days} days`
      : activeCategory === 'pesticide'
      ? `Suppression period set to ${days} days`
      : `Control days set to ${days} days`;
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: successToast, type: 'success' } }));
    updateTrial({ ID: updated.ID, FinalControlDuration: String(days) }, getAppState).catch(() => {});
  }, [activeCategory, updateState, getAppState]);



  // ── TABS & R&D ANALYTICS ──────────────────────────────────────────
  const tabCounts = useMemo(() => ({
    all: trials.length,
    active: trials.filter(t => !(t.IsCompleted === true || t.IsCompleted === 'true' || t.ControlFinalized === true || t.ControlFinalized === 'true')).length,
    standard: trials.filter(t => !t.ProjectID).length,
    rcbd: trials.filter(t => !!t.ProjectID).length,
    control: trials.filter(t => (t.IsControl === true || t.IsControl === 'true') && !t.ProjectID).length,
    finalized: trials.filter(t => t.IsCompleted === true || t.IsCompleted === 'true').length,
  }), [trials]);

  // Single-pass KPI computation (avoids 3x redundant loops & JSON parses across 500+ trials)
  const { performanceCounts, avgEfficacy, avgControlDays } = useMemo(() => {
    let highKill = 0;
    let longControl = 0;
    let needsObs = 0;
    let hasPhotos = 0;
    let effSum = 0, effCount = 0;
    let daysSum = 0, daysCount = 0;
    const now = Date.now();
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const isPos = activeCategory === 'nutrition' || activeCategory === 'biostimulant';
    const minThreshold = isPos ? 15 : 70;

    trials.forEach(t => {
      const eff = getTrialCalculatedEfficacy(t, activeCategory);
      if (eff !== null && eff !== undefined && !isNaN(eff)) {
        effSum += eff;
        effCount++;
        if (eff >= minThreshold) highKill++;
      }

      let days = 0;
      if (isPos) {
        days = t.FinalControlDuration ? (parseInt(t.FinalControlDuration, 10) || 0) : (t.Date ? Math.max(0, Math.round((now - new Date(t.Date)) / 86400000)) : 0);
      } else {
        const effDays = calculateEffectiveControlDays(t);
        days = effDays > 0 ? effDays : (parseInt(t.FinalControlDuration, 10) || 0);
      }
      if (days > 0) {
        daysSum += days;
        daysCount++;
      }
      if (days >= 15) longControl++;

      const isFinalized = t.IsCompleted === true || t.IsCompleted === 'true' || t.ControlFinalized === true || t.ControlFinalized === 'true';
      if (!isFinalized) {
        const rawObs = safeJsonParse(t.EfficacyDataJSON || t.observations, []);
        const obs = Array.isArray(rawObs) ? rawObs : [];
        if (obs.length === 0) {
          needsObs++;
        } else {
          let lastTime = 0;
          obs.forEach(o => {
            const d = o.date || o.ObservationDate || o.timestamp;
            if (d) {
              const parsed = parseCustomDate(d) || new Date(d);
              if (!isNaN(parsed.getTime()) && parsed.getTime() > lastTime) {
                lastTime = parsed.getTime();
              }
            }
          });
          if (lastTime === 0 || (now - lastTime) >= SEVEN_DAYS_MS) {
            needsObs++;
          }
        }
      }

      if ((typeof t.PhotoURLs === 'string' && t.PhotoURLs.length > 5) || (typeof t.WeedPhotosJSON === 'string' && t.WeedPhotosJSON.length > 5) || Array.isArray(t.PhotoURLs) || Array.isArray(t.WeedPhotosJSON)) {
        const p1 = safeJsonParse(t.PhotoURLs, []);
        const p2 = safeJsonParse(t.WeedPhotosJSON, []);
        const photos = [...(Array.isArray(p1) ? p1 : []), ...(Array.isArray(p2) ? p2 : [])];
        if (photos.some(p => p && !p.deleted && (p.url || p.dataUrl || p.driveId || p.thumbnailUrl || (typeof p === 'string' && p.length > 0)))) {
          hasPhotos++;
        }
      }
    });

    return {
      performanceCounts: { highKill, longControl, needsObs, hasPhotos },
      avgEfficacy: effCount > 0 ? Math.round(effSum / effCount) : 0,
      avgControlDays: daysCount > 0 ? Math.round(daysSum / daysCount) : 0
    };
  }, [trials, activeCategory]);

  const ownerOptions = useMemo(() => {
    const emailSet = new Set();
    const registered = state.users || [];

    // Add all registered user emails
    registered.forEach(u => {
      const email = u.Username || u.username || u.email;
      if (email && email.includes('@')) {
        emailSet.add(email.trim());
      }
    });

    // Also include any author emails present in trials
    trials.forEach(t => {
      const email = t.AuthorEmail || (t.InvestigatorName && t.InvestigatorName.includes('@') ? t.InvestigatorName : null);
      if (email && email.includes('@')) {
        emailSet.add(email.trim());
      }
    });

    return Array.from(emailSet).sort();
  }, [trials, state.users]);

  // DAA coverage analysis for photos/observations
  const daaCoverage = useMemo(() => {
    if (!activeTrial) return { allDAAs: [], obsDAAs: [], photoDAAs: [], hasGaps: false, missingMilestones: [] };
    const obs = validateEfficacyData(safeJsonParse(activeTrial.EfficacyDataJSON, []), activeTrial.Category || activeCategory, true);
    const photoDAAs = activeTrial.Date 
      ? detailPhotos.map(p => p.date ? calculateDAA(p.date, activeTrial.Date) : null).filter(val => val !== null)
      : [];
    const obsDAAs = obs.map(o => o.daa).filter(d => d !== undefined && d !== null);
    
    // Standard recommended observation milestones
    const milestones = [0, 7, 14, 21, 28];
    const maxObsDaa = obsDAAs.length > 0 ? Math.max(...obsDAAs) : 0;
    
    // Missing milestones that should have been captured based on how far the trial has progressed
    const missingMilestones = milestones.filter(m => m <= maxObsDaa && !obsDAAs.includes(m));
    const allDAAs = [...new Set([...obsDAAs, ...photoDAAs, ...milestones])].sort((a, b) => a - b);
    const hasGaps = missingMilestones.length > 0;
    
    return { 
      allDAAs, 
      obsDAAs: [...new Set(obsDAAs)], 
      photoDAAs: [...new Set(photoDAAs)], 
      hasGaps, 
      missingMilestones 
    };
  }, [activeTrial, detailPhotos]);

  // Chart data computation
  const chartDataComputed = useMemo(() => {
    const chartData = detailEfficacy.filter(o => o.daa !== undefined);
    if (chartData.length === 0) return null;
    const maxDaa = Math.max(...chartData.map(o => o.daa)) || 1;
    const primaryObsField = getPrimaryObservationField(activeCategory);
    const maxVal = Math.max(...chartData.map(o => Number(getObservationPrimaryValue(activeCategory, o) ?? 0)), 10);
    const baseVal = Number(getObservationPrimaryValue(activeCategory, chartData[0]) ?? 0);
    const W = 340, H = 180, PX = 40, PY = 20, PB = 30;
    const cx = d => PX + (d / (maxDaa || 1)) * (W - PX - 16);
    const cy = v => PY + (1 - (v / maxVal)) * (H - PY - PB);
    const pts = chartData.map(o => `${cx(o.daa)},${cy(Number(getObservationPrimaryValue(activeCategory, o) ?? 0))}`).join(' ');
    const wcePts = baseVal > 0 ? chartData.map(o => {
      const val = Number(getObservationPrimaryValue(activeCategory, o) ?? 0);
      const eff = calculateEfficacy(activeCategory, val, baseVal);
      return `${cx(o.daa)},${cy((eff / 100) * maxVal)}`;
    }).join(' ') : null;
    const finalVal = parseFloat(chartData[chartData.length-1]?.[primaryObsField] ?? chartData[chartData.length-1]?.weedCover ?? 0);
    const lastWce = baseVal > 0 ? Math.round(calculateEfficacy(activeCategory, finalVal, baseVal)) : null;
    return { chartData, maxDaa, maxCover: maxVal, baseCover: baseVal, W, H, PX, PY, PB, cx, cy, pts, wcePts, lastWce };
  }, [detailEfficacy, activeCategory]);

  // Status class mapping for observations
  const STATUS_CLS = useMemo(() => ({
    Controlled: 'bg-emerald-100 text-emerald-800',
    Eliminated: 'bg-emerald-200 text-emerald-900',
    Suppressed: 'bg-blue-100 text-blue-800',
    'Top-kill': 'bg-teal-100 text-teal-800',
    Burndown: 'bg-orange-100 text-orange-800',
    Regrowth: 'bg-red-100 text-red-800',
    'Re-emerged': 'bg-red-200 text-red-800',
    Resistant: 'bg-rose-200 text-rose-900',
    Unaffected: 'bg-slate-200 text-slate-700',
    Emerged: 'bg-amber-100 text-amber-800',
    'Not detected': 'bg-slate-100 text-slate-500',
    Sufficient: 'bg-emerald-100 text-emerald-800',
    Deficient: 'bg-rose-100 text-rose-800',
    Marginal: 'bg-amber-100 text-amber-800',
    Vigorous: 'bg-emerald-200 text-emerald-900',
    Stressed: 'bg-orange-100 text-orange-800',
    Healthy: 'bg-emerald-100 text-emerald-800',
    Symptomatic: 'bg-yellow-100 text-yellow-800',
    'N/A': 'bg-slate-100 text-slate-400 border border-slate-200'
  }), []);

  // Pre-compute observations sorting and values
  const obsData = useMemo(() => {
    const sorted = [...detailEfficacy].sort((a, b) => (a.daa ?? 0) - (b.daa ?? 0));
    const primaryObsField = getPrimaryObservationField(activeCategory);
    const baseCover = parseFloat(sorted[0]?.[primaryObsField] ?? sorted[0]?.weedCover ?? 0) || 0;
    return { sorted, baseCover };
  }, [detailEfficacy, activeCategory]);

  // ── QR CODE GENERATOR ─────────────────────────────────────────────
  const buildQrText = useCallback((trial, mode) => {
    if (mode === 'online') {
      return buildPrintableTrialUrl(trial);
    }
    // Offline: compact human-readable text encoding (like HTML app)
    const fields = state.settings?.qrOfflineFields || ['FormulationName','Dosage','WeedSpecies','Date','Location'];
    const fmt = (d) => formatDate(d);
    const lines = [`MIKLENS-TRIAL`];
    lines.push(`ID:${trial.ID}`);
    if (fields.includes('FormulationName') && trial.FormulationName) lines.push(`Product:${trial.FormulationName}`);
    if (fields.includes('InvestigatorName') && trial.InvestigatorName) lines.push(`Inv:${trial.InvestigatorName}`);
    if (fields.includes('Date') && trial.Date) lines.push(`Date:${fmt(trial.Date)}`);
    if (fields.includes('Dosage') && trial.Dosage) lines.push(`Dose:${trial.Dosage}`);
    if (fields.includes('Location') && trial.Location) lines.push(`Loc:${trial.Location}`);
    if (fields.includes('WeedSpecies')) {
      const tCat = trial.Category || activeCategory || 'herbicide';
      const tConf = getCategoryConfig(tCat);
      const tVal = tCat === 'herbicide' ? trial.WeedSpecies : trial[tConf.targetField];
      if (tVal) lines.push(`${tCat === 'herbicide' ? 'Weeds' : tConf.targetLabel}:${tVal}`);
    }
    if (fields.includes('Result') && trial.Result) lines.push(`Result:${trial.Result}`);
    if (trial.Replication) lines.push(`Rep:${trial.Replication}`);
    return lines.join('\n');
  }, [buildPrintableTrialUrl, state.settings]);

  const generateQR = useCallback(async (trial, mode) => {
    if (!trial || !qrCanvasRef.current) return;
    setQrGenerated(false);
    const resolvedMode = mode || qrMode;
    const qrText = buildQrText(trial, resolvedMode);
    try {
      await QRCodeLib.toCanvas(qrCanvasRef.current, qrText, {
        width: 220,
        margin: 2,
        color: { dark: '#1e293b', light: '#ffffff' },
        errorCorrectionLevel: 'H'
      });
      setQrGenerated(true);
    } catch (e) {
      console.error('QR gen error', e);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'QR generation failed: ' + e.message, type: 'error' } }));
    }
  }, [qrMode, buildQrText]);

  const downloadQR = useCallback(() => {
    if (!canDownload) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Download permission is disabled for your account.', type: 'error' } }));
      return;
    }
    if (!qrCanvasRef.current) return;
    const a = document.createElement('a');
    a.download = `QR_${detailTrial?.FormulationName || 'trial'}_${qrMode}.png`;
    a.href = qrCanvasRef.current.toDataURL('image/png');
    a.click();
  }, [detailTrial, qrMode, canDownload]);

  // ── AI SUMMARY GENERATOR ──────────────────────────────────────────
  const generateAiSummary = useCallback(async () => {
    if (isViewer) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot generate AI summaries.', type: 'error' } }));
      return;
    }
    if (!detailTrial) return;
    const geminiKeys = getAPIKeys('gemini');
    if (!geminiKeys.length) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'No Gemini API key configured in Settings', type: 'error' } }));
      return;
    }
    setAiLoading(true);
    setAiSummary('');
    try {
      const efficacy = validateEfficacyData(safeJsonParse(detailTrial.EfficacyDataJSON, []), detailTrial.Category || activeCategory, true);
      const trialDate = detailTrial.Date || '';
      const getDaaVal = (o) => {
        if (o.daa !== undefined && o.daa !== null && o.daa !== '' && o.daa !== '—') {
          const parsed = Number(o.daa);
          if (!isNaN(parsed)) return parsed;
        }
        return calculateDAA(o.date, trialDate);
      };
      const sorted = [...efficacy].sort((a, b) => getDaaVal(a) - getDaaVal(b));

      const isStandardTrial = !detailTrial.Replication || detailTrial.Replication === 'N/A' || detailTrial.Replication === '';
      const trialCat = detailTrial.Category || 'herbicide';
      const cConf = getCategoryConfig(trialCat);
      const targetLabel = cConf.targetLabel || 'Weed Species';
      const targetField = cConf.targetField || 'WeedSpecies';
      const targetValue = trialCat === 'herbicide'
        ? (detailTrial.WeedSpecies || 'Not specified')
        : (detailTrial[targetField] || 'Not specified');
      let primaryMetricKey = cConf.primaryMetric?.key || 'WCE';
      let primaryMetricLabel = cConf.primaryMetric?.label || 'Weed Control Efficiency';
      if (isStandardTrial) {
        if (trialCat === 'herbicide') {
          primaryMetricKey = 'Observed Control';
          primaryMetricLabel = 'Observed Control';
        } else if (trialCat === 'fungicide') {
          primaryMetricKey = 'Observed Disease Suppression';
          primaryMetricLabel = 'Observed Disease Suppression';
        } else if (trialCat === 'pesticide') {
          primaryMetricKey = 'Observed Pest Suppression';
          primaryMetricLabel = 'Observed Pest Suppression';
        } else if (trialCat === 'nutrition' || trialCat === 'biostimulant') {
          primaryMetricKey = 'Observed Crop Vigor';
          primaryMetricLabel = 'Observed Crop Vigor';
        }
      }
      const primaryMetricUnit = cConf.primaryMetric?.unit || '%';
      const primaryField = getPrimaryObservationField(trialCat);

      // Build a rich observation timeline for the AI
      const obsLines = sorted.map(o => {
        const val = getObservationPrimaryValue(trialCat, o) ?? '?';
        const speciesLine = (o.weedDetails || []).map(w => `${w.species}: ${w.cover}%`).join(', ');
        const wxParts = [];
        if (o.cumulativeRainSinceApp != null) wxParts.push(`Cumul Rain: ${o.cumulativeRainSinceApp}mm`);
        if (trialCat === 'herbicide') {
          if (o.rainfastnessRisk === 'HIGH' || o.rainfastnessRisk === 'MODERATE') wxParts.push(`Post-Spray Washoff: ${o.rainfastnessRisk}`);
          if (o.regrowthDriver === 'RAIN_FLUSH') wxParts.push('Regrowth Signal: Rain-Driven Flush');
          else if (o.regrowthDriver === 'DRY_INTERVAL') wxParts.push('Moisture: Dry Interval');
          if (Array.isArray(o.dailyRainTimeline)) {
            const rainy = o.dailyRainTimeline.filter(d => d.rainMm >= 0.5).map(d => `DAA ${d.daa}=${d.rainMm}mm`).join(', ');
            if (rainy) wxParts.push(`Daily Rain: ${rainy}`);
          }
        }
        const wxStr = wxParts.length ? ` [${wxParts.join(' | ')}]` : '';
        return `  DAA ${getDaaVal(o)}: total ${cConf.observationFields?.[0]?.label || 'level'} ${val}${primaryMetricUnit}${speciesLine ? ` (${speciesLine})` : ''}${wxStr}${o.notes ? ` — ${o.notes}` : ''}`;
      }).join('\n');

      // Compute key metrics to feed the AI
      const baseline = sorted[0];
      const latest = sorted[sorted.length - 1];
      const baseCover = Number(getObservationPrimaryValue(trialCat, baseline) ?? 0);
      const finalCover = Number(getObservationPrimaryValue(trialCat, latest) ?? 0);
      const isPositiveMetric = (trialCat === 'nutrition' || trialCat === 'biostimulant');
      let wce = 0;
      if (isPositiveMetric) {
        wce = baseCover > 0 ? ((finalCover - baseCover) / baseCover) * 100 : 0;
      } else {
        wce = baseCover > 0 ? ((baseCover - finalCover) / baseCover) * 100 : 0;
      }
      wce = Math.max(0, wce);

      const minObs = sorted.reduce((m, o) => {
        const valO = Number(getObservationPrimaryValue(trialCat, o) ?? 0);
        const valM = Number(getObservationPrimaryValue(trialCat, m) ?? 0);
        return valO < valM ? o : m;
      }, sorted[0] ?? {});

      const controlDaysVal = detailTrial.FinalControlDuration
        ? parseInt(detailTrial.FinalControlDuration, 10)
        : (detailTrial.Date ? Math.max(0, Math.round((new Date() - new Date(detailTrial.Date)) / 86400000)) : null);

      const allSpecies = new Set();
      sorted.forEach(o => {
        (o.weedDetails || []).forEach(wd => {
          if (wd.species && wd.species.toLowerCase() !== 'total') {
            allSpecies.add(canonicalizeWeedSpecies(wd.species));
          }
        });
      });

      const speciesMap = {};
      const baselineDaaVal = sorted.length > 0 ? getDaaVal(sorted[0]) : 0;
      allSpecies.forEach(sp => {
        speciesMap[sp] = [];
        sorted.forEach(o => {
          const match = (o.weedDetails || []).find(wd => canonicalizeWeedSpecies(wd.species) === sp);
          if (match) {
            speciesMap[sp].push({ daa: getDaaVal(o), cover: match.cover ?? 0, status: match.status || '' });
          }
          // Do NOT fabricate entries for species not present in this observation
        });
      });

      const speciesAnalysis = Object.entries(speciesMap).map(([sp, pts]) => {
        if (pts.length === 0) return null;
        const spSorted = pts.sort((a, b) => a.daa - b.daa);
        const spInit = spSorted[0]?.cover ?? 0;
        const spFinal = spSorted[spSorted.length - 1]?.cover ?? 0;
        const firstDetectedDaa = spSorted[0]?.daa ?? 0;
        const presentAtBaseline = firstDetectedDaa <= baselineDaaVal;

        // Include status in trajectory so AI can distinguish dead/desiccated vs unaffected at 0%
        const trajectory = spSorted.map(p => {
          const statusStr = p.status ? ` [${p.status}]` : '';
          return `DAA${p.daa}:${p.cover}%${statusStr}`;
        }).join(' → ');

        let analysis = `  ${sp}: ${trajectory}`;

        if (presentAtBaseline && spInit > 0) {
          const spWce = Math.max(0, ((spInit - spFinal) / spInit) * 100).toFixed(1);
          const spMin = Math.min(...spSorted.map(p => p.cover));
          const spMinDaa = spSorted.find(p => p.cover === spMin)?.daa ?? 0;
          analysis += ` | WCE ${spWce}% | Best suppression ${spMin}% at DAA${spMinDaa} | Final ${spFinal}%`;
        } else if (!presentAtBaseline) {
          const deadStatuses = ['dead', 'desiccated', 'dead/desiccated', 'top-kill', 'necrotic', 'killed', 'controlled'];
          const allDead = spSorted.every(p => (p.cover ?? 0) <= 2 && deadStatuses.some(ds => (p.status || '').toLowerCase().includes(ds)));
          if (allDead) {
            analysis += ` | First detected at DAA${firstDetectedDaa} as dead/controlled (not present at baseline — likely controlled by treatment)`;
          } else {
            analysis += ` | First detected at DAA${firstDetectedDaa} (not present at baseline)`;
          }
        } else {
          analysis += ` | Present at baseline with 0% cover | Final ${spFinal}%`;
        }

        return analysis;
      }).filter(Boolean).join('\n') || '  No per-species data recorded.';

      const fmtTrialDate = formatDate(detailTrial.Date) || 'N/A';



      const prompt = `You are a senior agronomist/scientist writing a professional ${cConf.name} field trial narrative for an official regulatory-style report (SOP/TDS validation standard).
      
      Do NOT include any observations about photo mismatches, data anomalies, or reporting inconsistencies in the main 5 sections. Any data anomalies or discrepancies must be appended strictly at the end, separated by a custom delimiter.
      
      Do NOT include any suggestions, recommendations, comments about further monitoring, or proposals for future testing inside the main 5 sections. Keep the 5 sections strictly factual, reporting only observed data and final factual performance assessments. All recommendations, suggestions, and speculative remarks must be appended strictly at the end after the delimiter.

TRIAL DATA:
- Product: ${detailTrial.FormulationName}
- Application date: ${fmtTrialDate}, Location: ${detailTrial.Location || 'N/A'}
- Dosage: ${detailTrial.Dosage || 'N/A'}
- Target ${targetLabel}: ${targetValue}
- Control days tracked: ${controlDaysVal != null ? controlDaysVal + ' days' : 'Ongoing'}
- Trial status: ${(detailTrial.IsCompleted === true || detailTrial.IsCompleted === 'true') ? 'Completed/Finalized' : 'Ongoing'}
- Rated result: ${detailTrial.Result || 'Not yet rated'}
- Replication: ${detailTrial.Replication || 'N/A'}
- Overall ${primaryMetricKey}: ${wce.toFixed(1)}% (initial ${baseCover}${primaryMetricUnit} → final ${finalCover}${primaryMetricUnit})
- Best overall suppression: ${Number(getObservationPrimaryValue(trialCat, minObs) ?? '?')}% at DAA ${minObs.daa ?? '?'}

FULL OBSERVATION TIMELINE (Days After Application → total ${targetLabel.toLowerCase()} level):
${obsLines || '  No observations recorded yet.'}

PER-SPECIES/TARGET BREAKDOWN:
${speciesAnalysis}

${cConf.name.toUpperCase()} CONTROL DURATION BENCHMARKS (use these exact thresholds):
- ≤7 days of effective suppression = Poor
- 8–17 days = Fair
- 18–27 days = Good
- 28+ days = Excellent
- "Effective suppression" means level stayed below 30% of initial level (or was maintained above 80% for positive nutrition/biostimulant metrics) before significant regrowth/decline.
- If target levels increase/decrease negatively at later DAAs after an initial response, regrowth or performance decline is occurring — note the regrowth DAA.

LANGUAGE AND TONE RULES — follow strictly:
1. Regulatory-neutral tone. Do NOT use aggressive or emotive language (avoid: "complete lack of efficacy", "product failed", "unacceptable", "benchmark for effective suppression"). Use neutral, factual phrasing: "inadequate control under the evaluated conditions", "no measurable suppression was observed", "no observable response attributable to the treatment", "indicating insufficient performance".
2. Do NOT speculate beyond observed data. Use level % data only.
3. Do NOT write "best or worst performance" comparisons — only state observed values objectively.
4. Do NOT use any markdown formatting (no **, no #, no bullet dashes, no hyphens as bullets) EXCEPT for single asterisks (*) to italicize scientific names and target headings. Plain text only otherwise.
5. Section headings as plain numbered text: "1. Application & Setup" on its own line.
6. SPECIES/TARGET HEADING RULE: Each target heading must be written as "*Common Name (Scientific Name)*" (using asterisks for italics) if scientific name is available. If no common name is known, write only the scientific name in italics like "*Scientific Name*".
6a. SCIENTIFIC NAME FORMATTING: Always italicize scientific names with asterisks (e.g., *Cynodon dactylon*, *Poaceae* spp., *Dactyloctenium aegyptium*). Capitalise only the Genus name; species/spp. must be lowercase. Keep casing consistent (e.g. use *Poaceae* spp. consistently, not poaceae Spp.).
7. Application date must be formatted as DD-Mon-YYYY (e.g. 19-Apr-2026). Dosage units: write "mL" not "ml". Write coordinates as provided. Use "at coordinates X, Y" — never "at location X, Y".
8. Do NOT use herbicide-only terminology like "phytotoxic" or "weed control efficiency" unless this is a herbicide trial. Use generic equivalents like "treatment injury symptoms" or "${primaryMetricLabel}" respectively.
9. Write in third person. Past tense for finalized trials, present tense for ongoing.
10. Include a concise, scientific conclusion in Section 5. If overall level dropped significantly, do NOT conclude that the treatment failed. Keep all comments about observation anomalies, data mismatch, suggestions, recommendations, or potential incorrect uploads completely out of the 5 main sections.
11. STATISTICAL TERMINOLOGY BY DESIGN TYPE: Since this trial has Replication = "${detailTrial.Replication || 'N/A'}", follow this rule:
    ${isStandardTrial 
      ? `This is a standard, non-replicated trial (Replication = N/A). Do NOT use any statistical validation terms (avoid: ANOVA, replication, variance, SD, SE, CV, proved, significant, achieved). Use purely observational language (e.g., observed, recorded, estimated, measured, detected). Do NOT claim statistical significance.` 
      : `This is a replicated trial design. You may use statistical terms (e.g., ANOVA, replications, variance, SD, SE, CV, significant, achieved) where appropriate to describe the statistical validity of the trial.`}
12. TIME-QUALIFY ALL EFFICACY AND REGROWTH STATEMENTS: Every statement of control or regrowth must be time-qualified (e.g. write "100% control was observed up to X DAA" instead of "achieved 100% control" or "successfully addressed", and "No regrowth was observed through the final assessment (X DAA)" instead of "No regrowth"). Do NOT overstate conclusions.
${trialCat === 'herbicide'
  ? `13. CROP-FREE LANGUAGE FOR NON-CROP TRIALS: Since this is a non-crop weed trial, you must NEVER refer to "the crop" or "crop population" or "crop injury". Instead, write "the weed population", "weed canopy", or "weed vegetation". E.g., write "The weed population exhibited dense vegetative growth prior to herbicide application." instead of "the crop exhibited full vegetative vigor".`
  : `13. CROP & TARGET CONTEXT: Refer accurately to the evaluated ${detailTrial.Crop || 'crop'} canopy and target (${targetValue}) throughout the narrative.`
}

OUTPUT STRUCTURE — write exactly these 5 sections, nothing else (keep the entire narrative concise and short to avoid repetitive summaries):

1. Application & Setup
One sentence. Start directly with the product name (no "Product X was applied" prefix — just "[Product name] was applied…"). Include dosage (with proper units), application date (DD-Mon-YYYY), coordinates, and all target species with scientific names in parentheses (italicized with asterisks).

2. Overall Efficacy Trajectory
Exactly 1 or 2 concise sentences. Follow this structure:
- "At DAA ${baseline ? getDaaVal(baseline) : 0}, total ${targetLabel.toLowerCase()} level was recorded at X%." Describe the final level and the presence, progression, or absence of treatment injury symptoms observed in the timeline notes.

3. Species-wise / Target Performance
For EACH target in the breakdown — write the italicized heading, then exactly 1 concise sentence:
- ONLY report DAA data points that are actually listed in the species trajectory. Do NOT fabricate or assume values.
- Track the cover change across observed DAAs using the [status] tags (e.g. [*Dead/Desiccated*], [*Top-kill*], [*Unaffected*]) in italics to describe the condition of each species.
- Write ONE closing summary sentence on its own line after all targets.

4. Control Duration Interpretation
Exactly 1 sentence. Follow this structure:
- Describe the change or reduction in target level over the observation period based on the data, and append the appropriate status sentence: If trial is "Ongoing", write: "As the trial remains ongoing, additional days of monitoring are required to determine the final control duration and classification under the evaluated field conditions." If trial is "Completed/Finalized", write: "Treatment performance was classified as [Poor/Fair/Good/Excellent], indicating [sufficient/highly effective/moderate/insufficient] control performance under the evaluated field conditions."

5. Agronomic Conclusion & Performance Assessment
Exactly 2 concise sentences:
- Detail the duration of effective control (if completed) or current active days of control (if ongoing), peak control level, and which targets were successfully addressed without regrowth.
- If the trial status is "Ongoing", write: "The treatment shows highly promising initial efficacy, and continued observation is required to fully validate its agronomic performance profile." If the trial status is "Completed/Finalized", conclude with a final factual agronomic performance assessment statement for the treatment under the evaluated conditions. Do NOT include future trial recommendations, suggestions for further evaluations, or speculative remarks."

DETAILED ANOMALIES & SUGGESTIONS (APPEND SEPARATELY):
At the very end of your response, after the 5 sections, write a delimiter line: "---ANOMALIES---"
Following this delimiter, perform:
1. Chronological and biological anomaly detection check.
2. Factual recommendations, suggestions for future trials, and comments regarding further monitoring or evaluations.
If none are present, write "None".`;

      const text = await generateTextWithAI(prompt, 'You are an agronomist generating professional trial report summaries.');
      
      let cleanNarrative = text;
      let anomalies = '';
      if (text.includes('---ANOMALIES---')) {
        const parts = text.split('---ANOMALIES---');
        cleanNarrative = parts[0].trim();
        anomalies = parts[1].trim();
      }

      setAiSummary(cleanNarrative);
      // ── Persist to Firebase so it survives refresh ──
      const obsCount = efficacy.length;
      const existing = safeJsonParse(detailTrial.AISummariesJSON, {});
      const updatedSummaries = { 
        ...existing, 
        narrative: cleanNarrative, 
        anomalies, 
        narrativeObsCount: obsCount, 
        narrativeGeneratedAt: new Date().toISOString() 
      };
      const updatedTrial = { ...detailTrial, AISummariesJSON: JSON.stringify(updatedSummaries) };
      updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
      setActiveTrial(updatedTrial);
      try { 
        await updateTrial({ ID: updatedTrial.ID, AISummariesJSON: updatedTrial.AISummariesJSON }, getAppState); 
      } catch(e) {
        console.error('Failed to save AI summary:', e);
      }
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI narrative saved!', type: 'success' } }));
    } catch (err) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `AI error: ${err.message}`, type: 'error' } }));
    } finally {
      setAiLoading(false);
    }
  }, [detailTrial, state.settings, state.trials, updateState, getAppState]);

  const handleSaveEditedAiSummary = async () => {
    if (!detailTrial) return;
    try {
      const existing = safeJsonParse(detailTrial.AISummariesJSON, {});
      const updatedSummaries = {
        ...existing,
        narrative: editedAiSummary,
        narrativeGeneratedAt: new Date().toISOString()
      };
      const updatedTrial = { ...detailTrial, AISummariesJSON: JSON.stringify(updatedSummaries) };
      
      const allTrials = getAppState().trials || [];
      updateState({ trials: allTrials.map(t => String(t.ID) === String(updatedTrial.ID) ? updatedTrial : t) });
      setActiveTrial(updatedTrial);
      setAiSummary(editedAiSummary);
      setIsEditingAiSummary(false);

      await updateTrial({ ID: updatedTrial.ID, AISummariesJSON: updatedTrial.AISummariesJSON }, getAppState);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI narrative updated', type: 'success' } }));
    } catch (err) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Failed to save: ${err.message}`, type: 'error' } }));
    }
  };

  // Load saved AI narrative when switching to AI tab or changing trial
  useEffect(() => {
    const saved = safeJsonParse(detailTrial?.AISummariesJSON, {});
    setAiSummary(saved.narrative || '');
    setIsEditingAiSummary(false);
    setEditedAiSummary(saved.narrative || '');
    setQrGenerated(false);
    setExportMenuOpen(false);
  }, [detailTrial?.ID]);

  // Automatically correct existing stale ratings (e.g. legacy/deleted observations not matching Result field) on trial selection
  useEffect(() => {
    if (!detailTrial) return;
    if (detailTrial.isManualRating) return; // Respect explicit manual ratings
    const efficacy = validateEfficacyData(safeJsonParse(detailTrial.EfficacyDataJSON, []), detailTrial.Category || activeCategory, true);
    const calculated = calculateResultRating(efficacy, detailTrial?.IsControl === true || detailTrial?.IsControl === 'true', detailTrial?.Category || activeCategory, detailTrial);
    if (calculated !== detailTrial.Result) {
      const updated = { ...detailTrial, Result: calculated };
      updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
      setActiveTrial(updated);
      updateTrial({ ID: updated.ID, Result: calculated }, getAppState).catch(console.error);
    }
  }, [detailTrial?.ID, detailTrial?.EfficacyDataJSON, detailTrial?.isManualRating, state.trials, updateState, getAppState]);

  // Close export menu on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const handler = (e) => { if (exportMenuRef.current && !exportMenuRef.current.contains(e.target)) setExportMenuOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [exportMenuOpen]);

  // Close card menus on outside click
  useEffect(() => {
    if (!openCardMenu) return;
    const handler = () => setOpenCardMenu(null);
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [openCardMenu]);

  const triggerExportWithCustomisation = useCallback((exportFn) => {
    if (!canDownload) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Download/Export permission is disabled for your account.', type: 'error' } }));
      return;
    }
    const currentProj = detailTrial ? projects.find(p => String(p.ID) === String(detailTrial.ProjectID)) : null;
    const isPotTrial = currentProj?.Design === 'PotTrial';
    const fields = isPotTrial
      ? (currentProj.PotFields || ['Plant Height', 'Branches', 'Flowers', 'Fruit Count', 'Yield']).map(f => ({ key: f, label: f }))
      : (getCategoryConfig(activeCategory).observationFields || []);
    const initialSelection = {};
    fields.forEach(f => {
      initialSelection[f.key] = true;
    });
    setReportFieldSelection(initialSelection);
    setPendingReportExport(() => exportFn);
    setCustomiseReportModalOpen(true);
  }, [activeCategory, canDownload, detailTrial, projects]);

  // ── EXPORT FUNCTIONS (delegated to trialReports.js service) ─────────
  const exportTxtReport     = useCallback((trial) => {
    if (!canDownload) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Download/Export permission is disabled for your account.', type: 'error' } }));
      return;
    }
    const proj = projects.find(p => p.ID === trial.ProjectID);
    exportFieldReportTxt(trial, proj?.Name || '');
  }, [projects, canDownload]);

  const exportCsv           = useCallback((trial) => {
    if (!canDownload) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Download/Export permission is disabled for your account.', type: 'error' } }));
      return;
    }
    exportToCSV(trial, activeCategory);
  }, [canDownload]);

  const exportJson          = useCallback((trial) => {
    if (!canDownload) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Download/Export permission is disabled for your account.', type: 'error' } }));
      return;
    }
    exportJsonFile(trial);
  }, [canDownload]);

  const exportHtmlSlide     = useCallback((trial) => {
    if (!canDownload) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Download/Export permission is disabled for your account.', type: 'error' } }));
      return;
    }
    const proj = projects.find(p => p.ID === trial.ProjectID);
    exportHtmlReport(trial, proj?.Name || '');
  }, [projects, canDownload]);

  const exportAllCsv        = useCallback(() => {
    if (!canDownload) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Download/Export permission is disabled for your account.', type: 'error' } }));
      return;
    }
    exportAllTrialsCSV(trials, projects, activeCategory);
  }, [trials, projects, activeCategory, canDownload]);

  const shareTrial          = useCallback((trial) => {
    if (!canDownload) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Download/Export permission is disabled for your account.', type: 'error' } }));
      return;
    }
    shareTrialFn(trial);
  }, [canDownload]);
  // Helper: check if AI narrative is stale before export
  const checkAiNarrativeBeforeExport = useCallback((trial, proceed) => {
    const saved = safeJsonParse(trial.AISummariesJSON, {});
    const currentObsCount = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []), trial.Category || activeCategory).length;
    const savedObsCount = saved.narrativeObsCount ?? null;
    const hasNarrative = !!saved.narrative;
    if (!hasNarrative) {
      // No narrative at all — offer to continue without or cancel
      if (window.confirm('No AI narrative has been generated for this trial yet.\n\nClick OK to download the report without AI narrative, or Cancel to go generate one first (AI tab).')) {
        proceed();
      }
      return;
    }
    if (savedObsCount !== null && currentObsCount > savedObsCount) {
      // Stale narrative — new observations added since last generation
      const genDate = saved.narrativeGeneratedAt ? new Date(saved.narrativeGeneratedAt).toLocaleString() : 'unknown';
      if (window.confirm(`New observations have been added since the AI narrative was last generated (${genDate}, based on ${savedObsCount} observation${savedObsCount !== 1 ? 's' : ''}).\n\nCurrently there ${currentObsCount === 1 ? 'is' : 'are'} ${currentObsCount} observation${currentObsCount !== 1 ? 's' : ''}.\n\nClick OK to download with the existing narrative, or Cancel to regenerate first (AI tab).`)) {
        proceed();
      }
      return;
    }
    // Narrative is fresh — proceed directly
    proceed();
  }, []);

  // PDF variants — matching legacy buttons exactly
  const handleExportPdf          = useCallback((trial, opts = {}) => checkAiNarrativeBeforeExport(trial, () => generateComprehensivePdf(trial, { withIngredients: true,  withWeeds: false, withTimeline: false, ...opts, formulations: state.formulations || [] })), [state.formulations, checkAiNarrativeBeforeExport]);
  const handleExportPdfNoIng     = useCallback((trial, opts = {}) => checkAiNarrativeBeforeExport(trial, () => generateComprehensivePdf(trial, { withIngredients: false, withWeeds: false, withTimeline: false, ...opts, formulations: state.formulations || [] })), [state.formulations, checkAiNarrativeBeforeExport]);
  const handleExportPdfWeedsIng  = useCallback((trial, opts = {}) => checkAiNarrativeBeforeExport(trial, () => generateComprehensivePdf(trial, { withIngredients: true,  withWeeds: true,  withTimeline: false, ...opts, formulations: state.formulations || [] })), [state.formulations, checkAiNarrativeBeforeExport]);
  const handleExportPdfWeeds     = useCallback((trial, opts = {}) => checkAiNarrativeBeforeExport(trial, () => generateComprehensivePdf(trial, { withIngredients: false, withWeeds: true,  withTimeline: false, ...opts, formulations: state.formulations || [] })), [state.formulations, checkAiNarrativeBeforeExport]);
  const handleExportFullNoIng    = useCallback((trial, opts = {}) => checkAiNarrativeBeforeExport(trial, () => generateComprehensivePdf(trial, { withIngredients: false, withWeeds: true,  withTimeline: true,  ...opts, formulations: state.formulations || [] })), [state.formulations, checkAiNarrativeBeforeExport]);
  const handleExportFullIng      = useCallback((trial, opts = {}) => checkAiNarrativeBeforeExport(trial, () => generateComprehensivePdf(trial, { withIngredients: true,  withWeeds: true,  withTimeline: true,  ...opts, formulations: state.formulations || [] })), [state.formulations, checkAiNarrativeBeforeExport]);
  // Scientific PDF variants — pass narrative into report
  const handleExportSciPdf       = useCallback((trial, opts = {}) => checkAiNarrativeBeforeExport(trial, () => { const saved = safeJsonParse(trial.AISummariesJSON, {}); const aiSummary = saved.narrative || saved.cover || ''; generateScientificReport(trial, { withIngredients: false, aiSummary, ...opts, formulations: state.formulations || [] }); }), [state.formulations, checkAiNarrativeBeforeExport]);
  const handleExportSciPdfIng    = useCallback((trial, opts = {}) => checkAiNarrativeBeforeExport(trial, () => { const saved = safeJsonParse(trial.AISummariesJSON, {}); const aiSummary = saved.narrative || saved.cover || ''; generateScientificReport(trial, { withIngredients: true,  aiSummary, ...opts, formulations: state.formulations || [] }); }), [state.formulations, checkAiNarrativeBeforeExport]);
  // DOC variants
  const handleExportDocNoIng     = useCallback((trial) => exportTrialDocx(trial, { withIngredients: false, withWeeds: true,  formulations: state.formulations || [] }), [state.formulations]);
  const handleExportDocIng       = useCallback((trial) => exportTrialDocx(trial, { withIngredients: true,  withWeeds: true,  formulations: state.formulations || [] }), [state.formulations]);
  // PPT
  const handleExportPpt          = useCallback((trial) => generatePpt(trial), []);
  // Advanced Excel (11-Sheet)
  const handleExportAdvancedExcel = useCallback(async (trial) => {
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Generating Advanced Excel Report...', type: 'info' } }));
    try {
      const { AdvancedReportGenerator } = await import('../services/advancedReportGenerator.js');
      const trialProj = (state.projects || []).find(p => String(p.ID) === String(trial.ProjectID));
      const generator = new AdvancedReportGenerator(trial, activeCategory, trialProj);
      await generator.generateCompleteReport();
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Report generated successfully!', type: 'success' } }));
    } catch (error) {
      console.error(error);
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Failed to generate report: ${error.message}`, type: 'error' } }));
    }
  }, [activeCategory]);

  // Miklens Bio Institutional Bio-Efficacy & Phytotoxicity Dossier (15-Page Regulatory Protocol)
  const handleExportInstitutionalDossier = useCallback(async (trial, format = 'pdf') => {
    if (!canDownload) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Download permission is disabled for your account.', type: 'error' } }));
      return;
    }
    const t = trial || detailTrial;
    if (!t) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Trial data not found.', type: 'error' } }));
      return;
    }

    window.dispatchEvent(new CustomEvent('app:toast', {
      detail: { msg: `Generating 15-Page Miklens Bio Institutional Dossier (${format.toUpperCase()})...`, type: 'info' }
    }));

    try {
      const [{ buildInstitutionalReportData }, { generateInstitutionalPDF, generateInstitutionalDocx }] = await Promise.all([
        import('../services/institutionalReportBridge.js'),
        import('../services/institutionalReportRenderer.js')
      ]);
      const dossierData = buildInstitutionalReportData(t, state);
      if (format === 'pdf') {
        await generateInstitutionalPDF(dossierData);
      } else {
        await generateInstitutionalDocx(dossierData);
      }
      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: { msg: `Miklens Bio Dossier (${format.toUpperCase()}) generated successfully!`, type: 'success' }
      }));
    } catch (err) {
      console.error('Failed to generate institutional dossier:', err);
      window.dispatchEvent(new CustomEvent('app:toast', {
        detail: { msg: `Failed to generate dossier: ${err.message}`, type: 'error' }
      }));
    }
  }, [canDownload, detailTrial, state]);

  const handleAiSingleGenerate = useCallback(async (trial) => {
    if (isViewer) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot generate AI reports.', type: 'error' } }));
      return;
    }
    const geminiKeys = getAPIKeys('gemini');
    if (!geminiKeys.length) { window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Add a Gemini API key in Settings first', type: 'error' } })); return; }
    const efficacy = validateEfficacyData(safeJsonParse(trial.EfficacyDataJSON, []), trial.Category || activeCategory);
    if (efficacy.length === 0) { window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'No observations to analyze. Log observations first.', type: 'error' } })); return; }
    setAiGenRunning(true);
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Generating AI efficacy report for ${trial.FormulationName}...`, type: 'info' } }));
    try {
      const trialCat = trial.Category || 'herbicide';
      const cConf = getCategoryConfig(trialCat);
      const targetLabel = cConf.targetLabel || 'Weed Species';
      const targetField = cConf.targetField || 'WeedSpecies';
      const targetValue = trialCat === 'herbicide'
        ? (trial.WeedSpecies || 'Not specified')
        : (trial[targetField] || 'Not specified');
      const primaryField = getPrimaryObservationField(trialCat);
      const primaryMetricLabel = cConf.primaryMetric?.label || 'Efficacy';
      const obsText = efficacy.map(o => {
        const val = o[primaryField] ?? o.weedCover ?? 0;
        const details = (o.weedDetails || []).map(w => `${w.species} ${w.cover}% ${w.status}`).join(', ');
        return `DAA ${o.daa}: value=${val} [${details}]`;
      }).join('; ');
      const prompt = `You are an expert agricultural scientist. Write a concise scientific narrative (3-5 paragraphs) for this ${cConf.name} efficacy trial:\n\nFormulation: ${trial.FormulationName}\nDosage: ${trial.Dosage}\nTarget ${targetLabel}: ${targetValue}\nLocation: ${trial.Location}\nDate Applied: ${trial.Date}\nResult Rating: ${trial.Result}\nObservations: ${obsText}\nWeather: Temp ${trial.Temperature}°C, Humidity ${trial.Humidity}%, Wind ${trial.Windspeed} km/h\n\nAddress: initial ${cConf.observationFields?.[0]?.label || 'level'}, response trajectory, final efficacy (${primaryMetricLabel}), and recommendation.`;
      const text = await generateTextWithAI(prompt, 'You are an agricultural researcher writing official trial narrative reports.');
      const summaries = { cover: text, generatedAt: new Date().toISOString() };
      const updated = { ...trial, AISummariesJSON: JSON.stringify(summaries) };
      updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
      if (activeTrial?.ID === updated.ID) setActiveTrial(updated);
      try { await updateTrial({ ID: updated.ID, AISummariesJSON: updated.AISummariesJSON }, getAppState); } catch(e) {}
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI report saved!', type: 'success' } }));
      setDetailTab('ai');
    } catch(err) {
      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI generation failed: ' + err.message, type: 'error' } }));
    } finally { setAiGenRunning(false); }
  }, [state.settings, state.trials, activeTrial, updateState, getAppState]);

  const handleSavePhotoEdit = useCallback(async () => {
    if (!activeTrial || !photoEditModal) return;
    const photos = safeJsonParse(activeTrial.PhotoURLs, []);
    const oldPhoto = photos[photoEditModal.idx];
    const oldDate = oldPhoto?.date;
    const newDate = photoEditModal.date;

    // Find sequence rank of this photo in chronological order before updating it
    const sortedOriginalPhotos = [...photos].sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
    const rank = sortedOriginalPhotos.indexOf(oldPhoto);

    photos[photoEditModal.idx] = { ...oldPhoto, label: photoEditModal.label, date: formatPhotoDate(newDate) };

    const efficacyData = validateEfficacyData(safeJsonParse(activeTrial.EfficacyDataJSON, []), activeTrial.Category || activeCategory, true);
    let efficacyChanged = false;

    if (oldDate && newDate && oldDate !== newDate) {
      const oldDaa = activeTrial.Date ? calculateDAA(oldDate, activeTrial.Date) : null;
      const newDaa = activeTrial.Date ? calculateDAA(newDate, activeTrial.Date) : null;

      // 1. Try matching by photoUrl
      let matched = false;
      const photoUrlToMatch = oldPhoto?.url || oldPhoto?.fileData;
      if (photoUrlToMatch) {
        efficacyData.forEach(obs => {
          if (obs.photoUrl === photoUrlToMatch) {
            obs.date = newDate;
            if (newDaa !== null) obs.daa = newDaa;
            efficacyChanged = true;
            matched = true;

            // Check if there is an existing observation with the same DAA
            const duplicateObs = efficacyData.find(o => o !== obs && Number(o.daa) === Number(newDaa));
            if (duplicateObs) {
              const confirmMerge = window.confirm(
                `An observation at DAA ${newDaa} already exists. Do you want to merge this photo's observation metrics into the existing DAA ${newDaa} observation and delete the duplicate entry?`
              );
              if (confirmMerge) {
                const count = duplicateObs.sampleCount || 1;
                const config = getCategoryConfig(activeTrial.Category || activeCategory);
                const fieldsToMerge = [
                  ...(config.observationFields || []).map(f => f.key),
                  'weedCover'
                ];
                
                fieldsToMerge.forEach(key => {
                  if (obs[key] !== undefined && obs[key] !== null && obs[key] !== '') {
                    const val1 = parseFloat(duplicateObs[key]);
                    const val2 = parseFloat(obs[key]);
                    if (!isNaN(val1) && !isNaN(val2)) {
                      duplicateObs[key] = Number((((val1 * count) + val2) / (count + 1)).toFixed(2));
                    } else if (!isNaN(val2)) {
                      duplicateObs[key] = val2;
                    }
                  }
                });
                
                const speciesMap = new Map();
                const addSpecies = (item) => {
                  if (!item || !item.species) return;
                  const existingSpec = speciesMap.get(item.species);
                  const coverVal = parseFloat(item.cover);
                  if (existingSpec) {
                    if (!isNaN(coverVal)) {
                      const specCount = existingSpec.count || 1;
                      const oldCov = parseFloat(existingSpec.cover);
                      existingSpec.cover = !isNaN(oldCov) ? Number((((oldCov * specCount) + coverVal) / (specCount + 1)).toFixed(2)) : coverVal;
                      existingSpec.count = specCount + 1;
                    }
                    if (item.status && !existingSpec.status.includes(item.status)) {
                      existingSpec.status = [existingSpec.status, item.status].filter(Boolean).join(', ');
                    }
                    if (item.notes && !existingSpec.notes.includes(item.notes)) {
                      existingSpec.notes = [existingSpec.notes, item.notes].filter(Boolean).join(' | ');
                    }
                  } else {
                    speciesMap.set(item.species, {
                      ...item,
                      cover: !isNaN(coverVal) ? coverVal : null,
                      count: 1
                    });
                  }
                };

                (duplicateObs.weedDetails || []).forEach(addSpecies);
                (obs.weedDetails || []).forEach(addSpecies);
                duplicateObs.weedDetails = Array.from(speciesMap.values()).map(({ count, ...rest }) => rest);

                if (obs.notes) {
                  duplicateObs.notes = [duplicateObs.notes, obs.notes].filter(Boolean).join(' | ');
                }

                duplicateObs.sampleCount = count + 1;
                obs._toDelete = true;
              }
            }
          }
        });

        const beforeLen = efficacyData.length;
        const filtered = efficacyData.filter(o => !o._toDelete);
        if (filtered.length !== beforeLen) {
          efficacyData.length = 0;
          efficacyData.push(...filtered);
        }
      }

      // 2. Fallback to sequence rank (index of sorted list)
      if (!matched && rank >= 0) {
        const sortedEff = [...efficacyData].sort((a, b) => (parseFloat(a.daa) || 0) - (parseFloat(b.daa) || 0));
        const obsToUpdate = sortedEff[rank];
        if (obsToUpdate) {
          const mainObs = efficacyData.find(o => o.daa === obsToUpdate.daa && o.date === obsToUpdate.date);
          if (mainObs) {
            mainObs.date = newDate;
            if (newDaa !== null) mainObs.daa = newDaa;
            efficacyChanged = true;

            // Check if there is an existing observation with the same DAA
            const duplicateObs = efficacyData.find(o => o !== mainObs && Number(o.daa) === Number(newDaa));
            if (duplicateObs) {
              const confirmMerge = window.confirm(
                `An observation at DAA ${newDaa} already exists. Do you want to merge this photo's observation metrics into the existing DAA ${newDaa} observation and delete the duplicate entry?`
              );
              if (confirmMerge) {
                const count = duplicateObs.sampleCount || 1;
                const config = getCategoryConfig(activeTrial.Category || activeCategory);
                const fieldsToMerge = [
                  ...(config.observationFields || []).map(f => f.key),
                  'weedCover'
                ];
                
                fieldsToMerge.forEach(key => {
                  if (mainObs[key] !== undefined && mainObs[key] !== null && mainObs[key] !== '') {
                    const val1 = parseFloat(duplicateObs[key]);
                    const val2 = parseFloat(mainObs[key]);
                    if (!isNaN(val1) && !isNaN(val2)) {
                      duplicateObs[key] = Number((((val1 * count) + val2) / (count + 1)).toFixed(2));
                    } else if (!isNaN(val2)) {
                      duplicateObs[key] = val2;
                    }
                  }
                });
                
                const speciesMap = new Map();
                const addSpecies = (item) => {
                  if (!item || !item.species) return;
                  const existingSpec = speciesMap.get(item.species);
                  const coverVal = parseFloat(item.cover);
                  if (existingSpec) {
                    if (!isNaN(coverVal)) {
                      const specCount = existingSpec.count || 1;
                      const oldCov = parseFloat(existingSpec.cover);
                      existingSpec.cover = !isNaN(oldCov) ? Number((((oldCov * specCount) + coverVal) / (specCount + 1)).toFixed(2)) : coverVal;
                      existingSpec.count = specCount + 1;
                    }
                    if (item.status && !existingSpec.status.includes(item.status)) {
                      existingSpec.status = [existingSpec.status, item.status].filter(Boolean).join(', ');
                    }
                    if (item.notes && !existingSpec.notes.includes(item.notes)) {
                      existingSpec.notes = [existingSpec.notes, item.notes].filter(Boolean).join(' | ');
                    }
                  } else {
                    speciesMap.set(item.species, {
                      ...item,
                      cover: !isNaN(coverVal) ? coverVal : null,
                      count: 1
                    });
                  }
                };

                (duplicateObs.weedDetails || []).forEach(addSpecies);
                (mainObs.weedDetails || []).forEach(addSpecies);
                duplicateObs.weedDetails = Array.from(speciesMap.values()).map(({ count, ...rest }) => rest);

                if (mainObs.notes) {
                  duplicateObs.notes = [duplicateObs.notes, mainObs.notes].filter(Boolean).join(' | ');
                }

                duplicateObs.sampleCount = count + 1;
                
                const obsIdx = efficacyData.indexOf(mainObs);
                if (obsIdx !== -1) {
                  efficacyData.splice(obsIdx, 1);
                }
              }
            }
          }
        }
      }
    }

    if (efficacyChanged) {
      efficacyData.sort((a, b) => a.daa - b.daa);
    }

    const updated = {
      ...activeTrial,
      PhotoURLs: JSON.stringify(photos),
      ...(efficacyChanged ? { EfficacyDataJSON: JSON.stringify(efficacyData) } : {})
    };

    updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
    setActiveTrial(updated);
    setPhotoEditModal(null);
    try {
      await updateTrial({
        ID: updated.ID,
        PhotoURLs: updated.PhotoURLs,
        ...(efficacyChanged ? { EfficacyDataJSON: updated.EfficacyDataJSON } : {})
      }, getAppState);
    } catch (e) {}
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Photo updated', type: 'success' } }));
  }, [activeTrial, photoEditModal, state.trials, updateState, getAppState]);

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden w-full max-w-full min-w-0">
      <TopBar title="Trials" onMenuClick={onMenuClick} />

      {/* Return to AI Assistant Sticky Top Banner */}
      {isFromAi && (
        <div className="bg-gradient-to-r from-emerald-900 via-slate-900 to-emerald-950 text-white px-4 py-2.5 flex items-center justify-between shadow-md border-b border-emerald-500/30 z-30 shrink-0 animate-fade-in">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-400 shrink-0">
              <Sparkles className="w-3.5 h-3.5" />
            </div>
            <div className="truncate">
              <span className="text-xs font-bold text-emerald-300">Viewing from AI Assistant: </span>
              <span className="text-xs text-white font-bold truncate">
                {activeTrial ? `${activeTrial.FormulationName} (${activeTrial.TrialID || activeTrial.ID})` : 'Field Trial Plot'}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const retId = location.state?.returnSessionId || sessionStorage.getItem('last_ai_session_id');
                if (retId) updateState({ currentAiChatSessionId: retId });
                sessionStorage.setItem('return_to_ai_assistant', 'true');
                navigate('/ai-assistant');
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl text-xs font-black transition shadow-sm active:scale-95 cursor-pointer"
            >
              <span>⬅ Return to AI Chat</span>
            </button>
          </div>
        </div>
      )}

      {recoveryDraft && (
        <div className="bg-amber-50 border-b border-amber-200/60 px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 bg-amber-100 rounded-lg text-amber-800">
              <Activity className="w-4 h-4 text-amber-600 animate-pulse" />
            </div>
            <div className="text-left">
              <p className="text-xs font-semibold text-slate-800">Recovered Trial Draft Detected</p>
              <p className="text-[10px] text-slate-500">We found progress on your unsaved draft of: <span className="font-semibold text-slate-700">{recoveryDraft.formData?.FormulationName || 'Unnamed Formulation'}</span></p>
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            <button
              onClick={handleRestoreRecoveryDraft}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[10px] font-semibold transition"
            >
              Restore Progress
            </button>
            <button
              onClick={handleDismissRecoveryDraft}
              className="px-2.5 py-1.5 hover:bg-slate-200/50 text-slate-500 rounded-lg text-[10px] font-medium transition"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto overflow-x-hidden w-full max-w-full min-w-0">
        {/* Compact Mobile Field Stats Strip */}
        <div className="sm:hidden px-3.5 py-1.5 flex items-center justify-between border-b border-slate-200/60 bg-white/60 backdrop-blur-xs text-[11px] text-slate-600">
          <div className="flex items-center gap-1.5 truncate">
            <span className="font-bold text-slate-800">{trials.length} Plots</span>
            <span>•</span>
            <span className="text-[#154734] font-semibold">{tabCounts.active || 0} active</span>
            <span>•</span>
            <span>{avgEfficacy > 0 ? `${avgEfficacy}% eff.` : 'Tracking'}</span>
          </div>
          <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full capitalize shrink-0">{activeCategory}</span>
        </div>

        {/* Desktop / Tablet Analytics Hero Banner */}
        <div className="hidden sm:block mx-4 mt-3 mb-2 relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-[#0e3525] p-5 text-white shadow-md border border-slate-700/60">
          <div className="absolute -right-10 -top-10 w-60 h-60 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute right-1/3 -bottom-10 w-44 h-44 bg-teal-500/10 rounded-full blur-2xl pointer-events-none" />

          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                  <Activity className="w-3 h-3" /> Field R&D Trial Intelligence
                </span>
                <span className="text-xs text-slate-400 capitalize">• {activeCategory} Diagnostics</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white flex items-center gap-2">
                Trial Field Plots
                <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-white/10 text-slate-200">
                  {trials.length} Plots
                </span>
              </h1>
              <p className="text-slate-300 text-xs mt-1 max-w-xl leading-relaxed">
                {activeCategory === 'nutrition'
                  ? 'Crop nutrition diagnostics, vegetative vigor, Brix/chlorophyll dynamics, agronomic inputs, and yield tracking.'
                  : activeCategory === 'biostimulant'
                  ? 'Plant stress mitigation, root/canopy bio-enhancement, growth index tracking, and yield resilience.'
                  : activeCategory === 'fungicide'
                  ? 'Fungal disease incidence suppression, AUDPC tracking, protective barriers, and crop health scoring.'
                  : activeCategory === 'pesticide'
                  ? 'Insect pest knock-down, mortality efficacy, predator safety, and pest suppression tracking.'
                  : 'Live agronomic monitoring, weed efficacy tracking, photo comparisons, and EPPO/EWRS residual lifecycles.'}
              </p>
            </div>

            {/* Quick KPI stats strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
              <div className="bg-white/5 backdrop-blur-xs rounded-xl p-2.5 border border-white/10 flex flex-col">
                <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wider">Active Plots</span>
                <span className="text-base sm:text-lg font-bold text-white mt-0.5">{tabCounts.active}</span>
                <span className="text-[10px] text-slate-400">In-progress live</span>
              </div>
              <div className="bg-emerald-500/10 backdrop-blur-xs rounded-xl p-2.5 border border-emerald-500/20 flex flex-col">
                <span className="text-[10px] font-medium text-emerald-300 uppercase tracking-wider flex items-center gap-1">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '🌿 Mean Vigor' :
                   activeCategory === 'fungicide' ? '🛡️ Mean Control' :
                   activeCategory === 'pesticide' ? '⚡ Mean Mortality' : '⚡ Mean Efficacy'}
                </span>
                <span className="text-base sm:text-lg font-bold text-emerald-400 mt-0.5">
                  {avgEfficacy > 0 ? (activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? `+${avgEfficacy}%` : `${avgEfficacy}%`) : '–'}
                </span>
                <span className="text-[10px] text-emerald-300/70">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? `${performanceCounts.highKill} high-vigor plots` :
                   activeCategory === 'fungicide' ? `${performanceCounts.highKill} high-control plots` :
                   `${performanceCounts.highKill} high-kill plots`}
                </span>
              </div>
              <div className="bg-amber-500/10 backdrop-blur-xs rounded-xl p-2.5 border border-amber-500/20 flex flex-col">
                <span className="text-[10px] font-medium text-amber-300 uppercase tracking-wider flex items-center gap-1">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? '📅 Crop Monitoring' :
                   activeCategory === 'fungicide' ? '🛡️ Protection Period' :
                   activeCategory === 'pesticide' ? '⏳ Knockdown Duration' : '⏳ Mean Residual'}
                </span>
                <span className="text-base sm:text-lg font-bold text-amber-400 mt-0.5">
                  {avgControlDays > 0 ? `${avgControlDays}d` : '–'}
                </span>
                <span className="text-[10px] text-amber-300/70">
                  {activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? `${performanceCounts.longControl} active monitoring (≥15d)` :
                   activeCategory === 'fungicide' ? `${performanceCounts.longControl} with ≥15d protection` :
                   activeCategory === 'pesticide' ? `${performanceCounts.longControl} with ≥15d suppression` :
                   `${performanceCounts.longControl} with ≥15d control`}
                </span>
              </div>
              <div className="bg-blue-500/10 backdrop-blur-xs rounded-xl p-2.5 border border-blue-500/20 flex flex-col">
                <span className="text-[10px] font-medium text-blue-300 uppercase tracking-wider flex items-center gap-1">
                  📸 Photographed
                </span>
                <span className="text-base sm:text-lg font-bold text-blue-400 mt-0.5">
                  {performanceCounts.hasPhotos}
                </span>
                <span className="text-[10px] text-blue-300/70">{tabCounts.finalized} finalized</span>
              </div>
            </div>
          </div>
        </div>

        {/* ── TOOLBAR (Modularized) ── */}
        <TrialFiltersBar
          search={search}
          setSearch={setSearch}
          onOpenVoiceScout={() => setIsVoiceScoutOpen(true)}
          filterOwner={filterOwner}
          setFilterOwner={setFilterOwner}
          ownerOptions={ownerOptions}
          showFilters={showFilters}
          setShowFilters={setShowFilters}
          isTimelineView={isTimelineView}
          setIsTimelineView={setIsTimelineView}
          viewMode={viewMode}
          setViewMode={setViewMode}
          isViewer={isViewer}
          exportAllCsv={exportAllCsv}
          handleSyncAllPhotosFromDrive={handleSyncAllPhotosFromDrive}
          syncingAllPhotos={syncingAllPhotos}
          syncHealOnly={syncHealOnly}
          setSyncHealOnly={setSyncHealOnly}
          handlePrecacheOfflinePhotos={handlePrecacheOfflinePhotos}
          precachingOfflinePhotos={precachingOfflinePhotos}
          armFileInputRef={armFileInputRef}
          handleARMImportChange={handleARMImportChange}
          handleARMImportClick={handleARMImportClick}
          handleOpenModal={handleOpenModal}
          filterFormulation={filterFormulation}
          setFilterFormulation={setFilterFormulation}
          formulations={formulations}
          filterProject={filterProject}
          setFilterProject={setFilterProject}
          projects={projects}
          filterResult={filterResult}
          setFilterResult={setFilterResult}
          sortBy={sortBy}
          setSortBy={setSortBy}
          filterDateStart={filterDateStart}
          setFilterDateStart={setFilterDateStart}
          filterDateEnd={filterDateEnd}
          setFilterDateEnd={setFilterDateEnd}
          onResetFilters={() => {
            setSearch('');
            setFilterFormulation('');
            setFilterResult('');
            setFilterProject('');
            setFilterDateStart('');
            setFilterDateEnd('');
            setSortBy('date-desc');
            setFilterOwner('all');
            setPerformanceFilter('all');
          }}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          tabCounts={tabCounts}
          performanceFilter={performanceFilter}
          setPerformanceFilter={setPerformanceFilter}
          performanceCounts={performanceCounts}
          activeCategory={activeCategory}
        />

        {/* ── GRID ── */}
        <div className={`p-4 transition-all duration-200 ${selectedForBulk.size > 0 ? 'pb-36 sm:pb-24' : 'pb-24 sm:pb-12'}`}>
          {activeTab === 'rcbd' && (
            <div className="mb-4 bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-100 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
              <div className="flex items-start gap-3">
                <Info className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
                <div>
                  <h4 className="font-bold text-slate-800 text-sm">Trial Layouts & Designs</h4>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Understand Randomized Complete Block Design (RCBD), Completely Randomized Design (CRD), Split-Plot, and other layouts.
                  </p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setIsDesignGuideOpen(true)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2 rounded-lg transition-colors shadow-sm whitespace-nowrap self-start sm:self-auto"
              >
                View Design Guide
              </button>
            </div>
          )}
          {filteredTrials.length > 0 ? (
            activeTab === 'rcbd' ? (
              <div className="space-y-5">
                {/* ── 1. DESIGN QUICK FILTER TABS ── */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none border-b border-slate-200 dark:border-slate-800">
                  {[
                    { id: 'all', label: 'All Designs', count: projectDesignCounts.total, icon: '🌐' },
                    { id: 'pot', label: 'Pot Trials', count: projectDesignCounts.pot, icon: '🪴' },
                    { id: 'rcbd', label: 'RCBD Field', count: projectDesignCounts.rcbd, icon: '📐' },
                    { id: 'crd', label: 'CRD Designs', count: projectDesignCounts.crd, icon: '🔬' },
                    { id: 'split', label: 'Split-Plot', count: projectDesignCounts.split, icon: '⚡' },
                    { id: 'other', label: 'Other', count: projectDesignCounts.other, icon: '📦' },
                  ].map(tab => {
                    const isActive = projectDesignTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setProjectDesignTab(tab.id)}
                        className={`flex items-center gap-2 px-3.5 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 whitespace-nowrap ${
                          isActive
                            ? 'border-emerald-500 text-emerald-700 dark:text-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30'
                            : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="text-sm">{tab.icon}</span>
                        <span>{tab.label}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                          isActive 
                            ? 'bg-emerald-200/80 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200'
                            : 'bg-slate-200/80 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                        }`}>
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* ── 2. PROJECT SEARCH, FILTERS & VIEW MODE CONTROLS ── */}
                <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-4 shadow-sm space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    {/* Left: Search & Filter inputs */}
                    <div className="flex-1 flex flex-col sm:flex-row items-center gap-2.5">
                      <div className="flex-1 w-full relative">
                        <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
                        <input
                          type="text"
                          placeholder="Search projects by name, investigator, location..."
                          value={projectSearchQuery}
                          onChange={e => setProjectSearchQuery(e.target.value)}
                          className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white dark:bg-slate-800 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                        />
                        {projectSearchQuery && (
                          <button onClick={() => setProjectSearchQuery('')} className="absolute right-2.5 top-2 text-xs font-semibold text-slate-400 hover:text-slate-600">✕</button>
                        )}
                      </div>

                      <div className="w-full sm:w-44">
                        <select
                          value={projectDesignFilter}
                          onChange={e => setProjectDesignFilter(e.target.value)}
                          className="w-full px-3 py-2 text-xs sm:text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white dark:bg-slate-800 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <option value="">All Designs</option>
                          {projectFilterOptions.designs.map(d => (
                            <option key={d} value={d}>{d}</option>
                          ))}
                        </select>
                      </div>

                      <div className="w-full sm:w-44">
                        <select
                          value={projectInvestigatorFilter}
                          onChange={e => setProjectInvestigatorFilter(e.target.value)}
                          className="w-full px-3 py-2 text-xs sm:text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white dark:bg-slate-800 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <option value="">All Investigators</option>
                          {projectFilterOptions.investigators.map(i => (
                            <option key={i} value={i}>{i}</option>
                          ))}
                        </select>
                      </div>

                      {(projectSearchQuery || projectDesignFilter || projectInvestigatorFilter || (projectDesignTab && projectDesignTab !== 'all')) && (
                        <button
                          onClick={() => {
                            setProjectSearchQuery('');
                            setProjectDesignFilter('');
                            setProjectInvestigatorFilter('');
                            setProjectDesignTab('all');
                          }}
                          className="px-3 py-2 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-lg transition whitespace-nowrap self-stretch sm:self-auto"
                        >
                          Reset Filters
                        </button>
                      )}
                    </div>

                    {/* Right: Display Mode Switcher (Focus Mode vs Stacked Accordion) */}
                    <div className="flex items-center gap-1.5 p-1 bg-slate-200/70 dark:bg-slate-700/60 rounded-xl self-start sm:self-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setProjectDisplayMode('focus');
                          localStorage.setItem('trials_project_display_mode', 'focus');
                        }}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm ${
                          projectDisplayMode === 'focus'
                            ? 'bg-emerald-600 text-white shadow-emerald-600/30'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                        title="Focus on 1 project at a time with instant switcher and rapid data recording (No projects pushed below!)"
                      >
                        <Target className="w-3.5 h-3.5" />
                        <span>Single Project Focus</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setProjectDisplayMode('stacked');
                          localStorage.setItem('trials_project_display_mode', 'stacked');
                        }}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm ${
                          projectDisplayMode === 'stacked'
                            ? 'bg-emerald-600 text-white shadow-emerald-600/30'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                        title="View multiple projects vertically stacked in expandable accordions"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>Stacked Accordion</span>
                      </button>
                    </div>
                  </div>

                  {/* Quick Carousel / Switcher Bar */}
                  {matchedProjectIds.length > 0 && (
                    <div className="border-t border-slate-200/60 dark:border-slate-700 pt-3">
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                          <Zap className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                          <span>{projectDisplayMode === 'focus' ? 'Active Project Carousel' : 'Quick Jump Navigator'} ({matchedProjectIds.length} Available)</span>
                        </p>
                        {projectDisplayMode === 'focus' && (
                          <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500">
                            <span>Navigate with</span>
                            <kbd className="px-1.5 py-0.5 text-[10px] bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded font-mono font-bold shadow-xs">[</kbd>
                            <span>and</span>
                            <kbd className="px-1.5 py-0.5 text-[10px] bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded font-mono font-bold shadow-xs">]</kbd>
                            <span>keys</span>
                          </div>
                        )}
                      </div>
                      
                      <div className="flex items-center gap-2">
                        {projectDisplayMode === 'focus' && (
                          <button
                            type="button"
                            disabled={currentFocusedIndex <= 0}
                            onClick={handlePrevProject}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition shrink-0"
                            title="Previous Project (Shortcut: [ )"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                        )}

                        <div className="flex-1 flex gap-2 overflow-x-auto pb-1.5 scrollbar-thin">
                          {matchedProjectIds.map((pid) => {
                            const proj = projectMap[pid];
                            if (!proj) return null;
                            const trialsList = groupedRcbdTrials.groups[pid] || [];
                            const isCurrent = pid === focusedProjectId;
                            const isPot = String(proj.Design || '').toLowerCase().includes('pot') || String(proj.Name || '').toLowerCase().includes('pot');

                            return (
                              <button
                                key={pid}
                                type="button"
                                onClick={() => {
                                  setFocusedProjectId(pid);
                                  if (projectDisplayMode === 'stacked') {
                                    setCollapsedSections(prev => {
                                      if (accordionSoloMode) {
                                        const next = {};
                                        Object.keys(groupedRcbdTrials.groups).forEach(id => {
                                          if (id !== pid) next[id] = true;
                                        });
                                        return next;
                                      } else {
                                        const next = { ...prev };
                                        delete next[pid];
                                        return next;
                                      }
                                    });
                                    setTimeout(() => {
                                      const el = document.getElementById(`proj-card-${pid}`);
                                      if (el) {
                                        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                        el.classList.add('ring-2', 'ring-emerald-500', 'scale-[1.005]');
                                        setTimeout(() => {
                                          el.classList.remove('ring-2', 'ring-emerald-500', 'scale-[1.005]');
                                        }, 1500);
                                      }
                                    }, 100);
                                  }
                                }}
                                className={`flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-xl border transition-all whitespace-nowrap shadow-sm shrink-0 ${
                                  isCurrent && projectDisplayMode === 'focus'
                                    ? 'bg-emerald-600 text-white border-emerald-600 ring-2 ring-emerald-300 dark:ring-emerald-800 shadow-emerald-500/20'
                                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                                }`}
                              >
                                <span className="text-sm">{isPot ? '🪴' : '📐'}</span>
                                <span className="max-w-[180px] truncate">{proj.Name || 'Unnamed'}</span>
                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                                  isCurrent && projectDisplayMode === 'focus'
                                    ? 'bg-emerald-800/80 text-white'
                                    : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                                }`}>
                                  {trialsList.length}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        {projectDisplayMode === 'focus' && (
                          <button
                            type="button"
                            disabled={currentFocusedIndex < 0 || currentFocusedIndex >= matchedProjectIds.length - 1}
                            onClick={handleNextProject}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition shrink-0"
                            title="Next Project (Shortcut: ] )"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* ── 3. MAIN WORKSPACE: SINGLE PROJECT FOCUS MODE ── */}
                {projectDisplayMode === 'focus' ? (
                  matchedProjectIds.length === 0 ? (
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center shadow-sm">
                      <div className="w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 mx-auto flex items-center justify-center mb-4">
                        <Target className="w-8 h-8" />
                      </div>
                      <h3 className="text-base font-bold text-slate-800 dark:text-white">No Trials Match Your Filters</h3>
                      <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                        No projects match the currently selected design category or search term. Switch to &ldquo;All Designs&rdquo; or reset your filters.
                      </p>
                      <button
                        onClick={() => {
                          setProjectDesignTab('all');
                          setProjectSearchQuery('');
                          setProjectDesignFilter('');
                          setProjectInvestigatorFilter('');
                        }}
                        className="mt-4 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-sm"
                      >
                        Show All Projects
                      </button>
                    </div>
                  ) : (
                    (() => {
                      const activeProjId = focusedProjectId || matchedProjectIds[0];
                      const proj = projectMap[activeProjId];
                      const trialsList = groupedRcbdTrials.groups[activeProjId] || [];
                      const viewFormat = projectPlotsViewMode[activeProjId] || 'cards';
                      const isPot = String(proj?.Design || '').toLowerCase().includes('pot') || String(proj?.Name || '').toLowerCase().includes('pot');

                      return (
                        <div className="space-y-4">
                          {/* Active Focused Project Container */}
                          <div className="bg-white dark:bg-slate-900 border-2 border-emerald-500/50 dark:border-emerald-500/30 rounded-2xl shadow-md overflow-hidden transition-all">
                            {/* Project Header Bar */}
                            <div className="p-4 sm:p-5 bg-gradient-to-r from-emerald-50/80 via-teal-50/50 to-slate-50/60 dark:from-emerald-950/20 dark:via-slate-900 dark:to-slate-900/50 border-b border-emerald-100 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                              {/* Title & Metadata */}
                              <div className="space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-lg">{isPot ? '🪴' : '📐'}</span>
                                  <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                                    {proj?.Name || 'Unnamed Project'}
                                  </h2>
                                  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                    {proj?.Design || 'RCBD'}
                                  </span>
                                  <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                                    {trialsList.length} {trialsList.length === 1 ? 'plot / pot' : 'plots / pots'}
                                  </span>
                                  <span className="text-[11px] font-semibold text-slate-400">
                                    (Trial {currentFocusedIndex + 1} of {matchedProjectIds.length})
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                                  {proj?.Investigator && (
                                    <span className="flex items-center gap-1 font-medium">
                                      <User className="w-3.5 h-3.5 text-slate-400" /> {proj.Investigator}
                                    </span>
                                  )}
                                  {proj?.Location && (
                                    <span className="flex items-center gap-1">
                                      <MapPin className="w-3.5 h-3.5 text-slate-400" /> {proj.Location}
                                    </span>
                                  )}
                                  {proj?.StartDate && (
                                    <span className="flex items-center gap-1">
                                      <Calendar className="w-3.5 h-3.5 text-slate-400" /> {proj.StartDate}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Action Toolbar */}
                              <div className="flex flex-wrap items-center gap-2">
                                {/* Visual Cards vs By Column vs Rapid Spreadsheet Table Toggle */}
                                <div className="flex items-center p-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xs">
                                  <button
                                    type="button"
                                    onClick={() => setProjectPlotsViewMode(prev => ({ ...prev, [activeProjId]: 'cards' }))}
                                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                                      viewFormat === 'cards'
                                        ? 'bg-emerald-600 text-white shadow-xs'
                                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                                    }`}
                                    title="Visual photo cards layout"
                                  >
                                    <Grid className="w-3.5 h-3.5" />
                                    <span>Cards</span>
                                  </button>
                                  {isPot && (
                                    <button
                                      type="button"
                                      onClick={() => setProjectPlotsViewMode(prev => ({ ...prev, [activeProjId]: 'columns' }))}
                                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                                        viewFormat === 'columns'
                                          ? 'bg-emerald-600 text-white shadow-xs'
                                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                                      }`}
                                      title="Greenhouse Column lanes layout for fast sequential plant entry"
                                    >
                                      <Columns3 className="w-3.5 h-3.5" />
                                      <span>By Column</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setProjectPlotsViewMode(prev => ({ ...prev, [activeProjId]: 'table' }))}
                                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                                      viewFormat === 'table'
                                        ? 'bg-emerald-600 text-white shadow-xs'
                                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                                    }`}
                                    title="Fast data recording spreadsheet matrix"
                                  >
                                    <Table className="w-3.5 h-3.5" />
                                    <span>Rapid Table</span>
                                  </button>
                                </div>

                                {/* ⚡ Batch Observation Button */}
                                <button
                                  type="button"
                                  onClick={() => setBatchObsModalProject({ project: proj, trials: trialsList })}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 rounded-xl transition shadow-xs"
                                  title="Mass record plant heights, notes and metrics across all plots/pots in this trial simultaneously"
                                >
                                  <Ruler className="w-3.5 h-3.5" />
                                  <span>Mass Obs & Height</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => setDataHealthModalData({ project: proj, trials: trialsList })}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 rounded-xl transition shadow-xs"
                                  title="Scan data quality and correct anomalies or missing observations"
                                >
                                  <Activity className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Data Doctor</span>
                                </button>

                                {/* 🌱 Batch Application Button */}
                                <button
                                  type="button"
                                  onClick={() => setBatchAppModalData({ trials: trialsList, project: proj })}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-emerald-800 bg-emerald-100/90 hover:bg-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 rounded-xl transition shadow-xs"
                                  title="Apply fertilizer, protection spray, or input across all plots in this trial"
                                >
                                  <Leaf className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Batch Input</span>
                                </button>

                                {/* Export Excel Button */}
                                <button
                                  type="button"
                                  onClick={() => triggerExportWithCustomisation(async () => {
                                    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Generating Project-wide Advanced Excel Report...', type: 'info' } }));
                                    try {
                                      const { AdvancedReportGenerator } = await import('../services/advancedReportGenerator.js');
                                      const representative = trialsList[0] || {};
                                      const trialProj = (state.projects || []).find(p => String(p.ID) === String(representative.ProjectID));
                                      const generator = new AdvancedReportGenerator(trialsList, activeCategory, trialProj);
                                      await generator.generateCompleteReport();
                                      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Project report generated successfully!', type: 'success' } }));
                                    } catch (err) {
                                      console.error(err);
                                      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Failed to generate project report: ${err.message}`, type: 'error' } }));
                                    }
                                  })}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl transition shadow-xs"
                                >
                                  <FileSpreadsheet className="w-3.5 h-3.5" />
                                  <span className="hidden sm:inline">Export Excel (11-Sheet)</span>
                                  <span className="sm:hidden">Excel</span>
                                </button>

                                {/* View Project in Workspace Button */}
                                <button
                                  type="button"
                                  onClick={() => navigate(`/projects?focus=${activeProjId}`)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-100/70 hover:bg-emerald-100 dark:text-emerald-300 dark:bg-emerald-950/40 rounded-xl transition"
                                >
                                  <span>View Project</span>
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </button>

                                {/* Select All / Deselect All for this project */}
                                {!isViewer && trialsList.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => isAllSelected(trialsList) ? deselectAllTrials(trialsList) : selectAllTrials(trialsList)}
                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border transition ${isAllSelected(trialsList) ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600 hover:border-emerald-500 hover:text-emerald-700'}`}
                                    title={isAllSelected(trialsList) ? 'Deselect all cards in this project' : 'Select all cards in this project for bulk action'}
                                  >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                    {isAllSelected(trialsList) ? `Deselect All (${trialsList.length})` : `Select All (${trialsList.length})`}
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Plots Content Area */}
                            <div className="p-4 sm:p-5">
                              {(() => {
                                const potSortOrder = projectPlotsSortMode[activeProjId] || 'column';
                                const getPotColNum = (t) => t.PotCol != null && t.PotCol !== '' ? Number(t.PotCol) : (parseInt(t.PotLabel?.match(/C(\d+)/i)?.[1], 10) || 1);
                                const getPotRowNum = (t) => t.PotRow != null && t.PotRow !== '' ? Number(t.PotRow) : (parseInt(t.PotLabel?.match(/R(\d+)/i)?.[1], 10) || parseInt(t.Replication, 10) || 1);

                                const sortedTrialsList = isPot
                                  ? [...trialsList].sort((a, b) => {
                                      const colA = getPotColNum(a);
                                      const colB = getPotColNum(b);
                                      const rowA = getPotRowNum(a);
                                      const rowB = getPotRowNum(b);
                                      if (potSortOrder === 'row') {
                                        return rowA !== rowB ? rowA - rowB : colA - colB;
                                      }
                                      return colA !== colB ? colA - colB : rowA - rowB;
                                    })
                                  : trialsList;

                                const potColumnLanes = {};
                                if (isPot) {
                                  trialsList.forEach(t => {
                                    const c = getPotColNum(t);
                                    if (!potColumnLanes[c]) potColumnLanes[c] = [];
                                    potColumnLanes[c].push(t);
                                  });
                                  Object.keys(potColumnLanes).forEach(c => {
                                    potColumnLanes[c].sort((a, b) => getPotRowNum(a) - getPotRowNum(b));
                                  });
                                }

                                if (viewFormat === 'table') {
                                  return (
                                    <ProjectRapidEntryTable
                                      trials={trialsList}
                                      project={proj}
                                      activeCategory={activeCategory}
                                      onInlineObservation={handleSaveInlineObservation}
                                      onQuickRate={handleQuickRate}
                                      onQuickPhoto={handleQuickPhoto}
                                      onViewDetails={handleViewDetails}
                                      onEditPlot={handleOpenModal}
                                      onOpenBatchModal={() => setBatchObsModalProject({ project: proj, trials: trialsList })}
                                      onOpenBatchAppModal={() => setBatchAppModalData({ trials: trialsList, project: proj })}
                                      selectedForBulk={selectedForBulk}
                                      onToggleBulk={toggleBulk}
                                    />
                                  );
                                }

                                if (viewFormat === 'columns' && isPot) {
                                  return (
                                    <div className="space-y-4">
                                      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500 font-semibold">
                                        <div className="flex items-center gap-2">
                                          <span className="text-emerald-700 dark:text-emerald-400 font-bold">🪴 Greenhouse Column Lanes</span>
                                          <span>({Object.keys(potColumnLanes).length} Columns · {trialsList.length} Total Pots)</span>
                                        </div>
                                        <span className="text-[11px] text-slate-400">Pots arranged sequentially down each physical column</span>
                                      </div>

                                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
                                        {Object.entries(potColumnLanes).sort(([a], [b]) => Number(a) - Number(b)).map(([cNum, cTrials]) => {
                                          const repTrial = cTrials[0] || {};
                                          const isCtrl = repTrial.IsControl === true || repTrial.IsControl === 'true';
                                          const trtName = repTrial.FormulationName || (isCtrl ? 'Untreated Control' : `Treatment C${cNum}`);
                                          return (
                                            <div
                                              key={cNum}
                                              className="bg-slate-50/90 dark:bg-slate-800/40 rounded-2xl p-3 border-2 border-slate-200/90 dark:border-slate-700/80 space-y-3 shadow-xs"
                                            >
                                              {/* Column Lane Header */}
                                              <div className="p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-700 shadow-xs space-y-2">
                                                <div className="flex items-center justify-between">
                                                  <div className="flex items-center gap-1.5">
                                                    <span className="w-6 h-6 rounded-lg bg-emerald-600 text-white font-black text-xs flex items-center justify-center shadow-xs">
                                                      C{cNum}
                                                    </span>
                                                    <span className="font-black text-sm text-slate-900 dark:text-white">
                                                      Column {cNum}
                                                    </span>
                                                  </div>
                                                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                                                    {cTrials.length} Pots
                                                  </span>
                                                </div>

                                                <div className="flex items-center justify-between gap-2 pt-0.5">
                                                  <span
                                                    className={`text-xs font-bold px-2.5 py-1 rounded-lg truncate max-w-[170px] ${
                                                      isCtrl
                                                        ? 'bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300'
                                                        : 'bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300'
                                                    }`}
                                                    title={trtName}
                                                  >
                                                    {trtName}
                                                  </span>
                                                  <button
                                                    type="button"
                                                    onClick={() => setBatchObsModalProject({ project: proj, trials: cTrials })}
                                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/50 dark:text-amber-300 rounded-lg transition shadow-xs shrink-0"
                                                    title={`Record observation notes/ratings for all pots in Column ${cNum}`}
                                                  >
                                                    <Zap className="w-3 h-3 fill-amber-600 text-amber-600" />
                                                    <span>Log Col</span>
                                                  </button>
                                                </div>
                                              </div>

                                              {/* Column's Pots stacked vertically */}
                                              <div className="space-y-3">
                                                {cTrials.map(t => (
                                                  <TrialCard
                                                    key={t.ID}
                                                    trial={t}
                                                    project={proj}
                                                    isSelected={selectedForBulk.has(t.ID)}
                                                    isHighlighted={state.highlightTrialId === t.ID}
                                                    isPendingSync={isTrialPendingSync(t)}
                                                    isMenuOpen={openCardMenu === t.ID}
                                                    onToggleBulk={toggleBulk}
                                                    onToggleMenu={handleToggleMenu}
                                                    onViewDetails={handleViewDetails}
                                                    onEdit={handleOpenModal}
                                                    onDuplicate={handleDuplicate}
                                                    onMoveToProject={handleMoveToProject}
                                                    onExportPdf={handleExportPdf}
                                                    onExportSciPdf={handleExportSciPdf}
                                                    onExportInstitutionalDossier={handleExportInstitutionalDossier}
                                                    onExportPpt={handleExportPpt}
                                                    onExportHtml={exportHtmlSlide}
                                                    onExportTxt={exportTxtReport}
                                                    onExportCsv={exportCsv}
                                                    onExportJson={exportJson}
                                                    onShare={shareTrial}
                                                    onAppSharing={handleOpenShareModal}
                                                    onAiGenerate={handleAiSingleGenerate}
                                                    onDelete={handleDelete}
                                                    onActivateToggle={handleActivateToggle}
                                                    onQuickRate={handleQuickRate}
                                                    onQuickPhoto={handleQuickPhoto}
                                                    onQuickGalleryUpload={handleQuickGalleryUpload}
                                                    onMarkComplete={handleMarkComplete}
                                                    onEditControlDays={handleEditControlDays}
                                                    onRecordWeather={handleRecordWeather}
                                                    onQuickPeekFormulation={handleQuickPeekFormulation}
                                                    onComparePhotos={handleOpenPhotoComparison}
                                                  />
                                                ))}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  );
                                }

                                return (
                                  <div className="space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                                      {/* Select All / Deselect All for this project's cards */}
                                      {!isViewer && sortedTrialsList.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => isAllSelected(sortedTrialsList) ? deselectAllTrials(sortedTrialsList) : selectAllTrials(sortedTrialsList)}
                                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg border transition ${isAllSelected(sortedTrialsList) ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-emerald-500 hover:text-emerald-700'}`}
                                          title={isAllSelected(sortedTrialsList) ? 'Deselect all cards in this project' : 'Select all cards in this project'}
                                        >
                                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                          {isAllSelected(sortedTrialsList) ? `Deselect All (${sortedTrialsList.length})` : `Select All (${sortedTrialsList.length})`}
                                        </button>
                                      )}
                                      {isPot && (
                                        <>
                                          <span className="text-slate-500 font-semibold">
                                            Showing {sortedTrialsList.length} pots ordered {potSortOrder === 'column' ? 'by Column (C1 → C4)' : 'by Row (R1 → R5)'}
                                          </span>
                                          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px]">
                                            <span className="px-1.5 text-slate-400 font-medium">Order:</span>
                                            <button
                                              type="button"
                                              onClick={() => setProjectPlotsSortMode(prev => ({ ...prev, [activeProjId]: 'column' }))}
                                              className={`px-2 py-0.5 rounded font-bold transition ${potSortOrder === 'column' ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
                                            >
                                              By Column
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setProjectPlotsSortMode(prev => ({ ...prev, [activeProjId]: 'row' }))}
                                              className={`px-2 py-0.5 rounded font-bold transition ${potSortOrder === 'row' ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
                                            >
                                              By Row
                                            </button>
                                          </div>
                                        </>
                                      )}
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                                      {sortedTrialsList.map(t => (
                                        <TrialCard
                                          key={t.ID}
                                          trial={t}
                                          project={proj}
                                          isSelected={selectedForBulk.has(t.ID)}
                                          isHighlighted={state.highlightTrialId === t.ID}
                                          isPendingSync={isTrialPendingSync(t)}
                                          isMenuOpen={openCardMenu === t.ID}
                                          onToggleBulk={toggleBulk}
                                          onToggleMenu={handleToggleMenu}
                                          onViewDetails={handleViewDetails}
                                          onEdit={handleOpenModal}
                                          onDuplicate={handleDuplicate}
                                          onMoveToProject={handleMoveToProject}
                                          onExportPdf={handleExportPdf}
                                          onExportSciPdf={handleExportSciPdf}
                                          onExportInstitutionalDossier={handleExportInstitutionalDossier}
                                          onExportPpt={handleExportPpt}
                                          onExportHtml={exportHtmlSlide}
                                          onExportTxt={exportTxtReport}
                                          onExportCsv={exportCsv}
                                          onExportJson={exportJson}
                                          onShare={shareTrial}
                                          onAppSharing={handleOpenShareModal}
                                          onAiGenerate={handleAiSingleGenerate}
                                          onDelete={handleDelete}
                                          onActivateToggle={handleActivateToggle}
                                          onQuickRate={handleQuickRate}
                                          onQuickPhoto={handleQuickPhoto}
                                          onQuickGalleryUpload={handleQuickGalleryUpload}
                                          onMarkComplete={handleMarkComplete}
                                          onEditControlDays={handleEditControlDays}
                                          onRecordWeather={handleRecordWeather}
                                          onQuickPeekFormulation={handleQuickPeekFormulation}
                                          onComparePhotos={handleOpenPhotoComparison}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>

                            {/* Bottom Quick Switcher Navigation Bar */}
                            <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs">
                              <button
                                type="button"
                                disabled={currentFocusedIndex <= 0}
                                onClick={handlePrevProject}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
                              >
                                <ChevronLeft className="w-4 h-4" />
                                <span className="hidden sm:inline">Previous Trial</span>
                                <span className="font-mono text-[10px] text-slate-400">([)</span>
                              </button>

                              <div className="text-slate-500 dark:text-slate-400 text-center text-[11px]">
                                Trial <span className="font-bold text-slate-700 dark:text-slate-200">{currentFocusedIndex + 1}</span> of <span className="font-bold text-slate-700 dark:text-slate-200">{matchedProjectIds.length}</span> • <span className="font-medium text-emerald-600 dark:text-emerald-400">{proj?.Name}</span>
                              </div>

                              <button
                                type="button"
                                disabled={currentFocusedIndex < 0 || currentFocusedIndex >= matchedProjectIds.length - 1}
                                onClick={handleNextProject}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
                              >
                                <span className="hidden sm:inline">Next Trial</span>
                                <span className="font-mono text-[10px] text-slate-400">(])</span>
                                <ChevronRight className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          {/* Independent / Orphaned Plots Section in Focus Mode */}
                          {groupedRcbdTrials.orphaned.length > 0 && (() => {
                            const isCollapsed = collapsedSections['orphaned-rcbd'] !== false;
                            return (
                              <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/50 rounded-xl shadow-sm overflow-hidden mt-6">
                                <div
                                  onClick={() => toggleSection('orphaned-rcbd')}
                                  className="p-3.5 bg-amber-50/70 dark:bg-amber-950/20 flex items-center justify-between cursor-pointer hover:bg-amber-100/60 dark:hover:bg-amber-900/30 transition select-none"
                                >
                                  <div className="flex items-center gap-2.5">
                                    <FolderOpen className="w-4 h-4 text-amber-600" />
                                    <div>
                                      <h4 className="text-xs font-bold text-slate-800 dark:text-white">Independent / Orphaned Plots ({groupedRcbdTrials.orphaned.length})</h4>
                                      <p className="text-[11px] text-slate-500">Plots with missing or unlinked project IDs</p>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-bold text-amber-700 dark:text-amber-400">{isCollapsed ? 'Click to show' : 'Click to hide'}</span>
                                    <button type="button" className="p-1 text-slate-500">
                                      {isCollapsed ? <Plus className="w-4 h-4" /> : <X className="w-4 h-4" />}
                                    </button>
                                  </div>
                                </div>

                                {!isCollapsed && (
                                  <div className="p-4 border-t border-amber-100 dark:border-amber-950/40">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                                      {groupedRcbdTrials.orphaned.map(t => (
                                        <TrialCard
                                          key={t.ID}
                                          trial={t}
                                          project={null}
                                          isSelected={selectedForBulk.has(t.ID)}
                                          isPendingSync={isTrialPendingSync(t)}
                                          isMenuOpen={openCardMenu === t.ID}
                                          onToggleBulk={toggleBulk}
                                          onToggleMenu={handleToggleMenu}
                                          onViewDetails={handleViewDetails}
                                          onEdit={handleOpenModal}
                                          onDuplicate={handleDuplicate}
                                          onMoveToProject={handleMoveToProject}
                                          onExportPdf={handleExportPdf}
                                          onExportSciPdf={handleExportSciPdf}
                                          onExportInstitutionalDossier={handleExportInstitutionalDossier}
                                          onExportPpt={handleExportPpt}
                                          onExportHtml={exportHtmlSlide}
                                          onExportTxt={exportTxtReport}
                                          onExportCsv={exportCsv}
                                          onExportJson={exportJson}
                                          onShare={shareTrial}
                                          onAppSharing={handleOpenShareModal}
                                          onAiGenerate={handleAiSingleGenerate}
                                          onDelete={handleDelete}
                                          onActivateToggle={handleActivateToggle}
                                          onQuickRate={handleQuickRate}
                                          onQuickPhoto={handleQuickPhoto}
                                          onQuickGalleryUpload={handleQuickGalleryUpload}
                                          onMarkComplete={handleMarkComplete}
                                          onEditControlDays={handleEditControlDays}
                                          onRecordWeather={handleRecordWeather}
                                          onQuickPeekFormulation={handleQuickPeekFormulation}
                                          onComparePhotos={handleOpenPhotoComparison}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })()
                  )
                ) : (
                  /* ── 4. STACKED ACCORDION VIEW WITH SOLO EXPAND ── */
                  <div className="space-y-4">
                    {/* Stacked Controls Header */}
                    <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 p-3 rounded-xl shadow-xs">
                      {/* Solo Expand Toggle Checkbox */}
                      <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-300 select-none">
                        <input
                          type="checkbox"
                          checked={accordionSoloMode}
                          onChange={e => setAccordionSoloMode(e.target.checked)}
                          className="w-4 h-4 text-emerald-600 rounded focus:ring-emerald-500 cursor-pointer"
                        />
                        <span>Solo Expand (Auto-collapses other projects when opening one)</span>
                      </label>

                      {/* Expand All / Collapse All + Select All controls */}
                      <div className="flex flex-wrap items-center gap-2">
                        {!isViewer && (() => {
                          const allVisible = Object.values(groupedRcbdTrials.groups).flat().concat(groupedRcbdTrials.orphaned);
                          const allSel = isAllSelected(allVisible);
                          return allVisible.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => allSel ? deselectAllTrials(allVisible) : selectAllTrials(allVisible)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition ${allSel ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700' : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600 hover:border-emerald-500 hover:text-emerald-700'}`}
                              title={allSel ? 'Deselect all visible trials' : 'Select all visible trials across all projects'}
                            >
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                              {allSel ? `Deselect All (${allVisible.length})` : `Select All (${allVisible.length})`}
                            </button>
                          ) : null;
                        })()}
                        <button
                          type="button"
                          onClick={() => setCollapsedSections({})}
                          className="text-xs text-emerald-600 hover:text-emerald-700 font-semibold px-2.5 py-1 rounded-lg hover:bg-emerald-50 transition-colors"
                        >
                          Expand All
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const allIds = {};
                            Object.keys(groupedRcbdTrials.groups).forEach(id => { allIds[id] = true; });
                            if (groupedRcbdTrials.orphaned.length > 0) allIds['orphaned-rcbd'] = true;
                            setCollapsedSections(allIds);
                          }}
                          className="text-xs text-slate-600 hover:text-slate-700 font-semibold px-2.5 py-1 rounded-lg hover:bg-slate-100 transition-colors"
                        >
                          Collapse All
                        </button>
                      </div>
                    </div>

                    {/* Grouped Projects Accordions */}
                    {Object.entries(groupedRcbdTrials.groups).map(([pid, trialsList]) => {
                      const proj = projectMap[pid];
                      const isCollapsed = !!collapsedSections[pid];
                      const viewFormat = projectPlotsViewMode[pid] || 'cards';
                      const isPot = String(proj?.Design || '').toLowerCase().includes('pot') || String(proj?.Name || '').toLowerCase().includes('pot');

                      return (
                        <div key={pid} id={`proj-card-${pid}`} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden transition-all duration-300">
                          <div
                            onClick={() => toggleSection(pid)}
                            className="p-4 bg-slate-50 dark:bg-slate-800/50 flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                          >
                            <div className="flex items-center gap-3">
                              <div className={`p-2 rounded-lg ${isCollapsed ? 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'}`}>
                                <FolderOpen className="w-5 h-5" />
                              </div>
                              <div>
                                <h3 className="font-bold text-slate-800 dark:text-white flex items-center gap-2">
                                  <span>{isPot ? '🪴' : '📐'}</span>
                                  <span>{proj?.Name || 'Unknown Project'}</span>
                                  <span className="text-xs font-normal text-slate-400">({proj?.Design || 'RCBD'})</span>
                                </h3>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5 text-xs text-slate-500">
                                  {proj?.Investigator && (
                                    <span className="flex items-center gap-1">
                                      <User className="w-3.5 h-3.5" /> {proj.Investigator}
                                    </span>
                                  )}
                                  {proj?.Location && (
                                    <span className="flex items-center gap-1">
                                      <MapPin className="w-3.5 h-3.5" /> {proj.Location}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                            
                            <div className="flex flex-wrap items-center gap-2" onClick={e => e.stopPropagation()}>
                              {/* Focus This Project Button */}
                              <button
                                type="button"
                                onClick={() => {
                                  setFocusedProjectId(pid);
                                  setProjectDisplayMode('focus');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-emerald-700 bg-emerald-100/70 hover:bg-emerald-100 dark:text-emerald-300 dark:bg-emerald-950/40 rounded-lg transition"
                                title="Isolate this trial in single-project focus mode"
                              >
                                <Target className="w-3 h-3" />
                                <span>Focus</span>
                              </button>

                              {/* Layout Toggle */}
                              {!isCollapsed && (
                                <div className="flex items-center p-0.5 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-lg shadow-xs">
                                  <button
                                    type="button"
                                    onClick={() => setProjectPlotsViewMode(prev => ({ ...prev, [pid]: 'cards' }))}
                                    className={`p-1 rounded text-xs ${viewFormat === 'cards' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
                                    title="Cards"
                                  >
                                    <Grid className="w-3.5 h-3.5" />
                                  </button>
                                  {isPot && (
                                    <button
                                      type="button"
                                      onClick={() => setProjectPlotsViewMode(prev => ({ ...prev, [pid]: 'columns' }))}
                                      className={`p-1 rounded text-xs ${viewFormat === 'columns' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
                                      title="By Column"
                                    >
                                      <Columns3 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setProjectPlotsViewMode(prev => ({ ...prev, [pid]: 'table' }))}
                                    className={`p-1 rounded text-xs ${viewFormat === 'table' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
                                    title="Rapid Table"
                                  >
                                    <Table className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}

                              {/* Batch Observation Button */}
                              <button
                                type="button"
                                onClick={() => setBatchObsModalProject({ project: proj, trials: trialsList })}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 rounded-lg transition shadow-xs"
                                title="Mass record plant heights, notes and metrics across all plots/pots simultaneously"
                              >
                                <Ruler className="w-3 h-3" />
                                <span className="hidden sm:inline">Mass Obs & Height</span>
                                <span className="sm:hidden">Height</span>
                              </button>

                                <button
                                  type="button"
                                  onClick={() => setDataHealthModalData({ project: proj, trials: trialsList })}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 rounded-xl transition shadow-xs"
                                  title="Scan data quality and correct anomalies or missing observations"
                                >
                                  <Activity className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Data Doctor</span>
                                </button>

                              {/* Batch Input Button */}
                              <button
                                type="button"
                                onClick={() => setBatchAppModalData({ trials: trialsList, project: proj })}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-emerald-800 bg-emerald-100/90 hover:bg-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 rounded-lg transition shadow-xs"
                                title="Apply fertilizer or spray across all plots in this trial"
                              >
                                <Leaf className="w-3 h-3 text-emerald-600" />
                                <span className="hidden sm:inline">Batch Input</span>
                              </button>

                              {/* Export Excel Button */}
                              <button
                                type="button"
                                onClick={() => triggerExportWithCustomisation(async () => {
                                  window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Generating Project-wide Advanced Excel Report...', type: 'info' } }));
                                  try {
                                    const { AdvancedReportGenerator } = await import('../services/advancedReportGenerator.js');
                                    const representative = trialsList[0] || {};
                                    const trialProj = (state.projects || []).find(p => String(p.ID) === String(representative.ProjectID));
                                    const generator = new AdvancedReportGenerator(trialsList, activeCategory, trialProj);
                                    await generator.generateCompleteReport();
                                    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Project report generated successfully!', type: 'success' } }));
                                  } catch (err) {
                                    console.error(err);
                                    window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `Failed to generate project report: ${err.message}`, type: 'error' } }));
                                  }
                                })}
                                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition shadow-xs"
                              >
                                <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                              </button>

                              {/* View Project */}
                              <button
                                type="button"
                                onClick={() => navigate(`/projects?focus=${pid}`)}
                                className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:text-emerald-400 dark:bg-emerald-950/20 rounded-lg transition"
                              >
                                View <ChevronRight className="w-3 h-3" />
                              </button>

                              <span className="bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 text-xs font-bold px-2 py-0.5 rounded-full">
                                {trialsList.length}
                              </span>

                              {/* Select All / Deselect All for this accordion project */}
                              {!isViewer && !isCollapsed && trialsList.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => isAllSelected(trialsList) ? deselectAllTrials(trialsList) : selectAllTrials(trialsList)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-lg border transition ${isAllSelected(trialsList) ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-emerald-500 hover:text-emerald-700'}`}
                                  title={isAllSelected(trialsList) ? 'Deselect all in this project' : 'Select all in this project'}
                                >
                                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                  {isAllSelected(trialsList) ? 'Deselect All' : 'Select All'}
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => toggleSection(pid)}
                                className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition"
                              >
                                {isCollapsed ? (
                                  <Plus className="w-4 h-4 text-slate-500" />
                                ) : (
                                  <X className="w-4 h-4 text-slate-500" />
                                )}
                              </button>
                            </div>
                          </div>

                           {!isCollapsed && (
                            <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/20 dark:bg-slate-900/20">
                              {(() => {
                                const potSortOrder = projectPlotsSortMode[pid] || 'column';
                                const getPotColNum = (t) => t.PotCol != null && t.PotCol !== '' ? Number(t.PotCol) : (parseInt(t.PotLabel?.match(/C(\d+)/i)?.[1], 10) || 1);
                                const getPotRowNum = (t) => t.PotRow != null && t.PotRow !== '' ? Number(t.PotRow) : (parseInt(t.PotLabel?.match(/R(\d+)/i)?.[1], 10) || parseInt(t.Replication, 10) || 1);

                                const sortedTrialsList = isPot
                                  ? [...trialsList].sort((a, b) => {
                                      const colA = getPotColNum(a);
                                      const colB = getPotColNum(b);
                                      const rowA = getPotRowNum(a);
                                      const rowB = getPotRowNum(b);
                                      if (potSortOrder === 'row') {
                                        return rowA !== rowB ? rowA - rowB : colA - colB;
                                      }
                                      return colA !== colB ? colA - colB : rowA - rowB;
                                    })
                                  : trialsList;

                                const potColumnLanes = {};
                                if (isPot) {
                                  trialsList.forEach(t => {
                                    const c = getPotColNum(t);
                                    if (!potColumnLanes[c]) potColumnLanes[c] = [];
                                    potColumnLanes[c].push(t);
                                  });
                                  Object.keys(potColumnLanes).forEach(c => {
                                    potColumnLanes[c].sort((a, b) => getPotRowNum(a) - getPotRowNum(b));
                                  });
                                }

                                if (viewFormat === 'table') {
                                  return (
                                    <ProjectRapidEntryTable
                                      trials={trialsList}
                                      project={proj}
                                      activeCategory={activeCategory}
                                      onInlineObservation={handleSaveInlineObservation}
                                      onQuickRate={handleQuickRate}
                                      onQuickPhoto={handleQuickPhoto}
                                      onViewDetails={handleViewDetails}
                                      onEditPlot={handleOpenModal}
                                      onOpenBatchModal={() => setBatchObsModalProject({ project: proj, trials: trialsList })}
                                      onOpenBatchAppModal={() => setBatchAppModalData({ trials: trialsList, project: proj })}
                                      selectedForBulk={selectedForBulk}
                                      onToggleBulk={toggleBulk}
                                    />
                                  );
                                }

                                if (viewFormat === 'columns' && isPot) {
                                  return (
                                    <div className="space-y-4">
                                      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500 font-semibold">
                                        <div className="flex items-center gap-2">
                                          <span className="text-emerald-700 dark:text-emerald-400 font-bold">🪴 Greenhouse Column Lanes</span>
                                          <span>({Object.keys(potColumnLanes).length} Columns · {trialsList.length} Total Pots)</span>
                                        </div>
                                        <span className="text-[11px] text-slate-400">Pots arranged sequentially down each physical column</span>
                                      </div>

                                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
                                        {Object.entries(potColumnLanes).sort(([a], [b]) => Number(a) - Number(b)).map(([cNum, cTrials]) => {
                                          const repTrial = cTrials[0] || {};
                                          const isCtrl = repTrial.IsControl === true || repTrial.IsControl === 'true';
                                          const trtName = repTrial.FormulationName || (isCtrl ? 'Untreated Control' : `Treatment C${cNum}`);
                                          return (
                                            <div
                                              key={cNum}
                                              className="bg-slate-50/90 dark:bg-slate-800/40 rounded-2xl p-3 border-2 border-slate-200/90 dark:border-slate-700/80 space-y-3 shadow-xs"
                                            >
                                              {/* Column Lane Header */}
                                              <div className="p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-700 shadow-xs space-y-2">
                                                <div className="flex items-center justify-between">
                                                  <div className="flex items-center gap-1.5">
                                                    <span className="w-6 h-6 rounded-lg bg-emerald-600 text-white font-black text-xs flex items-center justify-center shadow-xs">
                                                      C{cNum}
                                                    </span>
                                                    <span className="font-black text-sm text-slate-900 dark:text-white">
                                                      Column {cNum}
                                                    </span>
                                                  </div>
                                                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                                                    {cTrials.length} Pots
                                                  </span>
                                                </div>

                                                <div className="flex items-center justify-between gap-2 pt-0.5">
                                                  <span
                                                    className={`text-xs font-bold px-2.5 py-1 rounded-lg truncate max-w-[170px] ${
                                                      isCtrl
                                                        ? 'bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300'
                                                        : 'bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300'
                                                    }`}
                                                    title={trtName}
                                                  >
                                                    {trtName}
                                                  </span>
                                                  <button
                                                    type="button"
                                                    onClick={() => setBatchObsModalProject({ project: proj, trials: cTrials })}
                                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/50 dark:text-amber-300 rounded-lg transition shadow-xs shrink-0"
                                                    title={`Record observation notes/ratings for all pots in Column ${cNum}`}
                                                  >
                                                    <Zap className="w-3 h-3 fill-amber-600 text-amber-600" />
                                                    <span>Log Col</span>
                                                  </button>
                                                </div>
                                              </div>

                                              {/* Column's Pots stacked vertically */}
                                              <div className="space-y-3">
                                                {cTrials.map(t => (
                                                  <TrialCard
                                                    key={t.ID}
                                                    trial={t}
                                                    project={proj}
                                                    isSelected={selectedForBulk.has(t.ID)}
                                                    isHighlighted={state.highlightTrialId === t.ID}
                                                    isPendingSync={isTrialPendingSync(t)}
                                                    isMenuOpen={openCardMenu === t.ID}
                                                    onToggleBulk={toggleBulk}
                                                    onToggleMenu={handleToggleMenu}
                                                    onViewDetails={handleViewDetails}
                                                    onEdit={handleOpenModal}
                                                    onDuplicate={handleDuplicate}
                                                    onMoveToProject={handleMoveToProject}
                                                    onExportPdf={handleExportPdf}
                                                    onExportSciPdf={handleExportSciPdf}
                                                    onExportInstitutionalDossier={handleExportInstitutionalDossier}
                                                    onExportPpt={handleExportPpt}
                                                    onExportHtml={exportHtmlSlide}
                                                    onExportTxt={exportTxtReport}
                                                    onExportCsv={exportCsv}
                                                    onExportJson={exportJson}
                                                    onShare={shareTrial}
                                                    onAppSharing={handleOpenShareModal}
                                                    onAiGenerate={handleAiSingleGenerate}
                                                    onDelete={handleDelete}
                                                    onActivateToggle={handleActivateToggle}
                                                    onQuickRate={handleQuickRate}
                                                    onQuickPhoto={handleQuickPhoto}
                                                    onQuickGalleryUpload={handleQuickGalleryUpload}
                                                    onMarkComplete={handleMarkComplete}
                                                    onEditControlDays={handleEditControlDays}
                                                    onRecordWeather={handleRecordWeather}
                                                    onQuickPeekFormulation={handleQuickPeekFormulation}
                                                    onComparePhotos={handleOpenPhotoComparison}
                                                  />
                                                ))}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  );
                                }

                                return (
                                  <div className="space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                                      {!isViewer && sortedTrialsList.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => isAllSelected(sortedTrialsList) ? deselectAllTrials(sortedTrialsList) : selectAllTrials(sortedTrialsList)}
                                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-lg border transition ${isAllSelected(sortedTrialsList) ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-emerald-500 hover:text-emerald-700'}`}
                                          title={isAllSelected(sortedTrialsList) ? 'Deselect all' : 'Select all in this project'}
                                        >
                                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                          {isAllSelected(sortedTrialsList) ? `Deselect All (${sortedTrialsList.length})` : `Select All (${sortedTrialsList.length})`}
                                        </button>
                                      )}
                                      {isPot && (
                                        <>
                                          <span className="text-slate-500 font-semibold">
                                            Showing {sortedTrialsList.length} pots ordered {potSortOrder === 'column' ? 'by Column (C1 → C4)' : 'by Row (R1 → R5)'}
                                          </span>
                                          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px]">
                                            <span className="px-1.5 text-slate-400 font-medium">Order:</span>
                                            <button
                                              type="button"
                                              onClick={() => setProjectPlotsSortMode(prev => ({ ...prev, [pid]: 'column' }))}
                                              className={`px-2 py-0.5 rounded font-bold transition ${potSortOrder === 'column' ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
                                            >
                                              By Column
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setProjectPlotsSortMode(prev => ({ ...prev, [pid]: 'row' }))}
                                              className={`px-2 py-0.5 rounded font-bold transition ${potSortOrder === 'row' ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
                                            >
                                              By Row
                                            </button>
                                          </div>
                                        </>
                                      )}
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                                      {sortedTrialsList.map(t => (
                                        <TrialCard
                                          key={t.ID}
                                          trial={t}
                                          project={proj}
                                          isSelected={selectedForBulk.has(t.ID)}
                                          isHighlighted={state.highlightTrialId === t.ID}
                                          isPendingSync={isTrialPendingSync(t)}
                                          isMenuOpen={openCardMenu === t.ID}
                                          onToggleBulk={toggleBulk}
                                          onToggleMenu={handleToggleMenu}
                                          onViewDetails={handleViewDetails}
                                          onEdit={handleOpenModal}
                                          onDuplicate={handleDuplicate}
                                          onMoveToProject={handleMoveToProject}
                                          onExportPdf={handleExportPdf}
                                          onExportSciPdf={handleExportSciPdf}
                                          onExportInstitutionalDossier={handleExportInstitutionalDossier}
                                          onExportPpt={handleExportPpt}
                                          onExportHtml={exportHtmlSlide}
                                          onExportTxt={exportTxtReport}
                                          onExportCsv={exportCsv}
                                          onExportJson={exportJson}
                                          onShare={shareTrial}
                                          onAppSharing={handleOpenShareModal}
                                          onAiGenerate={handleAiSingleGenerate}
                                          onDelete={handleDelete}
                                          onActivateToggle={handleActivateToggle}
                                          onQuickRate={handleQuickRate}
                                          onQuickPhoto={handleQuickPhoto}
                                          onQuickGalleryUpload={handleQuickGalleryUpload}
                                          onMarkComplete={handleMarkComplete}
                                          onEditControlDays={handleEditControlDays}
                                          onRecordWeather={handleRecordWeather}
                                          onQuickPeekFormulation={handleQuickPeekFormulation}
                                          onComparePhotos={handleOpenPhotoComparison}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Orphaned RCBD Trials in Stacked Mode */}
                    {groupedRcbdTrials.orphaned.length > 0 && (() => {
                      const isCollapsed = !!collapsedSections['orphaned-rcbd'];
                      return (
                        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden transition-all duration-200">
                          <div
                            onClick={() => toggleSection('orphaned-rcbd')}
                            className="p-4 bg-slate-50 dark:bg-slate-800/50 flex items-center justify-between cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                          >
                            <div className="flex items-center gap-3">
                              <div className={`p-2 rounded-lg ${isCollapsed ? 'bg-slate-200 text-slate-600' : 'bg-amber-100 text-amber-700'}`}>
                                <FolderOpen className="w-5 h-5" />
                              </div>
                              <div>
                                <h3 className="font-bold text-slate-800 dark:text-white">Independent / Orphaned Plots</h3>
                                <p className="text-xs text-slate-500">Plots with invalid or missing project IDs</p>
                              </div>
                            </div>
                            <div className="flex items-center gap-3" onClick={e => e.stopPropagation()}>
                              <span className="bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400 text-xs font-bold px-2.5 py-1 rounded-full">
                                {groupedRcbdTrials.orphaned.length} {groupedRcbdTrials.orphaned.length === 1 ? 'plot' : 'plots'}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleSection('orphaned-rcbd')}
                                className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
                              >
                                {isCollapsed ? <Plus className="w-4 h-4 text-slate-500" /> : <X className="w-4 h-4 text-slate-500" />}
                              </button>
                            </div>
                          </div>
                          {!isCollapsed && (
                            <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/20 dark:bg-slate-900/20">
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                                {groupedRcbdTrials.orphaned.map(t => (
                                  <TrialCard
                                    key={t.ID}
                                    trial={t}
                                    project={null}
                                    isSelected={selectedForBulk.has(t.ID)}
                                    isPendingSync={isTrialPendingSync(t)}
                                    isMenuOpen={openCardMenu === t.ID}
                                    onToggleBulk={toggleBulk}
                                    onToggleMenu={handleToggleMenu}
                                    onViewDetails={handleViewDetails}
                                    onEdit={handleOpenModal}
                                    onDuplicate={handleDuplicate}
                                    onMoveToProject={handleMoveToProject}
                                    onExportPdf={handleExportPdf}
                                    onExportSciPdf={handleExportSciPdf}
                                    onExportInstitutionalDossier={handleExportInstitutionalDossier}
                                    onExportPpt={handleExportPpt}
                                    onExportHtml={exportHtmlSlide}
                                    onExportTxt={exportTxtReport}
                                    onExportCsv={exportCsv}
                                    onExportJson={exportJson}
                                    onShare={shareTrial}
                                    onAppSharing={handleOpenShareModal}
                                    onAiGenerate={handleAiSingleGenerate}
                                    onDelete={handleDelete}
                                    onActivateToggle={handleActivateToggle}
                                    onQuickRate={handleQuickRate}
                                    onQuickPhoto={handleQuickPhoto}
                                    onQuickGalleryUpload={handleQuickGalleryUpload}
                                    onMarkComplete={handleMarkComplete}
                                    onEditControlDays={handleEditControlDays}
                                    onRecordWeather={handleRecordWeather}
                                    onQuickPeekFormulation={handleQuickPeekFormulation}
                                    onComparePhotos={handleOpenPhotoComparison}
                                  />
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            ) : viewMode === 'kanban' ? (
              <TrialKanbanBoard
                trials={filteredTrials}
                projectMap={projectMap}
                onViewDetails={handleViewDetails}
                onEdit={handleOpenModal}
                onQuickPhoto={handleQuickPhoto}
                onQuickRate={handleQuickRate}
                onStageChange={handleKanbanStageChange}
              />
            ) : (viewMode === 'timeline' || (viewMode !== 'grid' && isTimelineView)) ? (
              <TrialTimelineView
                groupedTimelineTrials={groupedTimelineTrials}
                collapsedSections={collapsedSections}
                toggleSection={toggleSection}
                projectMap={projectMap}
                selectedForBulk={selectedForBulk}
                isTrialPendingSync={isTrialPendingSync}
                openCardMenu={openCardMenu}
                onToggleBulk={toggleBulk}
                onToggleMenu={handleToggleMenu}
                onViewDetails={handleViewDetails}
                onEdit={handleOpenModal}
                onDuplicate={handleDuplicate}
                onMoveToProject={handleMoveToProject}
                onExportPdf={handleExportPdf}
                onExportSciPdf={handleExportSciPdf}
                onExportInstitutionalDossier={handleExportInstitutionalDossier}
                onExportPpt={handleExportPpt}
                onExportHtml={exportHtmlSlide}
                onExportTxt={exportTxtReport}
                onExportCsv={exportCsv}
                onExportJson={exportJson}
                onShare={shareTrial}
                onAppSharing={handleOpenShareModal}
                onAiGenerate={handleAiSingleGenerate}
                onDelete={handleDelete}
                onActivateToggle={handleActivateToggle}
                onQuickRate={handleQuickRate}
                onQuickPhoto={handleQuickPhoto}
                onQuickGalleryUpload={handleQuickGalleryUpload}
                onMarkComplete={handleMarkComplete}
                onEditControlDays={handleEditControlDays}
                onRecordWeather={handleRecordWeather}
                onQuickPeekFormulation={handleQuickPeekFormulation}
                onComparePhotos={handleOpenPhotoComparison}
              />
            ) : (
              <div className="space-y-6">
                {/* Select All / Deselect All bar for flat grid */}
                {!isViewer && visibleGridTrials.length > 0 && (
                  <div className="flex items-center gap-3 px-1">
                    <button
                      type="button"
                      onClick={() => isAllSelected(visibleGridTrials) ? deselectAllTrials(visibleGridTrials) : selectAllTrials(visibleGridTrials)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition ${isAllSelected(visibleGridTrials) ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600 hover:border-emerald-500 hover:text-emerald-700'}`}
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      {isAllSelected(visibleGridTrials) ? `Deselect All (${visibleGridTrials.length})` : `Select All (${visibleGridTrials.length})`}
                    </button>
                    {selectedForBulk.size > 0 && (
                      <button
                        type="button"
                        onClick={clearBulk}
                        className="text-xs text-slate-500 hover:text-red-600 font-semibold px-2 py-1 rounded hover:bg-red-50 transition"
                      >
                        Clear Selection
                      </button>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {visibleGridTrials.map(t => (
                    <TrialCard
                      key={t.ID}
                      trial={t}
                      project={projectMap[t.ProjectID]}
                      isSelected={selectedForBulk.has(t.ID)}
                      isPendingSync={isTrialPendingSync(t)}
                      isMenuOpen={openCardMenu === t.ID}
                      onToggleBulk={toggleBulk}
                      onToggleMenu={handleToggleMenu}
                      onViewDetails={handleViewDetails}
                      onEdit={handleOpenModal}
                      onDuplicate={handleDuplicate}
                      onMoveToProject={handleMoveToProject}
                      onExportPdf={handleExportPdf}
                      onExportSciPdf={handleExportSciPdf}
                      onExportInstitutionalDossier={handleExportInstitutionalDossier}
                      onExportPpt={handleExportPpt}
                      onExportHtml={exportHtmlSlide}
                      onExportTxt={exportTxtReport}
                      onExportCsv={exportCsv}
                      onExportJson={exportJson}
                      onShare={shareTrial}
                      onAppSharing={handleOpenShareModal}
                      onAiGenerate={handleAiSingleGenerate}
                      onDelete={handleDelete}
                      onActivateToggle={handleActivateToggle}
                      onQuickRate={handleQuickRate}
                      onQuickPhoto={handleQuickPhoto}
                      onQuickGalleryUpload={handleQuickGalleryUpload}
                      onMarkComplete={handleMarkComplete}
                      onEditControlDays={handleEditControlDays}
                      onRecordWeather={handleRecordWeather}
                      onQuickPeekFormulation={handleQuickPeekFormulation}
                      onComparePhotos={handleOpenPhotoComparison}
                    />
                  ))}
                </div>
                {filteredTrials.length > displayLimit && (
                  <div
                    ref={gridSentinelRef}
                    className="py-4 flex justify-center"
                  >
                    <button
                      onClick={() => setDisplayLimit(prev => prev + 36)}
                      className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-sm rounded-xl shadow-md transition-all flex items-center gap-2"
                    >
                      <span>Show More Trials</span>
                      <span className="bg-emerald-800 text-emerald-100 text-xs px-2 py-0.5 rounded-full font-extrabold">
                        {filteredTrials.length - displayLimit} remaining
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="flex flex-col items-center justify-center py-20 text-slate-400">
              <Activity className="w-12 h-12 mb-4 opacity-30" />
              <p className="font-semibold">No trials found</p>
              <p className="text-sm mt-1">{search || filterFormulation || filterResult ? 'Try adjusting your filters' : 'Create your first trial to get started'}</p>
            </div>
          )}
        </div>
      </div>

      {/* ── BULK SELECTION DOCK (Elevated above mobile BottomNav) ── */}
      {selectedForBulk.size > 0 && (
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,8px))] md:bottom-6 left-1/2 -translate-x-1/2 w-max max-w-[calc(100vw-16px)] md:max-w-6xl bg-slate-900/95 backdrop-blur-md text-white px-3 sm:px-4 py-2 sm:py-2.5 rounded-2xl shadow-2xl border border-slate-700/90 z-[55] animate-slide-up select-none">
          {/* Single scrollable row: count badge + all action buttons */}
          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar scroll-smooth touch-pan-x overscroll-x-contain py-0.5 px-0.5">
            {(() => {
              const crossCategoryCount = Array.from(selectedForBulk).filter(id => {
                const trial = trials.find(t => t.ID === id);
                return trial && (trial.Category || 'herbicide') !== activeCategory;
              }).length;
              return (
                <span className="font-bold text-xs flex items-center shrink-0 gap-1.5 whitespace-nowrap">
                  <span className="bg-emerald-700 border border-emerald-500/50 text-white px-2 py-0.5 rounded-full text-xs font-extrabold shrink-0">
                    {selectedForBulk.size}
                  </span>
                  <span className="shrink-0">Selected</span>
                  {crossCategoryCount > 0 && (
                    <span className="bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1.5 py-0.5 rounded-full text-[10px] shrink-0">
                      {crossCategoryCount} diff cat
                    </span>
                  )}
                </span>
              );
            })()}

            <div className="w-px h-5 bg-slate-700 shrink-0 mx-0.5" />

            {(() => {
              const crossCategoryCount = Array.from(selectedForBulk).filter(id => {
                const trial = trials.find(t => t.ID === id);
                return trial && (trial.Category || 'herbicide') !== activeCategory;
              }).length;
              const validCount = selectedForBulk.size - crossCategoryCount;

              return (
                <button 
                  type="button"
                  onClick={navigateToCompare} 
                  disabled={validCount < 2}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-xl font-bold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation ${
                    validCount < 2 
                      ? 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed' 
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs'
                  }`}
                  title={validCount < 2 ? `Need at least 2 ${activeCategory} trials to compare` : ''}
                >
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                  <span>Compare {validCount > 0 ? `(${validCount})` : ''}</span>
                </button>
              );
            })()}

            {!isViewer && (
              <button 
                type="button"
                onClick={() => {
                  const selectedTrialsList = trials.filter(t => selectedForBulk.has(t.ID));
                  setBatchAppModalData({ trials: selectedTrialsList, project: null });
                }} 
                className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 shadow-xs"
                title="Apply the same fertilizer, spray, or agronomic input to all selected plots/plants"
              >
                <Leaf className="w-3.5 h-3.5 text-emerald-200 shrink-0" />
                <span>Batch Input ({selectedForBulk.size})</span>
              </button>
            )}

            {!isViewer && (
              <button 
                type="button"
                onClick={() => setIsBulkEditOpen(true)} 
                className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation"
              >
                <Edit className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>Bulk Edit</span>
              </button>
            )}

            {!isViewer && (
              <button 
                type="button"
                onClick={handleBulkFinalize} 
                className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation"
              >
                <CheckCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Finalize</span>
              </button>
            )}

            {!isViewer && (
              <button 
                type="button"
                onClick={() => setIsBulkQrModalOpen(true)} 
                className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation"
              >
                <Printer className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <span>Print Cards</span>
              </button>
            )}

            {canDownload && (
              <button 
                type="button"
                onClick={() => { const sel = trials.filter(t => selectedForBulk.has(t.ID)); exportMultipleTrialsToCSV(sel, activeCategory); }} 
                className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span>Export CSV</span>
              </button>
            )}

            {!isViewer && (
              <button 
                type="button"
                onClick={handleBulkDelete} 
                className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-800/80 font-semibold text-[11px] sm:text-xs flex items-center gap-1.5 transition shrink-0 whitespace-nowrap active:scale-95 touch-manipulation"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span>Delete</span>
              </button>
            )}

            <button 
              type="button"
              onClick={clearBulk} 
              className="flex text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition shrink-0 ml-1 active:scale-95"
              title="Clear selection"
            >
              <X className="w-4 h-4 shrink-0" />
            </button>
          </div>
        </div>
      )}

      {/* ── BULK EDIT MODAL ── */}
      {isBulkEditOpen && (typeof document !== 'undefined' ? createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3 sm:p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg text-slate-800 flex items-center gap-2"><Edit className="w-5 h-5 text-amber-500" />Bulk Edit <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full text-sm">{selectedForBulk.size} trials</span></h3>
              <button onClick={() => setIsBulkEditOpen(false)} className="p-1.5 hover:bg-slate-100 rounded-lg"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500 bg-slate-50 rounded-lg p-2 border">Leave any field blank to keep existing values unchanged.</p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Investigator Name</label>
                <input type="text" value={bulkEditForm.InvestigatorName} onChange={e => setBulkEditForm(p => ({...p, InvestigatorName: e.target.value}))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" placeholder="Leave blank to keep existing" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Location</label>
                <input type="text" value={bulkEditForm.Location} onChange={e => setBulkEditForm(p => ({...p, Location: e.target.value}))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" placeholder="Leave blank to keep existing" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Date</label>
                <input type="datetime-local" value={toDatetimeLocal(bulkEditForm.Date)} onChange={e => setBulkEditForm(p => ({...p, Date: e.target.value}))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Dosage</label>
                <input type="text" value={bulkEditForm.Dosage} onChange={e => setBulkEditForm(p => ({...p, Dosage: e.target.value}))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" placeholder="Leave blank to keep existing" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Result</label>
                <select value={bulkEditForm.Result} onChange={e => setBulkEditForm(p => ({...p, Result: e.target.value}))}
                  className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-amber-400">
                  <option value="">-- No Change --</option>
                  {['Excellent','Good','Fair','Poor','Control'].map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Replication / Block</label>
                <input type="text" value={bulkEditForm.Replication} onChange={e => setBulkEditForm(p => ({...p, Replication: e.target.value}))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" placeholder="Leave blank to keep existing" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Trial Design</label>
                <select value={bulkEditForm.TrialDesign} onChange={e => setBulkEditForm(p => ({...p, TrialDesign: e.target.value}))}
                  className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-amber-400">
                  <option value="">-- No Change --</option>
                  {['RCBD', 'Split-Plot', 'Factorial', 'Lattice', 'PotTrial', 'Strip-Plot'].map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Main Factor / Factor A</label>
                <input type="text" value={bulkEditForm.MainFactor} onChange={e => setBulkEditForm(p => ({...p, MainFactor: e.target.value}))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" placeholder="Leave blank to keep existing" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Sub Factor / Factor B</label>
                <input type="text" value={bulkEditForm.SubFactor} onChange={e => setBulkEditForm(p => ({...p, SubFactor: e.target.value}))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" placeholder="Leave blank to keep existing" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Append to Notes</label>
                <textarea rows={2} value={bulkEditForm.Notes} onChange={e => setBulkEditForm(p => ({...p, Notes: e.target.value}))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" placeholder="Text will be appended to existing notes" />
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2 border-t">
              <button onClick={() => setIsBulkEditOpen(false)} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">Cancel</button>
              <button onClick={async () => {
                if (isViewer) {
                  window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Viewer role cannot modify or bulk edit trials.', type: 'error' } }));
                  return;
                }
                const updates = {};
                if (bulkEditForm.InvestigatorName.trim()) updates.InvestigatorName = bulkEditForm.InvestigatorName.trim();
                if (bulkEditForm.Location.trim()) updates.Location = bulkEditForm.Location.trim();
                if (bulkEditForm.Result) updates.Result = bulkEditForm.Result;
                if (bulkEditForm.Date) updates.Date = bulkEditForm.Date;
                if (bulkEditForm.Dosage.trim()) updates.Dosage = bulkEditForm.Dosage.trim();
                if (bulkEditForm.Replication.trim()) updates.Replication = bulkEditForm.Replication.trim();
                if (bulkEditForm.TrialDesign) updates.TrialDesign = bulkEditForm.TrialDesign;
                if (bulkEditForm.MainFactor.trim()) updates.MainFactor = bulkEditForm.MainFactor.trim();
                if (bulkEditForm.SubFactor.trim()) updates.SubFactor = bulkEditForm.SubFactor.trim();
                const ids = Array.from(selectedForBulk);
                const updated = (getAppState().trials || state.trials || []).map(t => {
                  if (!ids.includes(t.ID)) return t;
                  const n = { ...t, ...updates };
                  if (bulkEditForm.Notes.trim()) n.Notes = n.Notes ? `${n.Notes}\n${bulkEditForm.Notes.trim()}` : bulkEditForm.Notes.trim();
                  return n;
                });
                updateState({ trials: updated });
                for (const t of updated.filter(t => ids.includes(t.ID))) {
                  try { await updateTrial(t, getAppState); } catch(e) {}
                }
                setBulkEditForm({ InvestigatorName: '', Location: '', Result: '', Notes: '', Date: '', Dosage: '', Replication: '', TrialDesign: '', MainFactor: '', SubFactor: '' });
                setIsBulkEditOpen(false);
                clearBulk();
                window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `${ids.length} trials updated`, type: 'success' } }));
              }} className="btn-primary px-5 py-2 rounded-lg text-sm font-semibold">Apply to {selectedForBulk.size} Trials</button>
            </div>
          </div>
        </div>,
        document.body
      ) : null)}

      {/* ── DUPLICATE MODAL ── */}
      {duplicateModal && (typeof document !== 'undefined' ? createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3 sm:p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg text-slate-800 flex items-center gap-2">
                <Copy className="w-5 h-5 text-emerald-500" /> Duplicate Trial
              </h3>
              <button onClick={() => setDuplicateModal(null)} className="p-1.5 hover:bg-slate-100 rounded-lg"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500">Copying from: <span className="font-semibold text-slate-700">{duplicateModal.FormulationName}</span></p>
            <div>
              <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Select Formulation for New Trial *</label>
              <select
                value={duplicateFormulation}
                onChange={e => setDuplicateFormulation(e.target.value)}
                className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
              >
                <option value="">— Select approved formulation —</option>
                {eligibleFormulations.map(f => <option key={f.ID} value={f.Name}>{f.Name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Date</label>
              <input
                type="datetime-local"
                value={duplicateDate}
                onChange={e => setDuplicateDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Dosage</label>
              <input
                type="text"
                value={duplicateDosage}
                onChange={e => setDuplicateDosage(e.target.value)}
                placeholder={`Leave blank to copy (${duplicateModal.Dosage || 'N/A'})`}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>
            {/* Live Duplicate Warning */}
            {(() => {
              const proposedDosage = duplicateDosage.trim() !== '' ? duplicateDosage.trim() : (duplicateModal.Dosage || '');
              const formMatch = eligibleFormulations.find(f => f.Name === duplicateFormulation) || formulations.find(f => f.Name === duplicateFormulation);
              if (!formMatch) return null;
              const dupTrial = findDuplicateTrial(
                {
                  formulationName: formMatch.Name,
                  formulationId: formMatch.ID,
                  dosage: proposedDosage,
                  targetWeed: duplicateModal.WeedTarget || duplicateModal.WeedSpecies || duplicateModal.Target || ''
                },
                trials,
                duplicateModal.Category || activeCategory || 'herbicide',
                duplicateModal.ID
              );
              if (!dupTrial) return null;
              return (
                <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 text-xs flex items-start gap-2">
                  <span className="text-base leading-none">⚠️</span>
                  <div>
                    <span className="font-bold block">Duplicate Treatment Detected!</span>
                    Trial #{dupTrial.ID} already tests <strong>{formMatch.Name}</strong> @ {proposedDosage || 'N/A'}. Consider testing a different dosage or target to avoid redundant plots.
                  </div>
                </div>
              );
            })()}

            <p className="text-xs text-slate-400 bg-slate-50 rounded-lg p-2 border">Location, {activeCategory === 'herbicide' ? 'weed species' : (catConfig.targetLabel || 'target details').toLowerCase()} and other settings will be copied. Photos, observations and results will be cleared.</p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setDuplicateModal(null)} className="px-4 py-2 text-sm rounded-lg border text-slate-600 hover:bg-slate-50">Cancel</button>
              <button
                onClick={handleDuplicateConfirm}
                disabled={!duplicateFormulation.trim()}
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Duplicate
              </button>
            </div>
          </div>
        </div>,
        document.body
      ) : null)}

      {/* ── ADD/EDIT MODAL ── */}
      <TrialDesignGuideModal isOpen={isDesignGuideOpen} onClose={() => setIsDesignGuideOpen(false)} />
      <Modal isOpen={isModalOpen} onClose={() => { setIsFormDropdownOpen(false); setIsModalOpen(false); }} title={editingTrial ? 'Edit Trial' : 'New Trial'}>
        <form onSubmit={handleSave} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Trial Name / Title (Optional)</label>
              <input 
                type="text" 
                value={formData.TrialName || ''} 
                onChange={e => setFormData({...formData, TrialName: e.target.value})} 
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" 
                placeholder="e.g. Kharif Paddy Plot 101 (default: Formulation Name)" 
              />
            </div>
            <div ref={formDropdownRef} className="relative">
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Linked Formulation / Product *</label>
              {(() => {
                const pool = editingTrial ? formulations : eligibleFormulations;
                const filteredPool = filterFormulationsForDropdown(pool, formData.FormulationName || '', formData.FormulationID || '');
                const exactMatch = pool.find(f =>
                  (formData.FormulationID && f.ID === formData.FormulationID) ||
                  String(f.Name || '').trim().toLowerCase() === String(formData.FormulationName || '').trim().toLowerCase()
                );
                return (
                  <>
                    <div className="relative flex items-center">
                      <input
                        type="text"
                        required
                        autoComplete="off"
                        role="combobox"
                        aria-expanded={isFormDropdownOpen}
                        aria-controls="trial-formulation-listbox"
                        value={formData.FormulationName || ''}
                        onFocus={() => setIsFormDropdownOpen(true)}
                        onClick={() => setIsFormDropdownOpen(true)}
                        onKeyDown={e => {
                          if (e.key === 'Escape') setIsFormDropdownOpen(false);
                        }}
                        onChange={e => {
                          const val = e.target.value;
                          const match = pool.find(f => String(f.Name || '').trim().toLowerCase() === val.trim().toLowerCase());
                          setFormData(prev => ({
                            ...prev,
                            FormulationName: val,
                            FormulationID: match ? match.ID : ''
                          }));
                          setIsFormDropdownOpen(true);
                        }}
                        className={`w-full pl-3 pr-16 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                          !editingTrial && formData.FormulationName && !exactMatch
                            ? 'border-amber-400 focus:ring-amber-400'
                            : 'focus:ring-emerald-400'
                        }`}
                        placeholder={`Select from ${pool.length} formulations or type to search...`}
                      />
                      <div className="absolute right-1.5 flex items-center gap-0.5">
                        {formData.FormulationName && (
                          <button
                            type="button"
                            aria-label="Clear formulation"
                            onClick={() => {
                              setFormData(prev => ({ ...prev, FormulationName: '', FormulationID: '' }));
                              setIsFormDropdownOpen(true);
                            }}
                            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-md"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label="Toggle formulation dropdown"
                          onClick={() => setIsFormDropdownOpen(prev => !prev)}
                          className="p-1.5 text-slate-500 hover:text-slate-700 rounded-md"
                        >
                          <ChevronDown className={`w-4 h-4 transition-transform ${isFormDropdownOpen ? 'rotate-180' : ''}`} />
                        </button>
                      </div>
                    </div>

                    {isFormDropdownOpen && (
                      <ul
                        id="trial-formulation-listbox"
                        role="listbox"
                        className="absolute z-50 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-60 overflow-y-auto overscroll-contain divide-y divide-slate-100"
                      >
                        {filteredPool.length > 0 ? (
                          filteredPool.map(f => {
                            const isSelected = (formData.FormulationID && f.ID === formData.FormulationID) ||
                              String(f.Name || '').trim().toLowerCase() === String(formData.FormulationName || '').trim().toLowerCase();
                            const ingCount = getFormulationIngredientsCount(f);
                            return (
                              <li
                                key={f.ID || f.Name}
                                role="option"
                                aria-selected={isSelected}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setFormData(prev => ({
                                    ...prev,
                                    FormulationName: f.Name || '',
                                    FormulationID: f.ID || ''
                                  }));
                                  setIsFormDropdownOpen(false);
                                }}
                                onClick={() => {
                                  setFormData(prev => ({
                                    ...prev,
                                    FormulationName: f.Name || '',
                                    FormulationID: f.ID || ''
                                  }));
                                  setIsFormDropdownOpen(false);
                                }}
                                className={`min-h-[44px] px-3 py-2.5 cursor-pointer flex items-center justify-between gap-2 text-sm transition-colors ${
                                  isSelected ? 'bg-emerald-50 text-emerald-900 font-semibold' : 'hover:bg-slate-50 text-slate-700'
                                }`}
                              >
                                <span className="truncate">{f.Name}</span>
                                <span className="flex items-center gap-1.5 shrink-0 text-[11px] text-slate-400">
                                  {f.Code && <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">{f.Code}</span>}
                                  <span>{ingCount} ing.</span>
                                </span>
                              </li>
                            );
                          })
                        ) : (
                          <li className="px-3 py-3 text-xs text-slate-500 text-center">
                            No matching formulation found in {catConfig.label}. Save a formulation in the Formulations tab first.
                          </li>
                        )}
                      </ul>
                    )}

                    {!editingTrial && (
                      formData.FormulationName && exactMatch ? (
                        <p className="text-[11px] text-emerald-600 font-semibold mt-1 flex items-center gap-1">
                          ✓ Approved formulation linked
                        </p>
                      ) : formData.FormulationName ? (
                        <p className="text-[11px] text-amber-600 font-medium mt-1">
                          Please select an approved formulation from the list.
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-400 mt-1">
                          Tap or type to select from {pool.length} saved formulation{pool.length === 1 ? '' : 's'}.
                        </p>
                      )
                    )}
                  </>
                );
              })()}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Project (Layout Group)</label>
              <select 
                value={formData.ProjectID} 
                onChange={e => {
                  const projId = e.target.value;
                  const selectedProj = projects.find(p => p.ID === projId);
                  setFormData(prev => ({
                    ...prev, 
                    ProjectID: projId,
                    TrialDesign: projId ? (selectedProj?.Design || 'RCBD') : 'Standard'
                  }));
                }} 
                className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
              >
                <option value="">— Standard Trial —</option>
                {projects.map(p => <option key={p.ID} value={p.ID}>{p.Name}</option>)}
              </select>
            </div>
            {activeCategory !== 'herbicide' && (
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Crop</label>
                <input type="text" value={formData.Crop || ''} onChange={e => setFormData({...formData, Crop: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" placeholder="e.g. Rice, Wheat, Maize" />
              </div>
            )}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-500 uppercase">Trial Design Type</label>
                <button
                  type="button"
                  onClick={() => setIsDesignGuideOpen(true)}
                  className="text-slate-400 hover:text-emerald-600 transition-colors flex items-center gap-1 text-[10px] font-bold"
                  title="View Design Guide"
                >
                  <Info className="w-3.5 h-3.5" /> Guide
                </button>
              </div>
              <select value={formData.TrialDesign || (formData.ProjectID ? 'RCBD' : 'Standard')} onChange={e => setFormData({...formData, TrialDesign: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400">
                <option value="Standard">🌾 Individual Field / Standard Trial (No Formal Design)</option>
                <option value="PotTrial">🌿 Pot Trial / Greenhouse Grid (Rows × Pots/Benches)</option>
                <option value="RCBD">🪴 RCBD (Randomized Block - Bench / Field)</option>
                <option value="CRD">🧪 CRD — Completely Randomized (Growth Chamber / Pots / Lab)</option>
                <option value="Split-Plot">Split-Plot Design</option>
                <option value="Lattice">Alpha-Lattice Design</option>
                <option value="Factorial">Factorial Design</option>
              </select>
            </div>
            {(formData.TrialDesign === 'Split-Plot' || formData.TrialDesign === 'Factorial') && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Main Factor / Factor A</label>
                  <input type="text" value={formData.MainFactor || ''} onChange={e => setFormData({...formData, MainFactor: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" placeholder="e.g. Irrigation" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Sub Factor / Factor B</label>
                  <input type="text" value={formData.SubFactor || ''} onChange={e => setFormData({...formData, SubFactor: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" placeholder="e.g. Nitrogen Rate" />
                </div>
              </>
            )}
            {formData.TrialDesign === 'Lattice' && (
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Sub-Block ID</label>
                <input type="text" value={formData.SubBlockID || ''} onChange={e => setFormData({...formData, SubBlockID: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" placeholder="e.g. Block A1" />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Investigator *</label>
              <input type="text" required value={formData.InvestigatorName} onChange={e => setFormData({...formData, InvestigatorName: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Application Date *</label>
              <input type="datetime-local" required value={formData.Date} onChange={e => setFormData({...formData, Date: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
            </div>
            {activeCategory === 'herbicide' ? (
              <>
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-xs font-semibold text-slate-500 uppercase">Dosage / Treatment</label>
                    <button type="button" onClick={() => setIsSprayCalcOpen(true)} className="text-[10px] font-bold text-emerald-600 hover:text-emerald-700 flex items-center gap-1">
                      <Calculator size={10} /> Spray Mix Calc
                    </button>
                  </div>
                  <input type="text" value={formData.Dosage} onChange={e => setFormData({...formData, Dosage: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" placeholder="e.g. 1500 ml/ha" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Result</label>
                  <select value={formData.Result} onChange={e => setFormData({...formData, Result: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400">
                    <option value="">— Select Result —</option>
                    {['Excellent','Good','Fair','Poor','Control'].map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Application Timing</label>
                  <select value={formData.ApplicationTiming} onChange={e => setFormData({...formData, ApplicationTiming: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400">
                    <option value="">— Select Timing —</option>
                    {['PRE', 'E-POST', 'POST', 'L-POST'].map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Weed Growth Stage (BBCH)</label>
                  <select value={formData.WeedGrowthStage} onChange={e => setFormData({...formData, WeedGrowthStage: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400">
                    <option value="">— Select Growth Stage —</option>
                    {BBCH_STAGES.map(s => <option key={s.value} value={s.label}>{s.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Site Type</label>
                  <select value={formData.SiteType || ''} onChange={e => setFormData({...formData, SiteType: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400">
                    <option value="">— Select Site Type —</option>
                    <optgroup label="🏠 Inhouse & Controlled Environment (Primary Focus)">
                      <option value="Greenhouse / Polyhouse">Greenhouse / Polyhouse</option>
                      <option value="Pot trial (Indoor / Bench)">Pot trial (Indoor / Bench)</option>
                      <option value="Growth Chamber / Phytotron">Growth Chamber / Phytotron</option>
                      <option value="Shade Net / Nursery">Shade Net / Nursery</option>
                      <option value="Laboratory Bioassay">Laboratory Bioassay</option>
                    </optgroup>
                    <optgroup label="🌾 Commercial Field Trials (Secondary Option)">
                      <option value="Open field (Micro-plot)">Open field (Micro-plot)</option>
                      <option value="Open field">Open field</option>
                      <option value="Fallow land">Fallow land</option>
                      <option value="Non-Crop">Non-Crop</option>
                    </optgroup>
                  </select>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-xs font-semibold text-slate-500 uppercase">Dosage / Treatment</label>
                    <button type="button" onClick={() => setIsSprayCalcOpen(true)} className="text-[10px] font-bold text-indigo-600 hover:text-indigo-700 flex items-center gap-1">
                      <Calculator size={10} /> Spray Mix Calc
                    </button>
                  </div>
                  <input type="text" value={formData.Dosage} onChange={e => setFormData({...formData, Dosage: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]" placeholder="e.g. 2.5 mL/L, 1.0 g/pot, or 1500 mL/ha" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Result</label>
                  <select value={formData.Result} onChange={e => setFormData({...formData, Result: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]">
                    <option value="">— Select Result —</option>
                    {catConfig.resultRatings.map(r => <option key={r} value={r}>{r}</option>)}
                    <option value="Control">Control</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Application Timing</label>
                  <select value={formData.ApplicationTiming} onChange={e => setFormData({...formData, ApplicationTiming: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]">
                    <option value="">— Select Timing —</option>
                    {catConfig.applicationTimings.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Site Type</label>
                  <select value={formData.SiteType || ''} onChange={e => setFormData({...formData, SiteType: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]">
                    <option value="">— Select Site Type —</option>
                    <optgroup label="🏠 Inhouse & Controlled Environment (Primary Focus)">
                      <option value="Greenhouse / Polyhouse">Greenhouse / Polyhouse</option>
                      <option value="Pot trial (Indoor / Bench)">Pot trial (Indoor / Bench)</option>
                      <option value="Growth Chamber / Phytotron">Growth Chamber / Phytotron</option>
                      <option value="Shade Net / Nursery">Shade Net / Nursery</option>
                      <option value="Laboratory Bioassay">Laboratory Bioassay</option>
                    </optgroup>
                    <optgroup label="🌾 Commercial Field Trials (Secondary Option)">
                      <option value="Open field (Micro-plot)">Open field (Micro-plot)</option>
                      <option value="Open field">Open field</option>
                      <option value="Fallow land">Fallow land</option>
                      <option value="Non-Crop">Non-Crop</option>
                    </optgroup>
                  </select>
                </div>
                {catConfig.specificFields.map(field => {
                  if (field.key === 'WeedSpecies' || field.key === 'TargetFungus' || field.key === 'YieldValue' || field.key === 'CropYield') {
                    return null;
                  }
                  if (field.key === 'CropStageAtApplication' || field.key === 'WeedGrowthStage') {
                    return (
                      <div key={field.key}>
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">{field.label} (BBCH)</label>
                        <select value={formData[field.key] || ''} onChange={e => setFormData({...formData, [field.key]: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]">
                          <option value="">— Select Growth Stage —</option>
                          {BBCH_STAGES.map(s => <option key={s.value} value={s.label}>{s.label}</option>)}
                        </select>
                      </div>
                    );
                  }
                  return (
                    <div key={field.key} className="relative">
                      <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">{field.label}</label>
                      {field.type === 'select' ? (
                        <select value={formData[field.key] || ''} onChange={e => setFormData({...formData, [field.key]: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]">
                          <option value="">— Select {field.label} —</option>
                          {field.options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                        </select>
                      ) : (
                        <input type={field.type} step={field.type === 'number' ? 'any' : undefined} value={formData[field.key] || ''} onChange={e => setFormData({...formData, [field.key]: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]" placeholder={field.placeholder || ''} />
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>

          {/* Weather */}
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase mb-2 flex items-center gap-1"><CloudRain className="w-3.5 h-3.5" />Weather at Application</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Temp (°C)</label>
                <input type="number" value={formData.Temperature} onChange={e => setFormData({...formData, Temperature: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Humidity (%)</label>
                <input type="number" min="0" max="100" value={formData.Humidity} onChange={e => setFormData({...formData, Humidity: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Wind (km/h)</label>
                <input type="number" value={formData.Windspeed} onChange={e => setFormData({...formData, Windspeed: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Rain (mm)</label>
                <input type="number" value={formData.Rain} onChange={e => setFormData({...formData, Rain: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
              </div>
            </div>
          </div>

          {/* Location + GPS */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Location</label>
              <input type="text" value={formData.Location} onChange={e => setFormData({...formData, Location: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" placeholder="Field name or coordinates" />
            </div>
            <div className="flex items-end">
              <button type="button" onClick={fetchGpsWeather} disabled={gpsFetching}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-sm font-semibold bg-blue-50 text-blue-700 rounded-lg hover:bg-blue-100 disabled:opacity-50 border border-blue-200">
                {gpsFetching ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Navigation className="w-4 h-4" />}
                {gpsFetching ? 'Fetching...' : 'Sync GPS + Weather'}
              </button>
            </div>
          </div>
          {(formData.Lat || formData.Lon) && (
            <p className="text-xs text-slate-400">GPS: {formData.Lat}, {formData.Lon}</p>
          )}

          {/* RCBD fields */}
          {formData.ProjectID && (
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Block</label>
                <select value={formData.BlockID} onChange={e => setFormData({...formData, BlockID: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400">
                  <option value="">No Block</option>
                  {(state.blocks || []).filter(b => b.ProjectID === formData.ProjectID).map(b => <option key={b.ID} value={b.ID}>{b.Name}</option>)}
                </select>
              </div>
              {formData.TrialDesign === 'PotTrial' ? (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Row #</label>
                    <input type="number" value={formData.PotRow || ''} onChange={e => setFormData({...formData, PotRow: parseInt(e.target.value) || null})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Col #</label>
                    <input type="number" value={formData.PotCol || ''} onChange={e => setFormData({...formData, PotCol: parseInt(e.target.value) || null})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
                  </div>
                  <div className="col-span-3">
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Pot Label</label>
                    <input type="text" value={formData.PotLabel || ''} onChange={e => setFormData({...formData, PotLabel: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" placeholder="e.g. Row 1, Col 2" />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Replication #</label>
                    <input type="number" value={formData.Replication} onChange={e => setFormData({...formData, Replication: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Plot #</label>
                    {(() => {
                      const pn = parseInt(formData.PlotNumber);
                      const projectTrialsForDup = formData.ProjectID
                        ? (state.trials || []).filter(t => t.ProjectID === formData.ProjectID && (!editingTrial || t.ID !== editingTrial.ID))
                        : [];
                      const isDuplicate = formData.PlotNumber !== '' && !isNaN(pn) && projectTrialsForDup.some(t => parseInt(t.PlotNumber) === pn);
                      return (
                        <>
                          <input type="number" min="1" value={formData.PlotNumber} onChange={e => setFormData({...formData, PlotNumber: e.target.value})} className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${isDuplicate ? 'border-amber-400 focus:ring-amber-400' : 'focus:ring-emerald-400'}`} />
                          {isDuplicate && <p className="text-xs text-amber-600 mt-0.5">Plot # already used in this project</p>}
                        </>
                      );
                    })()}
                  </div>
                </>
              )}
            </div>
          )}



          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Notes</label>
            <textarea rows="2" value={formData.Notes} onChange={e => setFormData({...formData, Notes: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Conclusion</label>
            <textarea rows="2" value={formData.Conclusion} onChange={e => setFormData({...formData, Conclusion: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={formData.IsControl} onChange={e => setFormData({...formData, IsControl: e.target.checked})} className="w-4 h-4 accent-emerald-600" />
              <span className="font-medium text-slate-700">Control Plot</span>
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={formData.IsStandardCheck} onChange={e => setFormData({...formData, IsStandardCheck: e.target.checked})} className="w-4 h-4 accent-emerald-600" />
              <span className="font-medium text-slate-700">Standard Check</span>
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={formData.IsCompleted} onChange={e => setFormData({...formData, IsCompleted: e.target.checked})} className="w-4 h-4 accent-emerald-600" />
              <span className="font-medium text-slate-700">Mark as Completed</span>
            </label>
          </div>

          {/* Control Finalization */}
          <div className="border rounded-xl p-3 bg-orange-50 border-orange-200">
            <label className="flex items-center gap-2 text-sm cursor-pointer mb-2">
              <input type="checkbox" checked={formData.ControlFinalized} onChange={e => setFormData({...formData, ControlFinalized: e.target.checked})} className="w-4 h-4 accent-orange-600" />
              <Lock className="w-3.5 h-3.5 text-orange-600" />
              <span className="font-semibold text-orange-700">Control Finalized</span>
            </label>
            {formData.ControlFinalized && (
              <div className="grid grid-cols-2 gap-3 mt-2">
                <div>
                  <label className="block text-xs text-orange-700 font-semibold mb-1">Finalization Date</label>
                  <input type="datetime-local" value={formData.FinalizationDate} onChange={e => setFormData({...formData, FinalizationDate: e.target.value})} className="w-full px-3 py-2 text-sm border border-orange-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-400" />
                </div>
                <div>
                  <label className="block text-xs text-orange-700 font-semibold mb-1">Final Control Duration (days)</label>
                  <input type="number" min="0" value={formData.FinalControlDuration} onChange={e => setFormData({...formData, FinalControlDuration: e.target.value})} className="w-full px-3 py-2 text-sm border border-orange-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-400" />
                </div>
              </div>
            )}
          </div>

          <div className="pt-3 flex justify-end gap-3 border-t">
            <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">Cancel</button>
            <button type="submit" className="btn-primary px-5 py-2 rounded-lg text-sm font-semibold">{editingTrial ? 'Update Trial' : 'Save Trial'}</button>
          </div>
        </form>
      </Modal>

      <SprayCalculatorModal 
        isOpen={isSprayCalcOpen} 
        onClose={() => setIsSprayCalcOpen(false)} 
        onApply={(recipe) => setFormData(prev => ({ ...prev, Dosage: recipe }))} 
        initialFormulationName={formData.FormulationName}
      />

      {/* ── DETAIL PANEL ── */}
      {detailTrial && (typeof document !== 'undefined' ? createPortal(
        <div className="fixed inset-0 z-[9998] flex">
          <div className="flex-1 bg-black/40" onClick={() => setActiveTrial(null)} />
          <div className="w-full max-w-2xl bg-white flex flex-col shadow-2xl overflow-hidden">
            {/* Header */}
            <div className={`p-5 flex items-start justify-between gap-3 ${detailIsCompleted ? 'bg-emerald-50' : 'bg-blue-50'}`}>
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${detailIsCompleted ? 'bg-emerald-200 text-emerald-800' : 'bg-blue-200 text-blue-800'}`}>
                    {detailIsCompleted ? 'Finalized' : 'Active'}
                  </span>
                  {detailTrial.IsControl === true || detailTrial.IsControl === 'true' ?
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-purple-200 text-purple-800">Control</span> : null}
                  <ResultBadge result={detailTrial.Result} />
                </div>
                <h2 className="text-xl font-bold text-slate-800 truncate">{detailTrial.FormulationName}</h2>
                <p className="text-xs text-slate-500 mt-0.5">{formatDateTime(detailTrial.Date)} · {detailTrial.Location || projects.find(p => String(p.ID) === String(detailTrial.ProjectID))?.Location || 'No location'}</p>
              </div>
              <div className="flex gap-2 shrink-0" ref={exportMenuRef}>
                {canDownload && (
                  /* Export dropdown */
                  <div className="relative">
                    <button onClick={() => setExportMenuOpen(v => !v)} title="Export" className="p-2 rounded-lg hover:bg-white/60 text-slate-600 flex items-center gap-1">
                      <FileDown className="w-4 h-4" />
                    </button>
                    {exportMenuOpen && (
                      <div className="absolute right-0 top-10 z-50 bg-white rounded-xl shadow-2xl border border-slate-200 min-w-52 py-1">
                        <p className="px-3 py-1.5 text-xs font-bold text-slate-400 uppercase">Export This Trial</p>
                        <button
                          onClick={() => {
                            handleExportInstitutionalDossier(detailTrial, 'pdf');
                            setExportMenuOpen(false);
                          }}
                          className="w-full flex items-center justify-between px-3 py-2 text-sm text-emerald-800 bg-emerald-50/70 hover:bg-emerald-100 font-semibold transition"
                          title="15-Page Miklens Bio Institutional Regulatory Dossier (PDF)"
                        >
                          <span className="flex items-center gap-2.5">
                            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>Institutional Dossier (PDF)</span>
                          </span>
                          <span className="text-[10px] bg-emerald-200 text-emerald-800 px-1.5 py-0.5 rounded font-extrabold uppercase shrink-0">15p</span>
                        </button>
                        <button
                          onClick={() => {
                            handleExportInstitutionalDossier(detailTrial, 'docx');
                            setExportMenuOpen(false);
                          }}
                          className="w-full flex items-center justify-between px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 transition"
                          title="15-Page Miklens Bio Institutional Regulatory Dossier (Word DOCX)"
                        >
                          <span className="flex items-center gap-2.5">
                            <FileText className="w-4 h-4 text-teal-600 shrink-0" />
                            <span>Institutional Dossier (DOCX)</span>
                          </span>
                          <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-semibold uppercase shrink-0">DOCX</span>
                        </button>
                        <button onClick={() => { triggerExportWithCustomisation(() => handleExportPdf(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <FileDown className="w-4 h-4 text-red-500" /> Comprehensive PDF
                        </button>
                        <button onClick={() => { triggerExportWithCustomisation(() => handleExportSciPdf(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <ScanLine className="w-4 h-4 text-indigo-500" /> Scientific PDF
                        </button>
                        <button onClick={() => { handleExportPpt(detailTrial); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <MonitorPlay className="w-4 h-4 text-orange-500" /> PowerPoint (.pptx)
                        </button>
                        {activeCategory !== 'herbicide' && (
                          <button onClick={() => { triggerExportWithCustomisation(() => handleExportAdvancedExcel(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                            <FileSpreadsheet className="w-4 h-4 text-amber-500" /> Advanced Excel (11-Sheet)
                          </button>
                        )}
                        <button onClick={() => { triggerExportWithCustomisation(() => exportHtmlSlide(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <Archive className="w-4 h-4 text-blue-500" /> HTML Report (printable)
                        </button>
                        <button onClick={() => { triggerExportWithCustomisation(() => exportTxtReport(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <FileCode className="w-4 h-4 text-slate-500" /> Field Report (.txt)
                        </button>
                        <button onClick={() => { triggerExportWithCustomisation(() => exportCsv(detailTrial)); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <FileSpreadsheet className="w-4 h-4 text-emerald-500" /> Observations CSV
                        </button>
                        <button onClick={() => { exportJson(detailTrial); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <FileDown className="w-4 h-4 text-violet-500" /> Raw JSON
                        </button>
                        <button onClick={() => { shareTrial(detailTrial); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <Share2 className="w-3.5 h-3.5 text-sky-500" /> Share / Copy
                        </button>
                        <hr className="my-1 border-slate-100" />
                        <p className="px-3 py-1.5 text-xs font-bold text-slate-400 uppercase">All Trials</p>
                        <button onClick={() => { triggerExportWithCustomisation(() => exportAllCsv()); setExportMenuOpen(false); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                          <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Export All Trials (CSV)
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {!isViewer && (
                  <>
                    <button onClick={() => handleMoveToProject(detailTrial)} title="Move to Project" className="p-2 rounded-lg hover:bg-white/60 text-slate-600"><FolderOpen className="w-4 h-4" /></button>
                    <button onClick={() => { setActiveTrial(null); handleOpenModal(detailTrial); }} title="Edit" className="p-2 rounded-lg hover:bg-white/60 text-slate-600"><Edit className="w-4 h-4" /></button>
                  </>
                )}
                {/* Back to AI Assistant Button */}
                <button
                  type="button"
                  onClick={() => {
                    const retId = location.state?.returnSessionId || sessionStorage.getItem('last_ai_session_id');
                    if (retId) updateState({ currentAiChatSessionId: retId });
                    sessionStorage.setItem('return_to_ai_assistant', 'true');
                    navigate('/ai-assistant');
                  }}
                  title="Return directly to AI Assistant chat session"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Back to AI</span>
                </button>
                <button onClick={() => setActiveTrial(null)} className="p-2 rounded-lg hover:bg-white/60 text-slate-600"><X className="w-5 h-5" /></button>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex border-b bg-white overflow-x-auto">
              {[['info','Info'],['applications','Applications'],['observations','Observations'],['harvest','Harvest & Yield'],['photos','Photos'],['weather','Weather'],['chart','Chart'],['statistics','Statistics'],['qr','QR Code'],['ai','AI Summary'],['export','Export']]
                .filter(([k]) => k !== 'export' || canDownload)
                .map(([k, label]) => {
                  const harvestPhotos = safeJsonParse(detailTrial.HarvestDataJSON, {}).photos || [];
                  return (
                    <button key={k} onClick={() => setDetailTab(k)}
                      className={`px-4 py-3 text-sm font-semibold border-b-2 transition
                        ${detailTab === k ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
                      {label}
                      {k === 'applications' && safeJsonParse(detailTrial.ApplicationLogJSON, []).length > 0 && <span className="ml-1 text-xs bg-amber-100 text-amber-700 px-1.5 rounded-full">{safeJsonParse(detailTrial.ApplicationLogJSON, []).length}</span>}
                      {k === 'observations' && detailEfficacy.length > 0 && <span className="ml-1 text-xs bg-emerald-100 text-emerald-700 px-1.5 rounded-full">{detailEfficacy.length}</span>}
                      {k === 'harvest' && harvestPhotos.length > 0 && <span className="ml-1 text-xs bg-amber-100 text-amber-700 px-1.5 rounded-full">{harvestPhotos.length}</span>}
                      {k === 'photos' && detailPhotos.length > 0 && <span className="ml-1 text-xs bg-blue-100 text-blue-700 px-1.5 rounded-full">{detailPhotos.length}</span>}
                    </button>
                  );
                })}
            </div>

            <div className="flex-1 overflow-y-auto p-5 pb-24">
              <ErrorBoundary inline={true}>
                {/* Applications Log Tab */}
                {detailTab === 'applications' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 p-3.5 rounded-xl border border-emerald-100 shadow-sm">
                    <div>
                      <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-emerald-600" /> Agronomic Inputs & Crop Management Log
                      </h4>
                      <p className="text-xs text-slate-500">Record fertilizers, protection sprays, fungicides, biostimulants & sequential crop inputs.</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!isViewer && (
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            const pIdx = e.target.value;
                            if (pIdx === '') return;
                            const catPresets = CATEGORY_INPUT_PRESETS[detailTrial?.Category || activeCategory] || CATEGORY_INPUT_PRESETS.nutrition;
                            const selected = catPresets[parseInt(pIdx, 10)];
                            if (selected) {
                              const currentApps = safeJsonParse(detailTrial.ApplicationLogJSON, []);
                              const nextLetter = String.fromCharCode(65 + currentApps.length);
                              setAppForm({
                                code: `App ${nextLetter}`,
                                inputType: selected.inputType || 'fertilizer',
                                productName: selected.productName || '',
                                activeIngredient: selected.activeIngredient || '',
                                date: toDatetimeLocal(new Date()),
                                dosage: selected.dosage || '',
                                dosageUnit: selected.dosageUnit || 'L/ha',
                                cropStage: selected.cropStage || '',
                                targetStage: '',
                                method: selected.method || 'Foliar Spray',
                                targetPurpose: selected.targetPurpose || '',
                                operator: '',
                                appliedScope: 'Plot-level',
                                temp: '',
                                humidity: '',
                                windspeed: '',
                                rain: 'No',
                                notes: selected.notes || '',
                                adjuvant: '',
                                tankMix: '',
                              });
                              setEditingAppIdx(null);
                              setIsAppModalOpen(true);
                            }
                            e.target.value = '';
                          }}
                          className="text-xs bg-white border border-emerald-200 text-emerald-800 font-semibold rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        >
                          <option value="">⚡ Quick Input Presets...</option>
                          {(CATEGORY_INPUT_PRESETS[detailTrial?.Category || activeCategory] || CATEGORY_INPUT_PRESETS.nutrition).map((preset, pIdx) => (
                            <option key={pIdx} value={pIdx}>
                              {preset.label || `${preset.productName} (${preset.dosage} ${preset.dosageUnit})`}
                            </option>
                          ))}
                        </select>
                      )}
                      {!isViewer && (
                        <button 
                          onClick={() => handleOpenAppModal(null)}
                          className="flex items-center gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg font-bold transition shadow-sm"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add Application
                        </button>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const apps = safeJsonParse(detailTrial.ApplicationLogJSON, []);
                    if (apps.length === 0) {
                      return (
                        <div className="text-center py-12 bg-white rounded-xl border border-dashed border-slate-200">
                          <Clock className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                          <p className="text-sm font-semibold text-slate-400">No agronomic inputs or applications recorded yet</p>
                          <p className="text-xs text-slate-400 mt-0.5">Log fertilizers, fungicides, pesticides, micronutrients, or trial treatments.</p>
                          {!isViewer && (
                            <button 
                              onClick={() => handleOpenAppModal(null)}
                              className="mt-3 text-xs text-emerald-600 font-bold hover:underline"
                            >
                              Add the first application entry →
                            </button>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div className="space-y-3">
                        {apps.map((app, idx) => {
                          const badge = getInputCategoryBadge(app.inputType || 'fertilizer');
                          return (
                            <div key={idx} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden hover:border-emerald-200 transition">
                              <div className="bg-slate-50 px-4 py-3 border-b flex flex-wrap justify-between items-center gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className={`font-bold text-xs px-2.5 py-0.5 rounded-md border ${badge.badgeClass}`}>
                                    {badge.label}
                                  </span>
                                  <span className="bg-slate-200 text-slate-800 font-bold text-xs px-2 py-0.5 rounded">
                                    {app.code || `App ${String.fromCharCode(65 + idx)}`}
                                  </span>
                                  <span className="font-bold text-slate-800 text-sm">
                                    {app.productName || 'Agronomic Input'}
                                  </span>
                                  {app.activeIngredient && (
                                    <span className="text-xs text-slate-500 font-medium">
                                      ({app.activeIngredient})
                                    </span>
                                  )}
                                  <span className="text-xs font-semibold text-slate-400 ml-1">
                                    · {app.date ? formatDateTime(app.date) : 'No date'}
                                  </span>
                                </div>
                                {!isViewer && (
                                  <div className="flex items-center gap-1">
                                    <button 
                                      onClick={() => handleOpenAppModal(app, idx)} 
                                      className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition" 
                                      title="Edit Application"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button 
                                      onClick={() => handleDeleteApp(idx)} 
                                      className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition" 
                                      title="Delete Application"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                              <div className="p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 text-xs">
                                {(app.dosage || app.dosageUnit) && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Dosage Rate</span>
                                    <span className="font-bold text-emerald-800">{app.dosage} {app.dosageUnit || ''}</span>
                                  </div>
                                )}
                                {app.method && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Method</span>
                                    <span className="font-semibold text-slate-700">{app.method}</span>
                                  </div>
                                )}
                                {app.appliedScope && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Applied Scope</span>
                                    <span className="font-semibold text-slate-700">{app.appliedScope}</span>
                                  </div>
                                )}
                                {app.targetPurpose && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Target Purpose / Pest</span>
                                    <span className="font-semibold text-indigo-700">{app.targetPurpose}</span>
                                  </div>
                                )}
                                {app.cropStage && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Crop Stage (BBCH)</span>
                                    <span className="font-semibold text-slate-700">{app.cropStage}</span>
                                  </div>
                                )}
                                {app.targetStage && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Target Stage</span>
                                    <span className="font-semibold text-slate-700">{app.targetStage}</span>
                                  </div>
                                )}
                                {app.operator && (
                                  <div className="bg-slate-50 p-2 rounded-lg">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Operator / Tech</span>
                                    <span className="font-semibold text-slate-700">{app.operator}</span>
                                  </div>
                                )}
                                {(app.temp || app.humidity || app.windspeed) && (
                                  <div className="bg-slate-50 p-2 rounded-lg col-span-2">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Weather at Application</span>
                                    <span className="font-semibold text-slate-700 flex flex-wrap gap-x-3 gap-y-1 mt-0.5">
                                      {app.temp && <span>Temp: {app.temp}°C</span>}
                                      {app.humidity && <span>RH: {app.humidity}%</span>}
                                      {app.windspeed && <span>Wind: {app.windspeed} km/h</span>}
                                      <span>Rain within 2h: {app.rain || 'No'}</span>
                                    </span>
                                  </div>
                                )}
                                {app.notes && (
                                  <div className="col-span-full border-t pt-2 mt-1">
                                    <span className="block text-[10px] font-bold text-slate-400 uppercase mb-0.5">Application Notes</span>
                                    <p className="text-slate-600 whitespace-pre-wrap leading-relaxed">{app.notes}</p>
                                  </div>
                                )}
                                {(app.adjuvant || app.tankMix) && (
                                  <div className="col-span-full border-t pt-2 mt-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {app.adjuvant && (
                                      <div className="bg-blue-50 p-2 rounded-lg">
                                        <span className="block text-[10px] font-bold text-blue-400 uppercase">Adjuvant</span>
                                        <span className="font-semibold text-slate-700 text-xs">{app.adjuvant}</span>
                                      </div>
                                    )}
                                    {app.tankMix && (
                                      <div className="bg-purple-50 p-2 rounded-lg">
                                        <span className="block text-[10px] font-bold text-purple-400 uppercase">Tank Mix</span>
                                        <span className="font-semibold text-slate-700 text-xs">{app.tankMix}</span>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Info Tab */}
              {detailTab === 'info' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    {(() => {
                      const infoFields = [
                        ['Investigator', detailTrial.InvestigatorName, User],
                        ['Dosage', detailTrial.Dosage, FlaskConical],
                      ];
                      
                      if (activeCategory === 'herbicide') {
                        infoFields.push(['Weed Species', detailTrial.WeedSpecies, Activity]);
                      } else {
                        infoFields.push([catConfig.targetLabel, detailTrial[catConfig.targetField] || '—', Activity]);
                      }

                      if (detailTrial.TrialDesign === 'PotTrial') {
                        const proj = projects.find(p => String(p.ID) === String(detailTrial.ProjectID));
                        const potObsMode = proj?.PotObsMode || 'row-wise';
                        infoFields.push(
                          ['Project', proj?.Name || '—', FolderPlus],
                          [potObsMode === 'row-wise' ? 'Row Position' : 'Pot Position', detailTrial.PotLabel || detailTrial.PlotNumber || '—', Hash]
                        );
                      } else {
                        infoFields.push(
                          ['Project', projects.find(p => p.ID === detailTrial.ProjectID)?.Name || '—', FolderPlus],
                          ['Replication', detailTrial.Replication || '—', Hash],
                          ['Plot #', detailTrial.PlotNumber || '—', Hash]
                        );
                      }

                      if (activeCategory === 'herbicide') {
                        infoFields.push(
                          ['App Timing', detailTrial.ApplicationTiming || '—', Clock],
                          ['Growth Stage', detailTrial.WeedGrowthStage || '—', Leaf]
                        );
                      } else {
                        const timingOpt = catConfig.applicationTimings.find(t => t.value === detailTrial.ApplicationTiming);
                        infoFields.push(
                          ['App Timing', timingOpt ? timingOpt.label : (detailTrial.ApplicationTiming || '—'), Clock]
                        );
                        catConfig.specificFields.forEach(f => {
                          if (f.key !== catConfig.targetField && f.key !== 'YieldValue') {
                            let val = detailTrial[f.key];
                            if (!val || val === '—') {
                              const latestObs = detailEfficacy.slice().sort((a,b) => (parseFloat(b.daa) || 0) - (parseFloat(a.daa) || 0))[0];
                              if (latestObs) {
                                const obsKey = Object.keys(latestObs).find(k => k.toLowerCase() === f.key.toLowerCase());
                                if (obsKey && latestObs[obsKey] !== undefined && latestObs[obsKey] !== null && latestObs[obsKey] !== '') {
                                  val = latestObs[obsKey];
                                }
                              }
                            }
                            infoFields.push([f.label, val || '—', Leaf]);
                          }
                        });
                      }

                      if (activeCategory === 'herbicide') {
                        infoFields.push(
                          ['Control Days', (() => { if (detailTrial.FinalControlDuration) return `${detailTrial.FinalControlDuration}d (finalized)`; if (!detailTrial.Date) return '—'; const d = Math.max(0, Math.round((new Date() - new Date(detailTrial.Date)) / 86400000)); return `${d}d (running)`; })(), Clock]
                        );
                      } else if (activeCategory === 'fungicide') {
                        infoFields.push(
                          ['Protection Period', (() => { if (detailTrial.FinalControlDuration) return `${detailTrial.FinalControlDuration}d (finalized)`; if (!detailTrial.Date) return '—'; const d = Math.max(0, Math.round((new Date() - new Date(detailTrial.Date)) / 86400000)); return `${d}d (active)`; })(), Shield]
                        );
                      } else if (activeCategory === 'pesticide') {
                        infoFields.push(
                          ['Suppression Period', (() => { if (detailTrial.FinalControlDuration) return `${detailTrial.FinalControlDuration}d (finalized)`; if (!detailTrial.Date) return '—'; const d = Math.max(0, Math.round((new Date() - new Date(detailTrial.Date)) / 86400000)); return `${d}d (active)`; })(), Zap]
                        );
                      } else {
                        // Nutrition / Biostimulant - strictly monitoring duration & agronomic inputs
                        infoFields.push(
                          ['Monitoring Duration', (() => { if (!detailTrial.Date) return '—'; const d = Math.max(0, Math.round((new Date() - new Date(detailTrial.Date)) / 86400000)); return `${d}d monitored`; })(), Calendar]
                        );
                        if (Array.isArray(detailTrial.Applications) && detailTrial.Applications.length > 0) {
                          infoFields.push(
                            ['Agronomic Inputs', `${detailTrial.Applications.length} applied`, Leaf]
                          );
                        }
                      }

                      if (detailTrial.YieldValue) {
                        const yieldLabel = activeCategory === 'herbicide' ? 'Yield (t/ha)' : (catConfig.specificFields.find(f => f.key === 'YieldValue')?.label || 'Yield');
                        infoFields.push([yieldLabel, detailTrial.YieldValue, Leaf]);
                      }

                      return infoFields.map(([label, val, Icon]) => (
                        <div key={label} className="bg-slate-50 rounded-lg p-3">
                          <div className="flex items-center gap-1.5 mb-1"><Icon className="w-3.5 h-3.5 text-slate-400" /><span className="text-xs font-bold text-slate-500 uppercase">{label}</span></div>
                          <p className="text-sm font-semibold text-slate-800">{val || '—'}</p>
                        </div>
                      ));
                    })()}
                  </div>
                  {detailTrial.Notes && (
                    <div className="bg-slate-50 rounded-lg p-3">
                      <p className="text-xs font-bold text-slate-500 uppercase mb-1">Notes</p>
                      <p className="text-sm text-slate-700 whitespace-pre-wrap">{detailTrial.Notes}</p>
                    </div>
                  )}
                  {detailTrial.Conclusion && (
                    <div className="bg-emerald-50 rounded-lg p-3">
                      <p className="text-xs font-bold text-emerald-600 uppercase mb-1">Conclusion</p>
                      <p className="text-sm text-slate-700 whitespace-pre-wrap">{detailTrial.Conclusion}</p>
                    </div>
                  )}
                  {/* Soil data */}
                  {(detailTrial.SoilPH || detailTrial.SoilClay || detailTrial.SoilTexture) && (
                    <div className="bg-amber-50 rounded-lg p-3">
                      <p className="text-xs font-bold text-amber-700 uppercase mb-2">Soil Data</p>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        {[['pH', detailTrial.SoilPH], ['Clay %', detailTrial.SoilClay], ['Sand %', detailTrial.SoilSand], ['Org. C %', detailTrial.SoilOC], ['Texture', detailTrial.SoilTexture]].filter(([, v]) => v).map(([l, v]) => (
                          <div key={l}><span className="text-amber-600 font-semibold">{l}:</span> <span className="text-slate-700">{v}</span></div>
                        ))}
                      </div>
                    </div>
                  )}
                  {/* GPS */}
                  {(detailTrial.Lat || detailTrial.Lon) && (
                    <div className="text-xs text-slate-400 flex items-center gap-1">
                      <Navigation className="w-3 h-3" /> GPS: {detailTrial.Lat}, {detailTrial.Lon}
                    </div>
                  )}
                  {/* Lifecycle Finalization Banner */}
                  {(detailTrial.ControlFinalized === true || detailTrial.ControlFinalized === 'true') && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 flex items-center gap-2 text-xs">
                      <Lock className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="font-semibold text-emerald-800">
                        {activeCategory === 'herbicide' ? 'Control Finalized' : 
                         activeCategory === 'fungicide' ? 'Disease Protection Finalized' : 
                         activeCategory === 'pesticide' ? 'Pest Suppression Finalized' : 'Trial Evaluation Finalized'}
                      </span>
                      {detailTrial.FinalControlDuration && (
                        <span className="text-emerald-700">
                          · {detailTrial.FinalControlDuration} {activeCategory === 'nutrition' || activeCategory === 'biostimulant' ? 'days monitored' : 'days duration'}
                        </span>
                      )}
                      {detailTrial.FinalizationDate && <span className="text-emerald-600">· {formatDateTime(detailTrial.FinalizationDate)}</span>}
                    </div>
                  )}
                  {!isViewer && (
                    <div className="flex gap-2 pt-2 flex-wrap">
                      {!detailIsCompleted ? (
                        <button onClick={handleFinalize} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
                          <Lock className="w-3.5 h-3.5" /> Finalize Trial
                        </button>
                      ) : (
                        <button onClick={handleRestart} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700">
                          <Unlock className="w-3.5 h-3.5" /> Reactivate
                        </button>
                      )}
                      <button onClick={() => { setActiveTrial(null); handleOpenModal(detailTrial, true); }} className="px-4 py-2 text-sm font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                        Duplicate
                      </button>
                      <button onClick={() => handleDelete(detailTrial.ID)} className="px-4 py-2 text-sm font-semibold bg-red-50 text-red-600 rounded-lg hover:bg-red-100">
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Observations Tab */}
              {detailTab === 'observations' && (
                (() => {
                  const { sorted, baseCover } = obsData;
                  const isHerbicide = activeCategory === 'herbicide';
                  const isNutritionOrBio = activeCategory === 'nutrition' || activeCategory === 'biostimulant';
                  const controlDaysDetails = getDetailedControlDaysInfo(detailTrial);
                  let timelineBadgeText = null;
                  let timelineBadgeStyle = 'bg-blue-100 text-blue-800 border border-blue-200';
                  let timelineBadgeTooltip = '';

                  if (isHerbicide) {
                    if (detailTrial.ControlFinalized === true || detailTrial.ControlFinalized === 'true') {
                      timelineBadgeText = `⏱ ${detailTrial.FinalControlDuration || controlDaysDetails.effectiveDays} days (finalized)`;
                      timelineBadgeStyle = 'bg-emerald-100 text-emerald-800 border border-emerald-300';
                    } else if (controlDaysDetails.status === 'breakdown_regrowth') {
                      timelineBadgeText = `⏱ ${controlDaysDetails.effectiveDays}d control (regrowth @ DAA ${controlDaysDetails.breakdownDaa})`;
                      timelineBadgeStyle = 'bg-amber-100 text-amber-800 border border-amber-300';
                    } else if (controlDaysDetails.effectiveDays > 0) {
                      timelineBadgeText = `⏱ ${controlDaysDetails.effectiveDays}d control (sustained ≥70%)`;
                      timelineBadgeStyle = 'bg-blue-100 text-blue-800 border border-blue-300';
                    } else if (controlDaysDetails.status === 'baseline_only') {
                      timelineBadgeText = '⏱ Baseline only (awaiting field evaluations)';
                      timelineBadgeStyle = 'bg-slate-100 text-slate-700 border border-slate-300';
                    } else if (detailTrial.Date) {
                      const d = Math.floor((new Date() - new Date(detailTrial.Date)) / 86400000);
                      timelineBadgeText = `⏱ ${Math.max(0, d)} days active (<70% initial)`;
                      timelineBadgeStyle = 'bg-slate-100 text-slate-700 border border-slate-300';
                    }
                    timelineBadgeTooltip = controlDaysDetails.reason || 'Scientific EPPO/EWRS Standard Effective Control Days';
                  } else if (isNutritionOrBio) {
                    const daysMonitored = detailTrial.Date ? Math.max(0, Math.floor((new Date() - new Date(detailTrial.Date)) / 86400000)) : 0;
                    const apps = Array.isArray(detailTrial.Applications) ? detailTrial.Applications.length : 0;
                    if (detailTrial.ControlFinalized === true || detailTrial.ControlFinalized === 'true') {
                      timelineBadgeText = `🌿 ${detailTrial.FinalControlDuration || daysMonitored}d evaluation (finalized)`;
                      timelineBadgeStyle = 'bg-emerald-100 text-emerald-800 border border-emerald-300';
                    } else {
                      timelineBadgeText = `🌿 ${daysMonitored}d monitoring · ${apps} inputs applied`;
                      timelineBadgeStyle = 'bg-teal-50 text-teal-800 border border-teal-200';
                    }
                    timelineBadgeTooltip = 'Crop nutrition & biostimulant growth monitoring timeline';
                  } else if (activeCategory === 'fungicide') {
                    const days = detailTrial.FinalControlDuration || controlDaysDetails.effectiveDays || (detailTrial.Date ? Math.max(0, Math.floor((new Date() - new Date(detailTrial.Date)) / 86400000)) : 0);
                    timelineBadgeText = `🛡️ ${days}d protection window`;
                    timelineBadgeStyle = 'bg-indigo-50 text-indigo-800 border border-indigo-200';
                    timelineBadgeTooltip = 'Fungicide disease protection period';
                  } else {
                    const days = detailTrial.FinalControlDuration || controlDaysDetails.effectiveDays || (detailTrial.Date ? Math.max(0, Math.floor((new Date() - new Date(detailTrial.Date)) / 86400000)) : 0);
                    timelineBadgeText = `⚡ ${days}d pest knockdown duration`;
                    timelineBadgeStyle = 'bg-amber-50 text-amber-800 border border-amber-200';
                    timelineBadgeTooltip = 'Pest control & knockdown suppression window';
                  }
                  return (
                  <div>
                    {/* Application Weather Quick Card */}
                    {(detailTrial.Temperature || detailTrial.Humidity || detailTrial.Windspeed || detailTrial.Rain) && (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 mb-4 flex items-center justify-between text-xs text-slate-600 gap-2">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                          <CloudRain className="w-4 h-4 text-blue-500 shrink-0" />
                          <span>App Weather Conditions:</span>
                        </div>
                        <div className="flex gap-3 flex-wrap">
                          {detailTrial.Temperature && <span>🌡 {detailTrial.Temperature}°C</span>}
                          {detailTrial.Humidity && <span>💧 {detailTrial.Humidity}% RH</span>}
                          {detailTrial.Windspeed && <span>💨 {detailTrial.Windspeed} km/h</span>}
                          {detailTrial.Rain && <span>🌧 {detailTrial.Rain} mm</span>}
                        </div>
                      </div>
                    )}
                    <div className="flex justify-between items-center mb-3">
                      <div>
                        <h3 className="font-semibold text-slate-700">Observation Timeline</h3>
                        {timelineBadgeText && (
                          <span 
                            className={`text-xs font-semibold px-2 py-0.5 rounded-full mt-1 inline-block ${timelineBadgeStyle}`}
                            title={timelineBadgeTooltip}
                          >
                            {timelineBadgeText}
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2 flex-wrap">
                        {sorted.length >= 2 && !isViewer && (
                          <button onClick={() => generateAISummary()} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-gradient-to-r from-violet-500 to-purple-500 text-white rounded-lg hover:from-violet-600 hover:to-purple-600 shadow-sm">
                            <Sparkles className="w-3.5 h-3.5" />Generate AI Summary
                          </button>
                        )}
                        {!isViewer && sorted.length > 0 && (
                          <button 
                            onClick={handleAutoReconcileTimeline} 
                            title={activeCategory === 'herbicide'
                              ? 'Automatically reconcile conflicting weed cover, repair false regrowth, and sync ratings with field evidence'
                              : 'Automatically reconcile conflicting observation metrics, repair anomalies, and sync ratings with field evidence'}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-teal-50 text-teal-700 border border-teal-200 rounded-lg hover:bg-teal-100 transition shadow-sm"
                          >
                            <Sparkles className="w-3.5 h-3.5 text-teal-600" />AI Reconcile
                          </button>
                        )}
                        {detailTrial?.ProjectID && (
                          <button onClick={() => setShowRepCompareModal(true)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100">
                            <SlidersHorizontal className="w-3.5 h-3.5" /> Compare Replicates
                          </button>
                        )}
                        {!isViewer && (
                          <>
                            <button onClick={() => setIsGridOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-50 text-blue-700 rounded-lg hover:bg-blue-100">
                              <Grid className="w-3.5 h-3.5" />Grid Tool
                            </button>
                            <button onClick={() => openObsModal(null)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
                              <Plus className="w-3.5 h-3.5" />Log Observation
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {sorted.length > 0 ? (
                      <div className="space-y-3">
                        {sorted.map((obs, idx) => {
                          const primaryObsField = getPrimaryObservationField(activeCategory);
                          const obsField = catConfig.observationFields?.find(f => f.key === primaryObsField);
                          const obsLabel = obsField ? obsField.label.replace(/\s*\(.*?\)/, '') : 'Value';
                          const hasPct = obsField?.label.includes('%');
                          const displayUnit = hasPct ? '%' : obsField?.label.includes('kg/plot') ? ' kg' : '';
                          const obsValue = Number(getObservationPrimaryValue(activeCategory, obs) ?? 0);
                          const isBaseline = obs.daa === sorted[0]?.daa;
                          const efficacyVal = !isBaseline && baseCover > 0 ? calculateEfficacy(activeCategory, obsValue, baseCover) : null;
                          const efficacyLabel = catConfig.primaryMetric.key;
                          const efficacyUnit = catConfig.primaryMetric.unit || '';
                          const efficacyRating = efficacyVal === null ? null : (() => {
                            if (activeCategory === 'nutrition' || activeCategory === 'biostimulant') {
                              if (efficacyVal >= 15) return 'Excellent';
                              if (efficacyVal >= 8) return 'Good';
                              if (efficacyVal >= 3) return 'Fair';
                              return 'Poor';
                            } else {
                              if (efficacyVal >= 85) return 'Excellent';
                              if (efficacyVal >= 70) return 'Good';
                              if (efficacyVal >= 50) return 'Fair';
                              return 'Poor';
                            }
                          })();
                          const ratingCls = efficacyRating === null ? '' : 
                            efficacyRating === 'Excellent' ? 'text-emerald-700 bg-emerald-50' : 
                            efficacyRating === 'Good' ? 'text-blue-700 bg-blue-50' : 
                            efficacyRating === 'Fair' ? 'text-amber-700 bg-amber-50' : 'text-red-700 bg-red-50';
                          const risks = getClimateRisks(obs.weatherTemp, obs.weatherWind, obs.weatherRain);
                          
                          if (obs.isInvalid) {
                            return (
                              <div key={idx} className="bg-amber-50/90 border border-amber-300 rounded-xl p-4 shadow-sm">
                                <div className="flex justify-between items-start mb-2">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="bg-amber-600 text-white font-bold px-2 py-1 rounded text-xs">DAA {obs.daa ?? 0}</span>
                                    <span className="text-xs text-slate-500">{obs.date ? formatPhotoDate(obs.date) : ''}</span>
                                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-200 text-amber-900 border border-amber-300 flex items-center gap-1">
                                      ⚠️ Non-Plot Image Asset
                                    </span>
                                    {obs.source === 'AI' && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-700 font-semibold">AI Precluded</span>}
                                  </div>
                                  {!isViewer && (
                                    <div className="flex gap-1 shrink-0">
                                      <button 
                                        onClick={() => handleDeleteObs(detailEfficacy.indexOf(obs) !== -1 ? detailEfficacy.indexOf(obs) : idx)} 
                                        className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-red-100 text-red-700 rounded-lg hover:bg-red-200 border border-red-300 transition"
                                        title="Remove invalid observation from trial"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" /> Remove Invalid Obs
                                      </button>
                                    </div>
                                  )}
                                </div>
                                <div className="bg-white/90 rounded-lg p-3 border border-amber-200 text-xs text-amber-950 space-y-1 mt-2">
                                  <p className="font-bold flex items-center gap-1.5 text-amber-900">
                                    <span>🚫 Canopy Efficacy Evaluation Precluded</span>
                                  </p>
                                  <p className="text-slate-700 leading-relaxed">
                                    {obs.notes || obs.aiEfficacyAssessment || obs.invalidReason || 'The submitted image depicts commercial product packaging or advertising rather than experimental crop plot canopies. Efficacy metrics are excluded to maintain scientific accuracy.'}
                                  </p>
                                </div>
                              </div>
                            );
                          }

                          return (
                            <div key={idx} className="bg-white border rounded-xl p-4 shadow-sm">
                              <div className="flex justify-between items-start mb-3">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="bg-slate-700 text-white font-bold px-2 py-1 rounded text-xs">DAA {obs.daa ?? 0}</span>
                                  {(() => {
                                    const appLog = safeJsonParse(detailTrial.ApplicationLogJSON, []);
                                    // Match observation date to closest application that occurred before or on the obs date
                                    const obsTime = obs.date ? new Date(obs.date).getTime() : 0;
                                    const pastApps = appLog
                                      .filter(a => a.date && new Date(a.date).getTime() <= obsTime)
                                      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
                                    const activeApp = pastApps[0];
                                    if (!activeApp) return null;
                                    return (
                                      <span className="bg-amber-100 text-amber-800 font-bold px-2 py-0.5 rounded text-xs" title={`Active Application: ${activeApp.code} on ${formatDate(activeApp.date)}`}>
                                        App: {activeApp.code}
                                      </span>
                                    );
                                  })()}
                                  {(obs.sampleCount !== undefined && obs.sampleCount !== null && obs.sampleCount < 3) && (
                                    <span className="bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold px-1.5 py-0.5 rounded-full flex items-center gap-1 cursor-help" title={`Low sample size! Only ${obs.sampleCount} samples recorded. Minimum 3 recommended.`}>
                                      ⚠️ Low Samples ({obs.sampleCount})
                                    </span>
                                  )}
                                  <span className="text-xs text-slate-500">{obs.date ? formatPhotoDate(obs.date) : ''}</span>
                                  {efficacyRating && <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${ratingCls}`}>{efficacyRating}</span>}
                                  {(() => {
                                    const outlier = isObservationOutlier(obs, obs.daa);
                                    if (!outlier) return null;
                                    return (
                                      <span 
                                        className="text-[10px] px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 font-bold flex items-center gap-1 cursor-help animate-pulse"
                                        title={`Statistically anomalous value! Deviates significantly from the treatment average. (Z-Score: ${outlier.zScore.toFixed(2)})`}
                                      >
                                        ⚠️ Outlier (Z: {outlier.zScore.toFixed(1)})
                                      </span>
                                    );
                                  })()}
                                  {obs.source === 'AI' && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-700 font-semibold">AI</span>}
                                  {obs.aiConfidence && <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${obs.aiConfidence === 'HIGH' ? 'bg-emerald-100 text-emerald-700' : obs.aiConfidence === 'MEDIUM' ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>{obs.aiConfidence}</span>}
                                  {obs.competitionLevel && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 font-semibold">{obs.competitionLevel}</span>}
                                </div>
                                {!isViewer && (
                                  <div className="flex gap-1 shrink-0">
                                    <button onClick={() => openObsModal(detailEfficacy.indexOf(obs) !== -1 ? detailEfficacy.indexOf(obs) : idx)} className="p-1.5 text-slate-400 hover:text-blue-600 rounded"><Edit className="w-3.5 h-3.5" /></button>
                                    <button onClick={() => handleDeleteObs(detailEfficacy.indexOf(obs) !== -1 ? detailEfficacy.indexOf(obs) : idx)} className="p-1.5 text-slate-400 hover:text-red-600 rounded"><Trash2 className="w-3.5 h-3.5" /></button>
                                  </div>
                                )}
                              </div>
                              <div className="grid grid-cols-3 gap-2 mb-2">
                                <div className="bg-slate-50 p-2 rounded-lg text-center">
                                  <p className="text-[10px] text-slate-500 font-semibold mb-0.5">{obsLabel}</p>
                                  <p className="text-base font-bold text-slate-800">{obsValue.toFixed(1)}{displayUnit}</p>
                                </div>
                                <div className={`p-2 rounded-lg text-center ${efficacyVal !== null ? ratingCls : 'bg-slate-50'}`}>
                                  <p className="text-[10px] font-semibold mb-0.5 opacity-70">{efficacyLabel} {efficacyUnit}</p>
                                  <p className="text-base font-bold">{efficacyVal !== null ? `${efficacyVal.toFixed(1)}${efficacyUnit}` : isBaseline ? 'Baseline' : '—'}</p>
                                </div>
                                <div className="bg-slate-50 p-2 rounded-lg text-center">
                                  <p className="text-[10px] text-slate-500 font-semibold mb-0.5">
                                    {activeCategory === 'herbicide' ? 'Species Count' : 
                                     activeCategory === 'fungicide' ? 'Diseases' : 
                                     activeCategory === 'pesticide' ? 'Pests' : 
                                     activeCategory === 'nutrition' ? 'Agronomic Indicators' : 
                                     activeCategory === 'biostimulant' ? 'Biostimulants' : catConfig.targetLabel}
                                  </p>
                                  <p className="text-base font-bold text-slate-700">{(obs.weedDetails || []).filter(w => w.species && w.species !== 'Total').length || '—'}</p>
                                </div>
                              </div>

                              {/* Dynamic Category Parameters & Data Source Panel */}
                              {(() => {
                                const fieldsToShow = (catConfig.observationFields || []).filter(f => f.key !== 'weedDetails');
                                if (fieldsToShow.length === 0) return null;
                                
                                // Calculate completeness
                                const completedCount = fieldsToShow.filter(f => obs[f.key] !== undefined && obs[f.key] !== null && obs[f.key] !== '').length;
                                
                                return (
                                  <div className="mt-2 border-t pt-2">
                                    <div className="flex items-center justify-between mb-1.5">
                                      <p className="text-[10px] font-bold text-slate-500 uppercase">
                                        Parameters & Completeness ({completedCount}/{fieldsToShow.length})
                                      </p>
                                      {obs.source === 'AI' && !obs.verified && (
                                        <span className="text-[9px] bg-purple-50 text-purple-600 border border-purple-200 px-1 py-0.2 rounded font-semibold animate-pulse">
                                          Unverified AI Data
                                        </span>
                                      )}
                                      {obs.source === 'AI' && obs.verified && (
                                        <span className="text-[9px] bg-emerald-50 text-emerald-600 border border-emerald-200 px-1 py-0.2 rounded font-semibold">
                                          Verified AI Data
                                        </span>
                                      )}
                                    </div>
                                    <div className="grid grid-cols-2 gap-1.5">
                                      {fieldsToShow.map(f => {
                                        const val = obs[f.key];
                                        const hasVal = val !== undefined && val !== null && val !== '';
                                        const isAI = obs.source === 'AI' && !obs[`_manual_${f.key}`];
                                        
                                        return (
                                          <div key={f.key} className="flex items-center justify-between text-xs bg-slate-50 border border-slate-100 rounded p-1.5">
                                            <span className="text-slate-500 truncate mr-1" title={f.label}>{f.label.replace(/\s*\(.*?\)/, '')}</span>
                                            {hasVal ? (
                                              <div className="flex items-center gap-1 shrink-0">
                                                <span className="font-bold text-slate-800">{val}</span>
                                                {isAI ? (
                                                  <span className="text-[9px] px-1 bg-purple-100 text-purple-700 rounded font-bold" title="Captured by AI">AI</span>
                                                ) : (
                                                  <span className="text-[9px] px-1 bg-blue-100 text-blue-700 rounded font-bold" title="Manually Entered">Manual</span>
                                                )}
                                              </div>
                                            ) : (
                                              <button 
                                                onClick={() => setQuickEditObs({
                                                  obsIdx: detailEfficacy.indexOf(obs) !== -1 ? detailEfficacy.indexOf(obs) : idx,
                                                  fieldKey: f.key,
                                                  label: f.label,
                                                  value: val ?? ''
                                                })} 
                                                className="text-[9px] px-1 py-0.5 border border-dashed border-slate-300 text-slate-500 rounded bg-white hover:bg-slate-100 hover:text-slate-700 font-medium shrink-0 flex items-center gap-0.5"
                                                title="Click to enter parameter manually"
                                              >
                                                <span>➕ Enter</span>
                                              </button>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              })()}

                              {(obs.weedDetails || []).length > 0 && (
                                <div className="mt-2 border-t pt-2">
                                  <p className="text-[10px] font-bold text-slate-500 uppercase mb-1.5">
                                    {activeCategory === 'herbicide' ? 'Species Breakdown' : 
                                     activeCategory === 'fungicide' ? 'Disease Breakdown' : 
                                     activeCategory === 'pesticide' ? 'Pest Breakdown' : 
                                     activeCategory === 'nutrition' ? 'Agronomic Indicator Breakdown' : 
                                     activeCategory === 'biostimulant' ? 'Biostimulant Parameter Breakdown' : `${catConfig.targetLabel} Breakdown`}
                                  </p>
                                  <div className="space-y-1.5">
                                     {obs.weedDetails.map((wd, wIdx) => {
                                       const isHerbicide = activeCategory === 'herbicide';
                                       const canonical = isHerbicide ? canonicalizeWeedSpecies(wd.species) : wd.species;
                                       const bio = isHerbicide ? getWeedBiology(canonical) : {};
                                       const eppo = isHerbicide ? (bio.eppoCode || getWeedEPPOCode(canonical)) : null;
                                       return (
                                         <div key={wIdx} className="flex items-center justify-between text-xs gap-2 flex-wrap bg-slate-50/60 rounded px-2 py-1 border border-slate-100">
                                           <div className="flex items-center gap-1.5 flex-1 min-w-[140px]">
                                             <span className="text-slate-700 font-semibold truncate">{canonical || 'Unknown'}</span>
                                             {isHerbicide && eppo && (
                                               <span className="text-[9px] font-mono font-bold bg-slate-100 text-slate-700 px-1 py-0.2 rounded border border-slate-200" title={`EPPO Code: ${eppo}`}>
                                                 {eppo}
                                               </span>
                                             )}
                                             {isHerbicide && bio.type && (
                                               <span className={`text-[9px] font-semibold px-1 py-0.2 rounded ${
                                                 bio.type === 'Sedge' ? 'bg-amber-100 text-amber-800' :
                                                 bio.type === 'Grass' ? 'bg-lime-100 text-lime-800' :
                                                 'bg-teal-100 text-teal-800'
                                               }`}>
                                                 {bio.type}
                                               </span>
                                             )}
                                             {isHerbicide && bio.regrowthRisk && (
                                               <span className="text-[9px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-1 py-0.2 rounded" title="Perennial or tuberous regrowth risk">
                                                 ⚠️ Perennial
                                               </span>
                                             )}
                                             {bio.type && (
                                               <span className={`text-[9px] font-semibold px-1 py-0.2 rounded ${
                                                 bio.type === 'Sedge' ? 'bg-amber-100 text-amber-800' :
                                                 bio.type === 'Grass' ? 'bg-lime-100 text-lime-800' :
                                                 'bg-teal-100 text-teal-800'
                                               }`}>
                                                 {bio.type}
                                               </span>
                                             )}
                                             {bio.regrowthRisk && (
                                               <span className="text-[9px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-1 py-0.2 rounded" title="Perennial or tuberous regrowth risk">
                                                 âš ï¸ Perennial
                                               </span>
                                             )}
                                           </div>
                                           <div className="flex gap-1 shrink-0 items-center">
                                             {wd.growthStage && <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600">{wd.growthStage}</span>}
                                             {wd.status && (
                                               <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${STATUS_CLS[wd.status === 'Unaffected' && activeCategory !== 'herbicide' ? 'Healthy' : wd.status] || 'bg-slate-100 text-slate-600'}`}>
                                                 {wd.status === 'Unaffected' && activeCategory !== 'herbicide' ? 'Healthy' : wd.status}
                                               </span>
                                             )}
                                             <span className="font-bold text-slate-800 shrink-0 ml-1">{wd.cover}%{wd.confidence ? ` (${wd.confidence}% Conf)` : ''}</span>
                                           </div>
                                         </div>
                                       );
                                     })}
                                  </div>
                                </div>
                              )}
                              {/* Pot-wise Plant Heights Display */}
                              {obs.potHeights && obs.potHeights.some(h => h !== '' && h !== null && h !== undefined) && (
                                <div className="mt-2 border-t pt-2">
                                  <p className="text-[10px] font-bold text-lime-700 uppercase mb-1.5">🌱 Pot-wise Plant Heights</p>
                                  <div className="flex flex-wrap gap-2">
                                    {obs.potHeights.map((h, hIdx) => {
                                      if (h === '' || h === null || h === undefined) return null;
                                      const potLetter = String.fromCharCode(65 + hIdx);
                                      return (
                                        <span key={hIdx} className="text-xs bg-lime-50 border border-lime-200 rounded-lg px-2 py-1 font-semibold text-lime-800">
                                          Pot {potLetter}: {h} cm
                                        </span>
                                      );
                                    })}
                                    <span className="text-xs bg-lime-100 border border-lime-300 rounded-lg px-2 py-1 font-bold text-lime-900">
                                      Avg: {(obs.potHeights.filter(h => h !== '' && h !== null && h !== undefined).map(Number).filter(n => !isNaN(n)).reduce((s, v) => s + v, 0) / obs.potHeights.filter(h => h !== '' && h !== null && h !== undefined).map(Number).filter(n => !isNaN(n)).length).toFixed(1)} cm
                                    </span>
                                  </div>
                                </div>
                              )}
                              {/* Observation-level weather strip & microclimate tracking */}
                              {(obs.weatherTemp || obs.weatherWind || obs.weatherRain || obs.cumulativeRainSinceApp || obs.gddSinceApp || obs.soilMoisture) && (
                                <div className="mt-2 border-t pt-2 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                    <span className="font-bold text-slate-400 uppercase tracking-wider text-[9px] mr-0.5">Microclimate:</span>
                                    {obs.weatherTemp != null && obs.weatherTemp !== '' && (
                                      <span className="bg-amber-50 text-amber-800 px-1.5 py-0.5 rounded border border-amber-200 font-semibold" title="Ambient air temperature on evaluation day">
                                        🌡️ {obs.weatherTemp}°C
                                      </span>
                                    )}
                                    {obs.weatherHumidity != null && obs.weatherHumidity !== '' && (
                                      <span className="bg-blue-50 text-blue-800 px-1.5 py-0.5 rounded border border-blue-200 font-semibold" title="Relative humidity on evaluation day">
                                        💧 {obs.weatherHumidity}% RH
                                      </span>
                                    )}
                                    {obs.weatherWind != null && obs.weatherWind !== '' && (
                                      <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200 font-semibold" title="Wind speed">
                                        💨 {obs.weatherWind} km/h
                                      </span>
                                    )}
                                    {obs.weatherRain != null && obs.weatherRain !== '' && parseFloat(obs.weatherRain) > 0 && (
                                      <span className="bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded border border-indigo-200 font-semibold" title="Precipitation on observation day">
                                        🌧️ {obs.weatherRain} mm
                                      </span>
                                    )}
                                    {obs.cumulativeRainSinceApp != null && (
                                      <span className="bg-cyan-50 text-cyan-800 px-1.5 py-0.5 rounded border border-cyan-200 font-semibold" title="Total cumulative rainfall since Day 0 spray">
                                        🌧️ Cumul. Rain: {obs.cumulativeRainSinceApp} mm
                                      </span>
                                    )}
                                    {obs.gddSinceApp != null && (
                                      <span className="bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded border border-emerald-200 font-semibold" title="Growing Degree Days accumulated since spray (Base 10°C)">
                                        📈 {obs.gddSinceApp} GDD
                                      </span>
                                    )}
                                    {obs.soilMoisture != null && (
                                      <span className="bg-stone-50 text-stone-700 px-1.5 py-0.5 rounded border border-stone-200 font-semibold" title="Soil volumetric moisture content">
                                        🌱 Soil Moisture: {obs.soilMoisture}%
                                      </span>
                                    )}
                                    {activeCategory === 'herbicide' && (obs.rainfastnessRisk === 'HIGH' || obs.rainfastnessRisk === 'MODERATE') && (
                                      <span className={`px-1.5 py-0.5 rounded border font-bold ${obs.rainfastnessRisk === 'HIGH' ? 'bg-rose-50 text-rose-800 border-rose-300' : 'bg-amber-50 text-amber-800 border-amber-300'}`} title={obs.washoffWarning || 'Post-spray rainfall occurred within rainfastness window'}>
                                        ⚠️ {obs.rainfastnessRisk} Washoff Risk{obs.rainInFirst24hMm != null ? ` (${obs.rainInFirst24hMm}mm/24h)` : ''}
                                      </span>
                                    )}
                                  </div>
                                  {activeCategory === 'herbicide' && obs.washoffWarning && (
                                    <div className={`text-[10px] rounded-md px-2 py-1 border leading-relaxed font-medium ${obs.rainfastnessRisk === 'HIGH' ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                                      {obs.washoffWarning}
                                    </div>
                                  )}
                                  {activeCategory === 'herbicide' && Array.isArray(obs.dailyRainTimeline) && obs.dailyRainTimeline.length > 0 && (() => {
                                    const rainyDays = obs.dailyRainTimeline.filter(d => d.rainMm >= 0.5);
                                    return (
                                      <div className="text-[10px] bg-sky-50/70 border border-sky-200/80 rounded-md px-2 py-1 flex flex-wrap items-center gap-1">
                                        <span className="font-bold text-sky-900 mr-0.5">Daily Rain Log ({obs.dailyRainTimeline.length}d):</span>
                                        {rainyDays.length === 0 ? (
                                          <span className="text-slate-600">0 mm across all days</span>
                                        ) : (
                                          rainyDays.map((d, di) => (
                                            <span key={di} className={`px-1.5 py-0.5 rounded font-semibold border ${d.rainMm >= 10 ? 'bg-blue-100 text-blue-900 border-blue-300' : 'bg-white text-sky-800 border-sky-200'}`} title={`${d.date}: ${d.rainMm}mm rain, Mean ${d.tMean ?? '—'}°C`}>
                                              DAA {d.daa}: {d.rainMm}mm
                                            </span>
                                          ))
                                        )}
                                      </div>
                                    );
                                  })()}
                                  {activeCategory === 'herbicide' && obs.regrowthPatternNote && (
                                    <div className={`text-[10px] rounded-md px-2 py-1 border leading-relaxed font-medium ${obs.regrowthDriver === 'RAIN_FLUSH' ? 'bg-indigo-50 text-indigo-800 border-indigo-200' : 'bg-amber-50/80 text-amber-900 border-amber-200'}`}>
                                      {obs.regrowthPatternNote}
                                    </div>
                                  )}
                                  {obs.agronomicWeatherImpact && (
                                    <div className="text-[10px] text-slate-600 bg-slate-50 rounded-md px-2 py-1 border border-slate-200/80 leading-relaxed">
                                      <span className="font-semibold text-slate-700">Agronomic Condition:</span> {obs.agronomicWeatherImpact}
                                    </div>
                                  )}
                                </div>
                              )}
                              {/* Climate risk flags */}
                              {risks.length > 0 && (
                                <div className="mt-2 space-y-1">
                                  {risks.map((risk, ri) => (
                                    <div key={ri} className={`text-[10px] px-2 py-1 rounded font-semibold flex items-center gap-1 ${
                                      risk.type === 'danger' ? 'bg-red-50 text-red-700' : risk.type === 'warning' ? 'bg-amber-50 text-amber-700' : 'bg-blue-50 text-blue-700'
                                    }`}>
                                      {risk.type === 'danger' ? '⚠' : risk.type === 'warning' ? '⚠' : 'ℹ'} {risk.msg}
                                    </div>
                                  ))}
                                </div>
                              )}
                              {obs.notes && (() => {
                                const parts = obs.notes.split(' | ').map(p => p.trim()).filter(Boolean);
                                if (parts.length === 1) {
                                  return <p className="mt-2 text-xs text-slate-500 italic">"{parts[0]}"</p>;
                                }
                                return (
                                  <ul className="mt-2 space-y-1 list-disc list-inside text-xs text-slate-500 pl-1">
                                    {parts.map((p, idx) => <li key={idx} className="italic">"{p}"</li>)}
                                  </ul>
                                );
                              })()}
                              {obs.validationNotes && (
                                <div className="mt-2 bg-amber-50 border border-amber-100 rounded-lg p-2 flex items-start gap-1.5 text-xs text-amber-800">
                                  <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                                  <div>
                                    <p className="text-[10px] font-bold text-amber-700 uppercase mb-0.5">Data Integrity & Reconciliation Log</p>
                                    <p>{obs.validationNotes}</p>
                                  </div>
                                </div>
                              )}
                              {obs.aiEfficacyAssessment && (
                                <div className="mt-2 bg-purple-50 border border-purple-100 rounded-lg p-2">
                                  <p className="text-[10px] font-bold text-purple-700 uppercase mb-0.5">AI Efficacy Assessment</p>
                                  {(() => {
                                    const parts = obs.aiEfficacyAssessment.split(' | ').map(p => p.trim()).filter(Boolean);
                                    if (parts.length === 1) {
                                      return <p className="text-xs text-purple-800">{parts[0]}</p>;
                                    }
                                    return (
                                      <ul className="space-y-1 list-disc list-inside text-xs text-purple-800 pl-1">
                                        {parts.map((p, idx) => <li key={idx}>{p}</li>)}
                                      </ul>
                                    );
                                  })()}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-center py-12 text-slate-400 border-2 border-dashed rounded-xl">
                        <Activity className="w-10 h-10 mx-auto mb-3 opacity-30" />
                        <p>No observations yet</p>
                        <p className="text-xs mt-1">Track weed cover over time to evaluate efficacy</p>
                      </div>
                    )}
                  </div>
                  );
                })()
              )}

              {/* Photos Tab */}
              {detailTab === 'photos' && (
                <div className="space-y-4">
                  {daaCoverage.allDAAs.length > 0 && (
                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-200">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-bold text-slate-700">DAA Coverage Timeline</span>
                        <span className="text-[10px] text-slate-500">{daaCoverage.obsDAAs.length} obs · {daaCoverage.photoDAAs.length} photos</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {daaCoverage.allDAAs.map(daa => {
                          const hasObs = daaCoverage.obsDAAs.includes(daa);
                          const hasPhoto = daaCoverage.photoDAAs.includes(daa);
                          const isMissingMilestone = daaCoverage.missingMilestones?.includes(daa);
                          return (
                            <div key={daa} className={`px-2 py-1 rounded text-[10px] font-semibold ${
                              hasObs ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' :
                              isMissingMilestone ? 'bg-red-50 text-red-600 border border-red-200 animate-pulse' :
                              hasPhoto ? 'bg-amber-100 text-amber-700 border border-amber-200' :
                              'bg-slate-100 text-slate-500'
                            }`} title={hasObs ? 'Has observation' : isMissingMilestone ? 'Missed target milestone!' : 'Has photo, needs AI scan'}>
                              DAA {daa} {hasObs ? '✓' : isMissingMilestone ? '⚠' : hasPhoto ? '📷' : ''}
                            </div>
                          );
                        })}
                      </div>
                      {daaCoverage.hasGaps && (
                        <p className="text-[10px] text-red-600 mt-2 font-semibold">
                          ⚠️ Missed recommended DAA observation milestones: {daaCoverage.missingMilestones.join(', ')}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex justify-between items-center flex-wrap gap-2">
                    <h3 className="font-semibold text-slate-700">
                      Photos ({detailPhotos.length})
                      {detailPhotos.some(isPhotoBroken) && (
                        <span className="ml-2 text-xs font-normal text-amber-600">
                          ({detailPhotos.filter(isPhotoBroken).length} unavailable)
                        </span>
                      )}
                    </h3>
                    {!isViewer && (
                      <div className="flex gap-2 flex-wrap">
                        <button onClick={() => fileInputRef.current?.click()} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                          <ImageIcon className="w-3.5 h-3.5" />Upload
                        </button>
                        <button onClick={() => { setCameraMode('weed'); setIsCameraOpen(true); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600">
                          <ScanLine className="w-3.5 h-3.5" />Weed Cam
                        </button>
                        <button onClick={() => { setCameraMode('general'); setIsCameraOpen(true); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700">
                          <Camera className="w-3.5 h-3.5" />Camera
                        </button>
                        <label className="flex items-center gap-1 text-xs text-slate-500 select-none cursor-pointer self-center" title="Heal existing only: Only restore broken/unavailable photos already in the list; do not import new/deleted photos.">
                          <input 
                            type="checkbox" 
                            checked={syncHealOnly} 
                            onChange={e => setSyncHealOnly(e.target.checked)} 
                            className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                          />
                          <span>Heal only</span>
                        </label>
                        <button 
                          onClick={() => handleSyncPhotosFromDrive()} 
                          disabled={syncingPhotos}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 shadow-md disabled:opacity-50 disabled:cursor-wait"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${syncingPhotos ? 'animate-spin' : ''}`} />
                          {syncingPhotos ? 'Syncing...' : 'Sync Drive'}
                        </button>
                        <button onClick={() => setAiBatchModalOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-gradient-to-r from-purple-500 to-pink-500 text-white rounded-lg hover:from-purple-600 hover:to-pink-600 shadow-lg">
                          <Sparkles className="w-3.5 h-3.5" />AI Scan All
                        </button>
                      </div>
                    )}
                  </div>
                  {detailPhotos.length > 0 ? (
                    <div className="grid grid-cols-2 gap-3">
                      {detailPhotos.map((photo, idx) => {
                        const rawSrc = resolvePhotoSrc(photo);
                        const src = rawSrc ? (getPhotoThumbnailSrc(photo, 400) || rawSrc) : null;
                        if (!rawSrc) {
                          return (
                            <div key={idx} className="rounded-xl overflow-hidden bg-amber-50 border border-amber-200 flex flex-col">
                              <div className="relative aspect-square flex flex-col items-center justify-center p-4 text-center">
                                <ImageIcon className="w-10 h-10 text-amber-400 mb-2" />
                                <p className="text-xs font-semibold text-amber-800">Photo unavailable</p>
                                <p className="text-[10px] text-amber-600 mt-1">Link lost after sync — delete &amp; re-upload</p>
                                {photo.date && <p className="text-[10px] text-slate-500 mt-2">{formatPhotoDate(photo.date)}</p>}
                                {photo.label && <p className="text-[10px] text-slate-500">{photo.label}</p>}
                                {photo.tag && <p className="text-[10px] font-bold text-blue-600 uppercase mt-1">{photo.tag}</p>}
                                {!isViewer && (
                                  <button onClick={() => handleDeletePhoto(idx)} title="Remove broken entry"
                                    className="mt-3 flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-red-100 text-red-700 rounded-lg hover:bg-red-200">
                                    <Trash2 className="w-3 h-3" /> Remove
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        }
                        return (
                          <div key={idx} className="rounded-xl overflow-hidden bg-slate-100 border border-slate-200 flex flex-col">
                            <div className="relative">
                              <img
                                src={src}
                                alt={`Photo ${idx + 1}`}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                className="w-full aspect-square object-cover bg-slate-200"
                                onError={e => {
                                  const img = e.target;
                                  const driveId = getDriveFileId(photo);
                                  const stage = Number(img.dataset.errStage || 0);
                                  if (driveId && stage === 0) {
                                    img.dataset.errStage = '1';
                                    img.src = `https://drive.google.com/thumbnail?id=${driveId}&sz=w600`;
                                  } else if (driveId && stage === 1) {
                                    img.dataset.errStage = '2';
                                    img.src = `https://lh3.googleusercontent.com/d/${driveId}=w600`;
                                  } else if (stage < 3 && rawSrc && img.src !== rawSrc) {
                                    img.dataset.errStage = '3';
                                    img.src = rawSrc;
                                  } else {
                                    img.onerror = null;
                                  }
                                }}
                              />
                              {/* Status Indicators */}
                              <div className="absolute bottom-1 left-1 flex gap-1 flex-wrap">
                                {photo.isNonPlot ? (
                                  <span className="text-[9px] font-bold bg-amber-600/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow" title="Product/packaging image (excluded from crop metrics)">Product</span>
                                ) : photo.aiStatus === 'completed' ? (
                                  <span className="text-[9px] font-bold bg-green-500/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow">AI OK</span>
                                ) : null}
                                {photo.aiStatus === 'processing' && (
                                  <span className="text-[9px] font-bold bg-blue-500/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow animate-pulse">Analyzing</span>
                                )}
                                {photo.aiStatus === 'pending' && (
                                  <span className="text-[9px] font-bold bg-amber-500/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow">Pending</span>
                                )}
                                {photo.aiStatus === 'failed' && (
                                  <span className="text-[9px] font-bold bg-red-500/90 backdrop-blur text-white px-1.5 py-0.5 rounded shadow" title={photo.aiError || 'Failed'}>AI Failed</span>
                                )}
                              </div>
                              {!isViewer && (
                                <div className="absolute top-1 right-1 z-20 flex gap-1">
                                  <button
                                    onClick={() => handleAnalyzeSinglePhoto(src, photo.date)}
                                    disabled={!!aiGenRunning}
                                    title={photo.aiStatus === 'completed' ? 'Re-run AI Analysis' : aiGenRunning ? 'AI analysis running...' : 'AI Full Scan & Log'}
                                    className={`p-1.5 rounded-lg text-white shadow transition ${aiGenRunning === src ? 'bg-purple-400 cursor-wait' : 'bg-purple-600/90 hover:bg-purple-700'}`}>
                                    {aiGenRunning === src ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                                  </button>
                                  <button onClick={() => handleDeletePhoto(idx)} title="Delete"
                                    className="p-1.5 bg-red-500/90 backdrop-blur rounded-lg text-white shadow">
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                            <div className="px-2 pt-1.5 pb-1">
                              <div className="flex items-center justify-between gap-1 mb-0.5">
                                <p className="text-xs font-semibold text-slate-700 truncate">{photo.label || `Photo ${idx+1}`}</p>
                                {photo.tag && (
                                  <span className="text-[8px] font-extrabold bg-slate-200 text-slate-700 px-1 py-0.5 rounded uppercase shrink-0">
                                    {photo.tag}
                                  </span>
                                )}
                              </div>
                              {photo.date && <p className="text-[10px] text-slate-400">{formatPhotoDate(photo.date)}</p>}
                              {photo.weather && (
                                <p className="text-[9px] text-slate-500 font-medium flex items-center gap-1.5 flex-wrap mt-0.5">
                                  {photo.weather.temp != null && <span>🌡️ {photo.weather.temp}°C</span>}
                                  {photo.weather.humidity != null && <span>💧 {photo.weather.humidity}%</span>}
                                  {photo.weather.cumulativeRainSinceApp != null && <span className="text-cyan-700 font-semibold">🌧️ {photo.weather.cumulativeRainSinceApp}mm rain</span>}
                                  {activeCategory === 'herbicide' && (photo.weather.rainfastnessRisk === 'HIGH' || photo.weather.rainfastnessRisk === 'MODERATE') && (
                                    <span className={`font-bold px-1 rounded ${photo.weather.rainfastnessRisk === 'HIGH' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`} title={photo.weather.washoffWarning || 'Post-spray rainfastness risk'}>
                                      ⚠️ {photo.weather.rainfastnessRisk} Washoff
                                    </span>
                                  )}
                                </p>
                              )}
                              {activeCategory === 'herbicide' && (() => {
                                const detected = photo.aiData?.weedDetails || photo.aiData?.weeds || photo.bounds || [];
                                const names = Array.from(new Set(detected.map(w => w?.species || w?.name).filter(n => n && n.toLowerCase() !== 'total')));
                                if (names.length === 0) return null;
                                return (
                                  <div className="flex flex-wrap gap-1 mt-1">
                                    {names.map((sp, si) => (
                                      <span key={si} className="text-[9px] bg-emerald-50 text-emerald-800 border border-emerald-200 px-1 py-0.5 rounded font-medium">
                                        🌿 {sp}
                                      </span>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                             <div className="px-2 pb-2 flex gap-1 flex-wrap">
                              {photo.aiData && (
                                <button onClick={() => setSelectedPhotoForDetails(photo)} title="View Detailed AI Diagnostics"
                                  className="flex items-center gap-1 px-2 py-1 text-[10px] font-bold bg-purple-50 text-purple-700 rounded-lg hover:bg-purple-100 border border-purple-200">
                                  <Sparkles className="w-3 h-3" />View AI
                                </button>
                              )}
                              {activeCategory === 'herbicide' && (
                                <>
                                  <button onClick={() => identifyWeedFromPhoto(src, false, idx)} title="AI Weed ID"
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-emerald-50 text-emerald-700 rounded-lg hover:bg-emerald-100">
                                    <Leaf className="w-3 h-3" />Weed ID
                                  </button>
                                  <button onClick={() => identifyWeedFromPhoto(src, true, idx)} title="AI Bounding Box Analysis"
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-cyan-50 text-cyan-700 rounded-lg hover:bg-cyan-100">
                                    <Eye className="w-3 h-3" />Bounds
                                  </button>
                                  <button onClick={() => detectWeedCoverAI(src)} title="Detect Weed Cover"
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-violet-50 text-violet-700 rounded-lg hover:bg-violet-100">
                                    <ScanLine className="w-3 h-3" />Cover
                                  </button>
                                </>
                              )}
                              {!isViewer && (
                                <>
                                  <button onClick={() => handleCropExistingPhoto(idx, rawSrc)} title="Crop photo"
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                                    <Crop className="w-3 h-3" />Crop
                                  </button>
                                  <button onClick={() => setPhotoEditModal({ idx, label: photo.label || '', date: toDatetimeLocal(photo.date || new Date()) })} title="Edit label/date"
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                                    <Pencil className="w-3 h-3" />Edit
                                  </button>
                                </>
                              )}
                              {canDownload && (
                              <button onClick={() => { const a = document.createElement('a'); a.href = rawSrc; a.download = photo.fileName || `photo-${idx+1}.jpg`; a.target = '_blank'; a.click(); }} title="Download"
                                className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200">
                                <Download className="w-3 h-3" />
                              </button>
                              )}
                            </div>
                            {(() => {
                              const currentProj = activeTrial ? projects.find(p => String(p.ID) === String(activeTrial.ProjectID)) : null;
                              const isPotTrial = (activeTrial?.TrialDesign === 'PotTrial' || activeTrial?.TrialDesign === 'rcbd-pot' || !!activeTrial?.PotLabel) || (currentProj?.Design === 'PotTrial' || currentProj?.Design === 'rcbd-pot');
                              if (!isPotTrial || isViewer) return null;

                              let potIdx = -1;
                              const tag = (photo.tag || '').toUpperCase();
                              const label = (photo.label || '').toUpperCase();
                              
                              if (tag.includes('POT A') || tag.includes('PLANT 1') || label.includes('POT A') || label.includes('PLANT 1')) potIdx = 0;
                              else if (tag.includes('POT B') || tag.includes('PLANT 2') || label.includes('POT B') || label.includes('PLANT 2')) potIdx = 1;
                              else if (tag.includes('POT C') || tag.includes('PLANT 3') || label.includes('POT C') || label.includes('PLANT 3')) potIdx = 2;
                              else if (tag.includes('POT D') || tag.includes('PLANT 4') || label.includes('POT D') || label.includes('PLANT 4')) potIdx = 3;
                              else if (tag.includes('POT E') || tag.includes('PLANT 5') || label.includes('POT E') || label.includes('PLANT 5')) potIdx = 4;
                              else {
                                const matchPot = (photo.tag || '').match(/Pot\s+([A-Z])/i) || (photo.label || '').match(/Pot\s+([A-Z])/i);
                                if (matchPot) {
                                  potIdx = matchPot[1].toUpperCase().charCodeAt(0) - 65;
                                } else {
                                  const matchPlant = (photo.tag || '').match(/Plant\s+(\d+)/i) || (photo.label || '').match(/Plant\s+(\d+)/i);
                                  if (matchPlant) {
                                    potIdx = parseInt(matchPlant[1], 10) - 1;
                                  }
                                }
                              }

                              if (potIdx < 0) return null;
                              const potLetter = String.fromCharCode(65 + potIdx);
                              const photoDateStr = toDateKey(photo.date) || toDateKey(new Date());
                              const efficacyData = safeJsonParse(activeTrial?.EfficacyDataJSON, []);
                              const obs = efficacyData.find(o => o.date && toDateKey(o.date) === photoDateStr);
                              const currentHeight = obs?.potHeights?.[potIdx] ?? '';

                              return (
                                <div className="px-2 pb-2 pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2 bg-lime-50/60">
                                  <span className="text-[10px] font-bold text-lime-800 flex items-center gap-1 shrink-0">
                                    🌱 Pot {potLetter} Height:
                                  </span>
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min="0"
                                      max="500"
                                      step="0.1"
                                      placeholder="cm"
                                      value={currentHeight}
                                      onChange={e => handlePhotoHeightChange(photo, e.target.value)}
                                      className="w-16 px-1.5 py-0.5 text-xs border border-lime-300 rounded focus:outline-none focus:ring-1 focus:ring-lime-500 bg-white text-center font-bold text-lime-900"
                                    />
                                    <span className="text-[10px] font-semibold text-lime-700">cm</span>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-12 text-slate-400 border-2 border-dashed rounded-xl">
                      <Camera className="w-10 h-10 mx-auto mb-3 opacity-30" />
                      <p>No photos yet</p>
                      <p className="text-xs mt-1">Capture or upload field photos</p>
                    </div>
                  )}

                  {/* Weed ID / Cover Detection Results (Herbicide Only) */}
                  {activeCategory === 'herbicide' && (weedIdLoading || weedIdResult || detectingCover || coverDetectResult) && (
                    <div className="border rounded-xl p-4 bg-slate-50 space-y-3">
                      {/* Weed ID */}
                      {(weedIdLoading || weedIdResult) && (
                        <div>
                          <p className="text-xs font-bold text-slate-600 uppercase mb-2 flex items-center gap-1"><Leaf className="w-3.5 h-3.5 text-emerald-600" />{activeCategory === 'herbicide' ? 'AI Weed Identification' : `AI ${catConfig.targetLabel} Identification`}</p>
                          {weedIdLoading ? (
                            <div className="flex items-center gap-2 text-xs text-slate-500"><RefreshCw className="w-3.5 h-3.5 animate-spin" />Identifying {activeCategory === 'herbicide' ? 'weeds' : catConfig.targetLabel.toLowerCase()}...</div>
                          ) : weedIdResult && (
                            <div className="space-y-1.5">
                              {weedIdResult.map((w, i) => (
                                <div key={i} className="bg-white border rounded-lg p-2 flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-xs font-bold text-slate-800 truncate">{w.name}</p>
                                    {w.commonName && <p className="text-[10px] text-slate-500 italic">{w.commonName}</p>}
                                    {w.growthStage && <p className="text-[10px] text-slate-400">{w.growthStage}</p>}
                                  </div>
                                  <div className="text-right shrink-0">
                                    <p className="text-xs font-bold text-emerald-700">{w.cover}% cover</p>
                                    <p className="text-[10px] text-slate-400">{Math.round((w.confidence||0)*100)}% conf.</p>
                                  </div>
                                </div>
                              ))}
                              <button onClick={() => {
                                if (!weedIdResult) return;
                                const species = weedIdResult.map(w => w.name).join(', ');
                                window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Species copied to clipboard', type: 'success' } }));
                                navigator.clipboard?.writeText(species);
                              }} className="text-xs text-emerald-700 underline">Copy to clipboard</button>
                            </div>
                          )}
                        </div>
                      )}
                      {/* Cover Detection */}
                      {(detectingCover || coverDetectResult) && (
                        <div>
                          <p className="text-xs font-bold text-slate-600 uppercase mb-2 flex items-center gap-1"><ScanLine className="w-3.5 h-3.5 text-violet-600" />{activeCategory === 'herbicide' ? 'Weed Cover Detection' : `${catConfig.primaryMetric.label} Detection`}</p>
                          {detectingCover ? (
                            <div className="flex items-center gap-2 text-xs text-slate-500"><RefreshCw className="w-3.5 h-3.5 animate-spin" />Analyzing image...</div>
                          ) : coverDetectResult && (
                            <div className="grid grid-cols-3 gap-2">
                              <div className="bg-white border rounded-lg p-2 text-center">
                                <p className="text-[10px] text-slate-500 font-semibold">Total {activeCategory === 'herbicide' ? 'Cover' : catConfig.primaryMetric.key}</p>
                                <p className="text-base font-bold text-slate-800">{coverDetectResult.cover}%</p>
                              </div>
                              <div className="bg-emerald-50 border rounded-lg p-2 text-center">
                                <p className="text-[10px] text-emerald-600 font-semibold">Green</p>
                                <p className="text-base font-bold text-emerald-700">{coverDetectResult.greenPct}%</p>
                              </div>
                              <div className="bg-amber-50 border rounded-lg p-2 text-center">
                                <p className="text-[10px] text-amber-600 font-semibold">Brown</p>
                                <p className="text-base font-bold text-amber-700">{coverDetectResult.brownPct}%</p>
                              </div>
                              <div className="col-span-3 flex items-center justify-between gap-2">
                                <span className="text-[10px] text-slate-400">Source: {coverDetectResult.source} | Confidence: {coverDetectResult.confidence}%</span>
                                <button onClick={() => setObsForm(prev => ({ ...prev, weedCover: coverDetectResult.cover }))} className="text-xs px-2 py-1 bg-violet-100 text-violet-700 rounded font-semibold hover:bg-violet-200">Use value</button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Quick weed ID input (Herbicide Only) */}
                  {activeCategory === 'herbicide' && (
                  <div className="border-2 border-dashed border-slate-200 rounded-xl p-3">
                    <p className="text-xs font-semibold text-slate-500 mb-2 flex items-center gap-1"><Leaf className="w-3.5 h-3.5" />Identify Weed from New Photo</p>
                    <input ref={weedIdInputRef} type="file" accept="image/*" className="hidden" onChange={e => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const reader = new FileReader();
                      reader.onload = ev => identifyWeedFromPhoto(ev.target.result);
                      reader.readAsDataURL(f);
                      e.target.value = '';
                    }} />
                    <button onClick={() => weedIdInputRef.current?.click()} className="flex items-center gap-2 px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
                      <Leaf className="w-3.5 h-3.5" /> Upload & Identify Weeds
                    </button>
                  </div>
                  )}
                </div>
              )}

              {/* Chart Tab */}
              {detailTab === 'chart' && (chartDataComputed ? (
                <div>
                  <h3 className="font-semibold text-slate-700 mb-3">{activeCategory === 'herbicide' ? 'Weed Cover & WCE% Timeline' : `${catConfig.primaryMetric.label} & Efficacy Timeline`}</h3>
                  <div className="bg-white border rounded-xl p-3 overflow-x-auto">
                    <div className="flex gap-4 text-xs mb-2">
                      <span className="flex items-center gap-1"><span className="inline-block w-3 h-1 bg-emerald-500 rounded" />{activeCategory === 'herbicide' ? 'Weed Cover %' : `${catConfig.primaryMetric.label} (${catConfig.primaryMetric.unit || '%'})`}</span>
                      {chartDataComputed.wcePts && <span className="flex items-center gap-1"><span className="inline-block w-3 h-1 bg-indigo-400 rounded" style={{borderTop:'2px dashed #818cf8'}} />{activeCategory === 'herbicide' ? 'WCE %' : `${catConfig.primaryMetric.key} %`}</span>}
                    </div>
                    <svg width={chartDataComputed.W} height={chartDataComputed.H} className="w-full" viewBox={`0 0 ${chartDataComputed.W} ${chartDataComputed.H}`}>
                      {[0,25,50,75,100].filter(v => v <= chartDataComputed.maxCover + 5).map(v => (
                        <g key={v}>
                          <line x1={chartDataComputed.PX} y1={chartDataComputed.cy(v)} x2={chartDataComputed.W-16} y2={chartDataComputed.cy(v)} stroke="#e2e8f0" strokeWidth="1" />
                          <text x={chartDataComputed.PX-4} y={chartDataComputed.cy(v)+4} fontSize="9" fill="#94a3b8" textAnchor="end">{v}%</text>
                        </g>
                      ))}
                      <polyline points={chartDataComputed.pts} fill="none" stroke="#10b981" strokeWidth="2.5" strokeLinejoin="round" />
                      {chartDataComputed.wcePts && <polyline points={chartDataComputed.wcePts} fill="none" stroke="#818cf8" strokeWidth="2" strokeDasharray="5,3" strokeLinejoin="round" />}
                      {chartDataComputed.chartData.map((o, i) => {
                        const yVal = Number(getObservationPrimaryValue(activeCategory, o) ?? 0);
                        return (
                        <g key={i}>
                          <circle cx={chartDataComputed.cx(o.daa)} cy={chartDataComputed.cy(yVal)} r="4" fill="#10b981" stroke="white" strokeWidth="1.5" />
                          <text x={chartDataComputed.cx(o.daa)} y={chartDataComputed.H - 8} fontSize="9" fill="#64748b" textAnchor="middle">{o.daa}</text>
                        </g>
                        );
                      })}
                      <line x1={chartDataComputed.PX} y1={chartDataComputed.PY} x2={chartDataComputed.PX} y2={chartDataComputed.H-chartDataComputed.PB} stroke="#cbd5e1" strokeWidth="1.5" />
                      <line x1={chartDataComputed.PX} y1={chartDataComputed.H-chartDataComputed.PB} x2={chartDataComputed.W-16} y2={chartDataComputed.H-chartDataComputed.PB} stroke="#cbd5e1" strokeWidth="1.5" />
                      <text x={chartDataComputed.W/2} y={chartDataComputed.H} fontSize="9" fill="#94a3b8" textAnchor="middle">Days After Application</text>
                    </svg>
                  </div>
                  <div className="mt-3 grid grid-cols-4 gap-2">
                    {(() => {
                      const firstVal = chartDataComputed.chartData[0] ? getObservationPrimaryValue(activeCategory, chartDataComputed.chartData[0]) : null;
                      const lastObs = chartDataComputed.chartData[chartDataComputed.chartData.length - 1];
                      const lastVal = lastObs ? getObservationPrimaryValue(activeCategory, lastObs) : null;
                      const chartUnit = catConfig.primaryMetric.unit || '%';
                      return [
                        [activeCategory === 'herbicide' ? 'First Cover' : `Initial ${catConfig.primaryMetric.key}`, firstVal != null ? `${firstVal}${chartUnit}` : '—', 'bg-blue-50 text-blue-700'],
                        [activeCategory === 'herbicide' ? 'Last Cover' : `Final ${catConfig.primaryMetric.key}`, lastVal != null ? `${lastVal}${chartUnit}` : '—', 'bg-emerald-50 text-emerald-700'],
                        [`Final ${activeCategory === 'herbicide' ? 'WCE' : catConfig.primaryMetric.key}`, chartDataComputed.lastWce !== null ? `${chartDataComputed.lastWce}%` : '—', 'bg-indigo-50 text-indigo-700'],
                        ['Observations', chartDataComputed.chartData.length, 'bg-slate-50 text-slate-700']
                      ];
                    })().map(([l,v,cls]) => (
                      <div key={l} className={`rounded-lg p-2 text-center ${cls}`}><p className="text-xs font-bold opacity-70">{l}</p><p className="text-lg font-bold">{v}</p></div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="text-center py-12 text-slate-400">
                  <TrendingDown className="w-10 h-10 mx-auto mb-3 opacity-30" />
                  <p>No observation data to chart</p>
                </div>
              ))}

              {/* Statistics Tab */}
              {detailTab === 'statistics' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-slate-700">Trial Statistics</h3>
                    <button onClick={calcStats} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
                      <RefreshCw className="w-3.5 h-3.5" /> Calculate Statistics
                    </button>
                  </div>
                  {!statsData.hasStats ? (
                    <div className="text-center py-12 text-slate-400 border-2 border-dashed rounded-xl">
                      <BarChart3 className="w-10 h-10 mx-auto mb-3 opacity-30" />
                      <p>No statistical data yet</p>
                      <p className="text-xs mt-1">Click Calculate Statistics to compute {catConfig.primaryMetric.key} and ANOVA from observations</p>
                    </div>
                  ) : (
                    <div className="space-y-5">
                      {statsData.stats?.wce && statsData.stats.wce.length > 0 && (
                        <div>
                          <h4 className="text-sm font-bold text-slate-700 mb-2">{catConfig.primaryMetric.label} — Per Observation</h4>
                          <div className="overflow-x-auto rounded-xl border">
                            <table className="min-w-full text-xs divide-y divide-slate-200">
                              <thead className="bg-slate-50"><tr>{['DAA', catConfig.targetLabel || 'Target', 'Value', `${catConfig.primaryMetric.key} (${catConfig.primaryMetric.unit || '%'})`, 'Rating'].map(h => <th key={h} className="px-3 py-2 text-left font-semibold text-slate-500 uppercase text-[10px]">{h}</th>)}</tr></thead>
                              <tbody className="divide-y divide-slate-100 bg-white">
                                {statsData.stats.wce.map((w, i) => {
                                  const ratingStyle = 
                                    w.controlRating === 'Baseline' ? 'text-slate-400' :
                                    w.controlRating === 'Excellent' || w.controlRating === 'Good' ? 'text-emerald-600 font-bold' :
                                    w.controlRating === 'Fair' ? 'text-amber-600 font-bold' : 'text-rose-600 font-bold';
                                  
                                  return (
                                    <tr key={i} className={w.controlRating === 'Baseline' ? 'bg-slate-50' : ''}>
                                      <td className="px-3 py-2 font-bold text-slate-600">{w.daa ?? 0}</td>
                                      <td className="px-3 py-2 font-medium text-slate-700 truncate max-w-[100px]">{w.species}</td>
                                      <td className="px-3 py-2 text-slate-500">{w.finalCover}%</td>
                                      <td className={`px-3 py-2 ${ratingStyle}`}>
                                        {w.wce !== null ? `${w.wce.toFixed(1)}%` : '—'}
                                      </td>
                                      <td className="px-3 py-2">
                                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                          w.controlRating === 'Baseline' ? 'bg-slate-200 text-slate-600' : 
                                          w.controlRating === 'Excellent' ? 'bg-emerald-100 text-emerald-800' : 
                                          w.controlRating === 'Good' ? 'bg-blue-100 text-blue-800' : 
                                          w.controlRating === 'Fair' ? 'bg-amber-100 text-amber-800' : 
                                          'bg-rose-100 text-rose-800'
                                        }`}>
                                          {w.controlRating}
                                        </span>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                      {statsData.stats?.anovaResults?.isDescriptiveOnly ? (
                        <div>
                          <h4 className="text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">Descriptive Statistics <span className="text-[10px] font-normal text-slate-400">Computed: {formatDateTime(statsData.stats.calculatedAt)}</span></h4>
                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                            <div className="bg-slate-50 rounded-lg p-3 text-xs border border-slate-100">
                              <span className="font-semibold text-slate-500 block mb-0.5">Observations (N)</span>
                              <span className="text-sm font-bold text-slate-700">{statsData.stats.anovaResults.n}</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-3 text-xs border border-slate-100">
                              <span className="font-semibold text-slate-500 block mb-0.5">Mean Efficacy</span>
                              <span className="text-sm font-bold text-slate-700">{statsData.stats.anovaResults.mean}%</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-3 text-xs border border-slate-100">
                              <span className="font-semibold text-slate-500 block mb-0.5">Std Deviation (SD)</span>
                              <span className="text-sm font-bold text-slate-700">{statsData.stats.anovaResults.stdDev}</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-3 text-xs border border-slate-100">
                              <span className="font-semibold text-slate-500 block mb-0.5">Coeff of Var (CV)</span>
                              <span className="text-sm font-bold text-slate-700">{statsData.stats.anovaResults.cv}%</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-3 text-xs border border-slate-100">
                              <span className="font-semibold text-slate-500 block mb-0.5">Range (Min - Max)</span>
                              <span className="text-sm font-bold text-slate-700">{statsData.stats.anovaResults.min}% - {statsData.stats.anovaResults.max}%</span>
                            </div>
                          </div>
                          <div className="mt-3 p-3 bg-blue-50 text-blue-800 rounded-xl text-xs border border-blue-100">
                            {statsData.stats.anovaResults.designWarning ? (
                              <span>⚠️ {statsData.stats.anovaResults.message}</span>
                            ) : (
                              <span>ℹ️ This is a single-replicate trial. Descriptive statistics summarize trends over time (DAA timepoints). Replicated ANOVA/Tukey significance testing is only scientifically valid when grouping multiple trials at the Project level.</span>
                            )}
                          </div>
                        </div>
                      ) : statsData.stats?.anovaResults?.anovaTable && (
                        <div>
                          <h4 className="text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">ANOVA Results <span className="text-[10px] font-normal text-slate-400">Computed: {formatDateTime(statsData.stats.calculatedAt)}</span></h4>
                          <div className="overflow-x-auto rounded-xl border">
                            <table className="min-w-full text-xs divide-y divide-slate-200">
                              <thead className="bg-slate-50"><tr>{['Source','DF','SS','MS','F','P > F','Sig'].map(h => <th key={h} className="px-3 py-2 text-left font-semibold text-slate-500 uppercase text-[10px]">{h}</th>)}</tr></thead>
                              <tbody className="divide-y divide-slate-100 bg-white">
                                {[statsData.stats.anovaResults.anovaTable.treatment, statsData.stats.anovaResults.anovaTable.block, statsData.stats.anovaResults.anovaTable.error, statsData.stats.anovaResults.anovaTable.total].filter(Boolean).map((row, i) => (
                                  <tr key={i}>
                                    <td className="px-3 py-2 font-medium text-slate-700">{row.source}</td>
                                    <td className="px-3 py-2 text-slate-500">{row.df}</td>
                                    <td className="px-3 py-2 text-slate-500">{Number.isFinite(row.ss) ? row.ss.toFixed(2) : ''}</td>
                                    <td className="px-3 py-2 text-slate-500">{Number.isFinite(row.ms) ? row.ms.toFixed(2) : ''}</td>
                                    <td className="px-3 py-2 text-slate-500">{Number.isFinite(row.f) ? row.f.toFixed(2) : '—'}</td>
                                    <td className="px-3 py-2 text-slate-500">{Number.isFinite(row.p) ? row.p.toFixed(4) : '—'}</td>
                                    <td className="px-3 py-2 font-bold text-slate-700">{row.sig || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="bg-slate-50 rounded-lg p-2 text-xs">
                              <span className="font-semibold text-slate-500 block">CV:</span>
                              <span className="font-bold text-slate-700">{Number.isFinite(statsData.stats.anovaResults.diagnostics?.cv) ? statsData.stats.anovaResults.diagnostics.cv.toFixed(2) : '—'}%</span>
                              {Number.isFinite(statsData.stats.anovaResults.diagnostics?.cv) && <span className={`ml-1 text-[10px] font-semibold ${ statsData.stats.anovaResults.diagnostics.cv <= 10 ? 'text-emerald-600' : statsData.stats.anovaResults.diagnostics.cv <= 20 ? 'text-blue-600' : statsData.stats.anovaResults.diagnostics.cv <= 30 ? 'text-amber-600' : 'text-red-600' }`}>({interpretCV(statsData.stats.anovaResults.diagnostics.cv)})</span>}
                            </div>
                            <div className="bg-slate-50 rounded-lg p-2 text-xs">
                              <span className="font-semibold text-slate-500 block">R²:</span>
                              <span className="font-bold text-slate-700">{Number.isFinite(statsData.stats.anovaResults.diagnostics?.r_squared) ? statsData.stats.anovaResults.diagnostics.r_squared.toFixed(4) : '—'}</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-2 text-xs">
                              <span className="font-semibold text-slate-500 block">Trial SEM:</span>
                              <span className="font-bold text-slate-700">{Number.isFinite(statsData.stats.anovaResults.diagnostics?.sem) ? statsData.stats.anovaResults.diagnostics.sem.toFixed(4) : '—'}</span>
                            </div>
                            <div className="bg-slate-50 rounded-lg p-2 text-xs">
                              <span className="font-semibold text-slate-500 block">LSD (p=0.05):</span>
                              <span className="font-bold text-slate-700">{Number.isFinite(statsData.stats.anovaResults.diagnostics?.lsd) ? statsData.stats.anovaResults.diagnostics.lsd.toFixed(4) : '—'}</span>
                            </div>
                          </div>
                        </div>
                      )}
                      {statsData.stats?.lsdResults?.groupings && (
                        <div>
                          <h4 className="text-sm font-bold text-slate-700 mb-2">Fisher's LSD Groupings</h4>
                          <p className="text-xs text-slate-400 mb-2">Alpha = {statsData.stats.lsdResults.alpha}, LSD = {Number.isFinite(statsData.stats.lsdResults.lsd) ? statsData.stats.lsdResults.lsd.toFixed(2) : '—'}</p>
                          <div className="overflow-x-auto rounded-xl border">
                            <table className="min-w-full text-xs divide-y divide-slate-200">
                              <thead className="bg-slate-50"><tr>{['Treatment','Mean WCE','Group'].map(h => <th key={h} className="px-3 py-2 text-left font-semibold text-slate-500 uppercase text-[10px]">{h}</th>)}</tr></thead>
                              <tbody className="divide-y divide-slate-100 bg-white">
                                {statsData.stats.lsdResults.groupings.map((g, i) => (
                                  <tr key={i}>
                                    <td className="px-3 py-2 font-medium text-slate-700">{g.name}</td>
                                    <td className="px-3 py-2 text-slate-500">{Number.isFinite(g.mean) ? g.mean.toFixed(2) : '—'}%</td>
                                    <td className="px-3 py-2 font-bold text-blue-700">{g.grouping || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* QR Code Tab */}
              {detailTab === 'qr' && (() => {
                const liveUrl = buildPrintableTrialUrl(detailTrial);
                const fmtDate = (d) => formatDate(d);
                return (
                <div className="flex flex-col items-center gap-4 w-full">
                  {/* Mode picker */}
                  <div className="flex w-full rounded-xl overflow-hidden border border-slate-200">
                    {['offline','online'].map(m => (
                      <button key={m}
                        onClick={() => { setQrMode(m); setQrGenerated(false); }}
                        className={`flex-1 py-2 text-sm font-semibold capitalize transition-colors ${
                          qrMode === m ? 'bg-emerald-600 text-white' : 'bg-white text-slate-500 hover:bg-slate-50'
                        }`}>
                        {m === 'offline' ? '📦 Offline QR' : '🌐 Online / Live QR'}
                      </button>
                    ))}
                  </div>

                  {/* Canvas */}
                  <div className="bg-white border-2 border-slate-200 rounded-2xl p-4 shadow-sm">
                    <canvas ref={qrCanvasRef} className="block" />
                    {!qrGenerated && (
                      <div className="w-[220px] h-[220px] flex items-center justify-center text-slate-300 text-xs">
                        Click Generate to create QR
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex gap-3">
                    <button onClick={() => generateQR(detailTrial, qrMode)}
                      className="flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white rounded-lg text-sm font-semibold hover:bg-emerald-700">
                      <QrCode className="w-4 h-4" /> Generate QR
                    </button>
                    {qrGenerated && canDownload && (
                      <button onClick={downloadQR}
                        className="flex items-center gap-2 px-4 py-2 bg-slate-100 text-slate-700 rounded-lg text-sm font-semibold hover:bg-slate-200">
                        <Download className="w-4 h-4" /> Download PNG
                      </button>
                    )}
                  </div>

                  {/* Info panel */}
                  {qrMode === 'offline' ? (
                    <div className="w-full bg-slate-50 rounded-xl p-4 text-xs text-slate-600 border space-y-1">
                      <p className="font-bold text-slate-700 mb-2">📦 Offline QR — encoded data:</p>
                      <p><span className="font-semibold text-slate-500">Trial ID:</span> <span className="font-mono">{detailTrial?.ID}</span></p>
                      <p><span className="font-semibold text-slate-500">Product:</span> {detailTrial?.FormulationName}</p>
                      <p><span className="font-semibold text-slate-500">Date:</span> {fmtDate(detailTrial?.Date)}</p>
                      <p><span className="font-semibold text-slate-500">Dosage:</span> {detailTrial?.Dosage || '—'}</p>
                      <p><span className="font-semibold text-slate-500">Location:</span> {detailTrial?.Location || '—'}</p>
                      <p><span className="font-semibold text-slate-500">{catConfig.targetLabel}:</span> {detailTrial?.[catConfig.targetField] || detailTrial?.WeedSpecies || '—'}</p>
                      <p><span className="font-semibold text-slate-500">Replication:</span> {detailTrial?.Replication || '—'}</p>
                      <p className="mt-2 text-slate-400">Works without internet. Scan with Plot Scanner to open this trial.</p>
                    </div>
                  ) : (() => {
                    const LIVE_FIELDS = [
                      { key: 'showFormulationName', label: 'Product Name' },
                      { key: 'showInvestigator', label: 'Investigator' },
                      { key: 'showDate', label: 'Application Date' },
                      { key: 'showDosage', label: 'Dosage' },
                      { key: 'showLocation', label: 'Location' },
                      { key: 'showWeedSpecies', label: `Target ${activeCategory === 'herbicide' ? 'Weeds' : catConfig.targetLabel}s` },
                      { key: 'showResult', label: 'Result' },
                      { key: 'showWeather', label: 'Weather' },
                      { key: 'showIngredients', label: 'Ingredients' },
                      { key: 'showConclusion', label: 'Conclusion & Notes' },
                      { key: 'showPhotos', label: 'Field Photos' },
                      { key: 'showObservations', label: 'Observations / Efficacy' },
                      { key: 'showAISummary', label: 'AI Narrative' },
                      { key: 'showReplication', label: 'Replication' },
                    ];
                    const defaultOn = {
                      showFormulationName: true,
                      showInvestigator: true,
                      showDate: true,
                      showDosage: true,
                      showLocation: true,
                      showWeedSpecies: true,
                      showResult: true,
                      showWeather: true,
                      showIngredients: false,
                      showConclusion: true,
                      showPhotos: true,
                      showObservations: false,
                      showAISummary: false,
                      showReplication: false,
                    };
                    const globalOnlineRaw = state.settings?.qrOnlineFields;
                    const globalOnlineDefaults = Array.isArray(globalOnlineRaw)
                      ? {
                          ...defaultOn,
                          showFormulationName: globalOnlineRaw.includes('FormulationName'),
                          showInvestigator: globalOnlineRaw.includes('InvestigatorName'),
                          showDate: globalOnlineRaw.includes('Date'),
                          showDosage: globalOnlineRaw.includes('Dosage'),
                          showLocation: globalOnlineRaw.includes('Location'),
                          showWeedSpecies: globalOnlineRaw.includes('WeedSpecies'),
                          showResult: globalOnlineRaw.includes('Result'),
                          showWeather: globalOnlineRaw.includes('Weather'),
                          showConclusion: globalOnlineRaw.includes('Conclusion'),
                          showPhotos: globalOnlineRaw.includes('Photos'),
                        }
                      : (globalOnlineRaw && typeof globalOnlineRaw === 'object'
                        ? { ...defaultOn, ...globalOnlineRaw }
                        : defaultOn);
                    const rawLiveSettings = safeJsonParse(detailTrial?.LiveQRSettings, {});
                    const liveSettings = {
                      ...globalOnlineDefaults,
                      ...rawLiveSettings,
                      ...(Object.prototype.hasOwnProperty.call(rawLiveSettings, 'showInvestigatorName')
                        ? { showInvestigator: rawLiveSettings.showInvestigatorName }
                        : {}),
                    };

                    const handleToggleLiveField = async (fieldKey) => {
                      const updated = { ...liveSettings, [fieldKey]: !liveSettings[fieldKey] };
                      const updatedTrial = { ...detailTrial, LiveQRSettings: JSON.stringify(updated) };
                      // Optimistic UI update
                      updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
                      setActiveTrial(updatedTrial);
                      try {
                        await updateTrial({ ID: updatedTrial.ID, LiveQRSettings: updatedTrial.LiveQRSettings }, getAppState);
                        await syncTrialToQrScript({ ID: updatedTrial.ID, LiveQRSettings: updatedTrial.LiveQRSettings });
                      } catch (e) {
                        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Could not save: ' + e.message, type: 'error' } }));
                      }
                    };

                    return (
                      <div className="w-full space-y-3">
                        <div className="bg-blue-50 rounded-xl p-4 text-xs text-blue-800 border border-blue-200 space-y-2">
                          <p className="font-bold text-blue-700 mb-1">🌐 Online / Live QR — links to:</p>
                          <p className="font-mono break-all text-blue-600 bg-blue-100 rounded p-2">{liveUrl}</p>
                          <p>Anyone with this QR can view live trial data directly from Firebase — no login required.</p>
                        </div>
                        <div className="w-full bg-white rounded-xl border border-slate-200 p-4">
                          <p className="text-xs font-bold text-slate-700 mb-3 flex items-center gap-1.5">
                            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                            Control what visitors see — changes save instantly to Firebase
                          </p>
                          <div className="grid grid-cols-2 gap-2">
                            {LIVE_FIELDS.map(({ key, label }) => (
                              <label key={key} className="flex items-center gap-2 cursor-pointer select-none">
                                <div
                                  onClick={() => handleToggleLiveField(key)}
                                  className={`relative w-8 h-4 rounded-full transition-colors shrink-0 ${
                                    liveSettings[key] ? 'bg-emerald-500' : 'bg-slate-300'
                                  }`}
                                >
                                  <span className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow transition-transform ${
                                    liveSettings[key] ? 'translate-x-4' : 'translate-x-0'
                                  }`} />
                                </div>
                                <span className={`text-xs ${liveSettings[key] ? 'text-slate-700 font-semibold' : 'text-slate-400 line-through'}`}>
                                  {label}
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
                );
              })()}

              {/* AI Summary Tab */}
              {detailTab === 'ai' && (() => {
                const savedAi = safeJsonParse(detailTrial?.AISummariesJSON, {});
                const currentObsCount = validateEfficacyData(safeJsonParse(detailTrial?.EfficacyDataJSON, []), detailTrial?.Category || activeCategory).length;
                const isStale = savedAi.narrative && savedAi.narrativeObsCount != null && currentObsCount > savedAi.narrativeObsCount;
                return (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold text-slate-700 flex items-center gap-2"><BrainCircuit className="w-4 h-4 text-violet-500" /> AI Trial Narrative</h3>
                      <div className="flex items-center gap-2">
                        {aiSummary && !isEditingAiSummary && (
                          <button
                            onClick={() => {
                              setEditedAiSummary(aiSummary);
                              setIsEditingAiSummary(true);
                            }}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 bg-white rounded-lg hover:bg-slate-50 transition"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </button>
                        )}
                        <button onClick={generateAiSummary} disabled={aiLoading}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-violet-600 text-white rounded-lg hover:bg-violet-700 disabled:opacity-50">
                          {aiLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                          {aiLoading ? 'Generating...' : (savedAi.narrative ? 'Regenerate' : 'Generate Summary')}
                        </button>
                      </div>
                    </div>
                    {isStale && (
                      <div className="flex items-start gap-2 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2 text-xs text-amber-800">
                        <span className="mt-0.5">⚠</span>
                        <span><strong>{currentObsCount - (savedAi.narrativeObsCount ?? 0)} new observation{currentObsCount - (savedAi.narrativeObsCount ?? 0) !== 1 ? 's' : ''} added</strong> since this narrative was generated. Click <strong>Regenerate</strong> to update before exporting.</span>
                      </div>
                    )}
                    {savedAi.anomalies && savedAi.anomalies.trim() !== '' && savedAi.anomalies.toLowerCase().trim() !== 'none' && (
                      <div className="flex items-start gap-2 bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-800">
                        <span className="mt-0.5">⚠</span>
                        <div>
                          <strong className="block mb-1">Detected Observation Anomalies (Excluded from Official Report):</strong>
                          <span className="whitespace-pre-wrap">{savedAi.anomalies}</span>
                        </div>
                      </div>
                    )}
                    {isEditingAiSummary ? (
                      <div className="space-y-3">
                        <textarea
                          value={editedAiSummary}
                          onChange={(e) => setEditedAiSummary(e.target.value)}
                          rows={15}
                          className="w-full p-4 border border-violet-200 rounded-xl text-sm text-slate-700 leading-relaxed font-mono focus:ring-2 focus:ring-violet-400 focus:border-transparent outline-none resize-y"
                          placeholder="Type or edit the AI trial narrative..."
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => setIsEditingAiSummary(false)}
                            className="px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 bg-white rounded-lg hover:bg-slate-50 transition"
                          >
                            Cancel
                          </button>
                          <button
                            onClick={handleSaveEditedAiSummary}
                            className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition"
                          >
                            Save Changes
                          </button>
                        </div>
                      </div>
                    ) : aiSummary ? (
                      <div className="bg-violet-50 border border-violet-200 rounded-xl p-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                        {aiSummary}
                        {savedAi.narrativeGeneratedAt && (
                          <p className="mt-3 pt-2 border-t border-violet-200 text-[11px] text-violet-400">
                            Generated {new Date(savedAi.narrativeGeneratedAt).toLocaleString()} · based on {savedAi.narrativeObsCount} observation{savedAi.narrativeObsCount !== 1 ? 's' : ''}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="text-center py-10 text-slate-400 border-2 border-dashed rounded-xl">
                        <BrainCircuit className="w-10 h-10 mx-auto mb-3 opacity-30" />
                        <p>No AI summary yet</p>
                        <p className="text-xs mt-1">Click Generate Summary to create an AI narrative for this trial</p>
                        {!state.settings?.apiKeys?.[0] && (
                          <p className="text-xs mt-2 text-amber-500 font-medium">⚠ Add a Gemini API key in Settings first</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Export Tab */}
              {detailTab === 'export' && (
                <div className="space-y-3">
                  <h3 className="font-semibold text-slate-700 flex items-center gap-2"><FileDown className="w-4 h-4 text-slate-500" /> Export Options</h3>

                  {/* Miklens Bio Institutional Dossier (15-Page Regulatory Protocol) */}
                  <div className="bg-gradient-to-br from-emerald-950 via-slate-900 to-teal-950 rounded-2xl border border-emerald-500/40 p-4 shadow-sm text-white">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-400 shrink-0">
                          <ShieldCheck className="w-4 h-4" />
                        </div>
                        <div>
                          <span className="text-[9px] font-extrabold uppercase tracking-wider text-emerald-400 bg-emerald-950 px-1.5 py-0.5 rounded border border-emerald-500/30">
                            Miklens Bio Regulatory R&amp;D Standard
                          </span>
                          <h4 className="text-sm font-bold text-white mt-0.5">
                            Institutional Bio-Efficacy &amp; Phytotoxicity Dossier
                          </h4>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono font-bold text-emerald-400 bg-emerald-900/60 px-2 py-0.5 rounded border border-emerald-500/30 shrink-0">
                        15-Page Protocol
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 mb-3 leading-relaxed">
                      Complete corporate regulatory evaluation: Botanical weed flora, 5-quadrat sampling counts (Q1 to Q5), mortality % at 7 DAT, density progression, destructive dry biomass (g/m²), 0–10 crop phytotoxicity scale, and two-tier institutional sign-offs.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => handleExportInstitutionalDossier(detailTrial, 'pdf')}
                        className="py-2 px-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition shadow-sm active:scale-95"
                      >
                        <Download className="w-3.5 h-3.5" /> PDF Dossier (15p)
                      </button>
                      <button
                        onClick={() => handleExportInstitutionalDossier(detailTrial, 'docx')}
                        className="py-2 px-3 bg-white/10 hover:bg-white/20 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition border border-white/20 active:scale-95"
                      >
                        <FileText className="w-3.5 h-3.5" /> Word (DOCX)
                      </button>
                    </div>
                  </div>

                  {/* ── PDF REPORTS ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">PDF Reports</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportPdf(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-red-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">PDF (Ingredients)</p><p className="text-[10px] text-slate-500">With formulation ingredients</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportPdfNoIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-red-500 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">PDF (No Ing.)</p><p className="text-[10px] text-slate-500">Without ingredients list</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportPdfWeedsIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-rose-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">{activeCategory === 'herbicide' ? 'PDF (Weeds + Ing.)' : `PDF (${catConfig.targetLabel}s + Ing.)`}</p><p className="text-[10px] text-slate-500">{activeCategory === 'herbicide' ? 'Weed ID + ingredients' : `${catConfig.targetLabel} ID + ingredients`}</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportPdfWeeds(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-rose-500 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">{activeCategory === 'herbicide' ? 'PDF (Weeds)' : `PDF (${catConfig.targetLabel}s)`}</p><p className="text-[10px] text-slate-500">{activeCategory === 'herbicide' ? 'Weed ID section only' : `${catConfig.targetLabel} ID section only`}</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportFullNoIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-red-700 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Full Report (No Ing.)</p><p className="text-[10px] text-slate-500">Full + timeline, no ingredients</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportFullIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 text-left transition">
                      <FileDown className="w-4 h-4 text-red-800 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Full Report (w/ Ing.)</p><p className="text-[10px] text-slate-500">Full + timeline + ingredients</p></div>
                    </button>
                  </div>

                  {/* ── SCIENTIFIC PDF ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Scientific PDF</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportSciPdf(detailTrial))} className="flex items-center gap-2 p-2.5 bg-indigo-50 hover:bg-indigo-100 rounded-xl border border-indigo-200 text-left transition">
                      <ScanLine className="w-4 h-4 text-indigo-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Scientific Report (No Ing.)</p><p className="text-[10px] text-slate-500">AI narrative, ANOVA, WCE</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportSciPdfIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-indigo-50 hover:bg-indigo-100 rounded-xl border border-indigo-200 text-left transition">
                      <ScanLine className="w-4 h-4 text-indigo-700 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Scientific Report (w/ Ing.)</p><p className="text-[10px] text-slate-500">AI + ANOVA + ingredients</p></div>
                    </button>
                  </div>

                  {/* ── WORD DOC ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Word Document (.docx)</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportDocNoIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-sky-50 hover:bg-sky-100 rounded-xl border border-sky-200 text-left transition">
                      <FileText className="w-4 h-4 text-sky-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">DOC (No Ing.)</p><p className="text-[10px] text-slate-500">Word doc, no ingredients</p></div>
                    </button>
                    <button onClick={() => triggerExportWithCustomisation(() => handleExportDocIng(detailTrial))} className="flex items-center gap-2 p-2.5 bg-sky-50 hover:bg-sky-100 rounded-xl border border-sky-200 text-left transition">
                      <FileText className="w-4 h-4 text-sky-700 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">DOC (w/ Ing.)</p><p className="text-[10px] text-slate-500">Word doc with ingredients</p></div>
                    </button>
                  </div>

                  {/* ── ADVANCED REPORT ── */}
                  {activeCategory !== 'herbicide' && (
                    <div className="mb-3">
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1 mb-2">Advanced Reports</p>
                      <button onClick={() => triggerExportWithCustomisation(() => handleExportAdvancedExcel(detailTrial))} className="w-full flex items-center gap-2 p-2.5 bg-amber-50 hover:bg-amber-100 rounded-xl border border-amber-200 text-left transition">
                        <FileSpreadsheet className="w-4 h-4 text-amber-600 shrink-0" />
                        <div><p className="text-xs font-semibold text-slate-800 font-bold">Export Advanced Excel (11-Sheet)</p><p className="text-[10px] text-slate-500">TOK2322C standard workbook with formulas, ANOVA, charts, weather, photos</p></div>
                      </button>
                    </div>
                  )}

                  {/* ── PRESENTATION ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Presentation</p>
                  <button onClick={() => triggerExportWithCustomisation(() => handleExportPpt(detailTrial))} className="w-full flex items-center gap-2 p-2.5 bg-orange-50 hover:bg-orange-100 rounded-xl border border-orange-200 text-left transition">
                    <MonitorPlay className="w-4 h-4 text-orange-600 shrink-0" />
                    <div><p className="text-xs font-semibold text-slate-800">Export PPT (.pptx)</p><p className="text-[10px] text-slate-500">Slide deck: title, details, WCE table, timeline, photos, conclusion</p></div>
                  </button>

                  {/* ── FIELD REPORTS ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Field Reports</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => exportHtmlSlide(detailTrial)} className="flex items-center gap-2 p-2.5 bg-blue-50 hover:bg-blue-100 rounded-xl border border-blue-200 text-left transition">
                      <Archive className="w-4 h-4 text-blue-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">HTML Report</p><p className="text-[10px] text-slate-500">Printable standalone page</p></div>
                    </button>
                    <button onClick={() => exportTxtReport(detailTrial)} className="flex items-center gap-2 p-2.5 bg-slate-50 hover:bg-slate-100 rounded-xl border text-left transition">
                      <FileCode className="w-4 h-4 text-slate-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Field Report (.txt)</p><p className="text-[10px] text-slate-500">Plain text, all details</p></div>
                    </button>
                  </div>

                  {/* ── DATA EXPORTS ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Data Exports</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => exportCsv(detailTrial)} className="flex items-center gap-2 p-2.5 bg-emerald-50 hover:bg-emerald-100 rounded-xl border border-emerald-200 text-left transition">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Observations CSV</p><p className="text-[10px] text-slate-500">All observations + species</p></div>
                    </button>
                    <button onClick={() => exportJson(detailTrial)} className="flex items-center gap-2 p-2.5 bg-violet-50 hover:bg-violet-100 rounded-xl border border-violet-200 text-left transition">
                      <FileDown className="w-4 h-4 text-violet-600 shrink-0" />
                      <div><p className="text-xs font-semibold text-slate-800">Raw JSON</p><p className="text-[10px] text-slate-500">Full trial record</p></div>
                    </button>
                  </div>

                  {/* ── SHARE ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">Share</p>
                  <button onClick={() => shareTrial(detailTrial)} className="w-full flex items-center gap-2 p-2.5 bg-sky-50 hover:bg-sky-100 rounded-xl border border-sky-200 text-left transition">
                    <Share2 className="w-4 h-4 text-sky-600 shrink-0" />
                    <div><p className="text-xs font-semibold text-slate-800">Share / Copy Summary</p><p className="text-[10px] text-slate-500">Copy to clipboard or share via device</p></div>
                  </button>

                  {/* ── AI ── */}
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider pt-1">AI Analysis</p>
                  <button onClick={() => handleAiSingleGenerate(detailTrial)} disabled={aiGenRunning} className="w-full flex items-center gap-2 p-2.5 bg-violet-50 hover:bg-violet-100 rounded-xl border border-violet-200 text-left transition disabled:opacity-50">
                    <div className="shrink-0">{aiGenRunning ? <RefreshCw className="w-4 h-4 text-violet-600 animate-spin" /> : <BrainCircuit className="w-4 h-4 text-violet-600" />}</div>
                    <div><p className="text-xs font-semibold text-slate-800">{aiGenRunning ? 'Generating...' : 'Generate AI Efficacy Report'}</p><p className="text-[10px] text-slate-500">Saves to AI Summary tab</p></div>
                  </button>

                  {/* ── BULK ── */}
                  <hr className="border-slate-200 my-1" />
                  <button onClick={exportAllCsv} className="w-full flex items-center gap-2 p-2.5 bg-white hover:bg-slate-50 rounded-xl border text-left transition">
                    <FileSpreadsheet className="w-4 h-4 text-slate-500 shrink-0" />
                    <div><p className="text-xs font-semibold text-slate-800">Export ALL Trials (CSV)</p><p className="text-[10px] text-slate-500">{trials.length} trials — full summary</p></div>
                  </button>
                </div>
              )}

              {/* Harvest & Yield Tab */}
              {detailTab === 'harvest' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap justify-between items-center bg-slate-50 p-4 rounded-xl border border-slate-100 gap-3">
                    <div>
                      <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                        <Leaf className="w-4 h-4 text-emerald-600" /> Multi-Harvest & Sequential Yield Log
                      </h4>
                      <p className="text-xs text-slate-500">Record sequential harvest pickings, fruit counts, marketable/cull weights, moisture %, Brix & photos.</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {(harvestForm.pickings || []).length > 0 && (
                        <button
                          type="button"
                          onClick={() => exportHarvestCSV(harvestForm.pickings, detailTrial?.TrialID || detailTrial?.TrialName || 'trial')}
                          className="flex items-center gap-1.5 text-xs bg-white hover:bg-slate-100 text-slate-700 px-3 py-1.5 rounded-lg font-bold transition border border-slate-200 shadow-sm"
                        >
                          <Download className="w-3.5 h-3.5 text-slate-500" /> Export CSV
                        </button>
                      )}
                      {!isViewer && (
                        <button
                          onClick={() => handleOpenPickingModal(null)}
                          className="flex items-center gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg font-bold transition shadow-sm"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add Harvest / Picking
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Calculations card */}
                  {(() => {
                    const totalWeight = (parseFloat(harvestForm.actualMarketableWeight || 0) + parseFloat(harvestForm.actualUnmarketableWeight || 0));
                    const avgFruitWeight = harvestForm.actualFruitCount > 0 ? (totalWeight / harvestForm.actualFruitCount).toFixed(1) : '—';
                    const marketableRatio = totalWeight > 0 ? ((parseFloat(harvestForm.actualMarketableWeight || 0) / totalWeight) * 100).toFixed(1) : '—';
                    const pickingsCount = (harvestForm.pickings || []).length;
                    const unit = harvestForm.yieldUnit || 'g/plant';
                    const plotArea = parseFloat(harvestForm.plotAreaM2 || detailTrial?.PlotSize || 0);
                    let extrapolatedYield = null;
                    if (plotArea > 0 && totalWeight > 0) {
                      if (unit === 'kg/plot') {
                        extrapolatedYield = ((totalWeight / plotArea) * 10).toFixed(2) + ' t/ha';
                      } else if (unit === 'g/plant') {
                        // Assume ~40,000 plants/ha standard estimate
                        extrapolatedYield = ((totalWeight * 40000) / 1000000).toFixed(2) + ' t/ha (est.)';
                      }
                    }

                    return (
                      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 bg-emerald-50/50 p-4 rounded-xl border border-emerald-100">
                        <div className="text-center">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">Pickings Recorded</p>
                          <p className="text-lg font-black text-emerald-800">{pickingsCount > 0 ? `${pickingsCount} ${pickingsCount === 1 ? 'Picking' : 'Pickings'}` : '—'}</p>
                        </div>
                        <div className="text-center md:border-l border-slate-200">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">Cumul. Marketable</p>
                          <p className="text-lg font-black text-emerald-700">{harvestForm.actualMarketableWeight ? `${harvestForm.actualMarketableWeight} ${unit}` : '—'}</p>
                        </div>
                        <div className="text-center md:border-l border-slate-200">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">Total Yield</p>
                          <p className="text-lg font-black text-slate-900">{totalWeight ? `${totalWeight} ${unit}` : '—'}</p>
                        </div>
                        <div className="text-center md:border-l border-slate-200">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">Marketable %</p>
                          <p className="text-lg font-black text-emerald-700">{marketableRatio !== '—' ? `${marketableRatio}%` : '—'}</p>
                        </div>
                        <div className="text-center md:border-l border-slate-200 col-span-2 md:col-span-1">
                          <p className="text-[10px] font-bold text-slate-500 uppercase">Extrapolated Yield</p>
                          <p className="text-lg font-black text-indigo-700">{extrapolatedYield || (unit.includes('/ha') ? `${totalWeight} ${unit}` : '—')}</p>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Sequential Pickings List */}
                  <div className="space-y-3">
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <h5 className="text-xs font-bold uppercase tracking-wider text-slate-700">Harvest Pickings Timeline</h5>
                        <span className="text-[10px] font-extrabold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                          {(harvestForm.pickings || []).length}
                        </span>
                      </div>
                    </div>

                    {(!harvestForm.pickings || harvestForm.pickings.length === 0) ? (
                      <div className="text-center py-8 bg-white rounded-xl border border-dashed border-slate-200">
                        <Clock className="w-7 h-7 text-slate-300 mx-auto mb-1.5" />
                        <p className="text-xs font-semibold text-slate-500">No multi-harvest pickings logged yet</p>
                        {!isViewer && (
                          <button
                            onClick={() => handleOpenPickingModal(null)}
                            className="mt-2 text-xs text-emerald-600 font-bold hover:underline"
                          >
                            + Record 1st Harvest / Picking →
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {harvestForm.pickings.map((p, pIdx) => {
                          const pUnit = p.yieldUnit || harvestForm.yieldUnit || 'g/plant';
                          const pTotal = (parseFloat(p.actualMarketableWeight || 0) + parseFloat(p.actualUnmarketableWeight || 0));
                          const pRatio = pTotal > 0 ? ((parseFloat(p.actualMarketableWeight || 0) / pTotal) * 100).toFixed(1) : null;
                          return (
                            <div key={p.id || pIdx} className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm hover:border-emerald-200 transition">
                              <div className="flex flex-wrap justify-between items-start gap-2 mb-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="bg-emerald-100 text-emerald-800 text-xs font-black px-2.5 py-0.5 rounded-md">
                                    Picking #{p.pickingNumber || (pIdx + 1)}
                                  </span>
                                  <span className="text-xs font-semibold text-slate-500">
                                    {p.harvestDate ? formatDateTime(p.harvestDate) : 'No date'}
                                  </span>
                                  {p.cropStage && (
                                    <span className="text-[11px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded font-medium">
                                      Stage: {p.cropStage}
                                    </span>
                                  )}
                                  {p.moisturePct !== undefined && p.moisturePct !== '' && p.moisturePct !== null && (
                                    <span className="text-[11px] bg-sky-50 text-sky-700 border border-sky-200 px-2 py-0.5 rounded font-semibold">
                                      💧 Moisture: {p.moisturePct}%
                                    </span>
                                  )}
                                  {p.brixScore !== undefined && p.brixScore !== '' && p.brixScore !== null && (
                                    <span className="text-[11px] bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded font-semibold">
                                      🍯 Brix: {p.brixScore}°Bx
                                    </span>
                                  )}
                                </div>
                                {!isViewer && (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenPickingModal(p, pIdx)}
                                      className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition"
                                      title="Edit Picking"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeletePicking(pIdx)}
                                      className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                                      title="Delete Picking"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                                <div>
                                  <span className="text-slate-400 block text-[10px] font-semibold uppercase">Marketable</span>
                                  <span className="font-bold text-emerald-700">{p.actualMarketableWeight ? `${p.actualMarketableWeight} ${pUnit}` : '—'}</span>
                                </div>
                                <div>
                                  <span className="text-slate-400 block text-[10px] font-semibold uppercase">Unmarketable</span>
                                  <span className="font-bold text-rose-600">{p.actualUnmarketableWeight ? `${p.actualUnmarketableWeight} ${pUnit}` : '—'}</span>
                                  {p.cullReason && (
                                    <span className="block text-[10px] text-rose-700 italic font-medium mt-0.5 truncate">
                                      Reason: {p.cullReason}
                                    </span>
                                  )}
                                </div>
                                <div>
                                  <span className="text-slate-400 block text-[10px] font-semibold uppercase">Fruit Count</span>
                                  <span className="font-bold text-slate-800">{p.actualFruitCount ? `${p.actualFruitCount} fruits` : '—'}</span>
                                </div>
                                <div>
                                  <span className="text-slate-400 block text-[10px] font-semibold uppercase">Marketable %</span>
                                  <span className="font-bold text-emerald-700">{pRatio ? `${pRatio}%` : '—'}</span>
                                </div>
                              </div>
                              {p.notes && (
                                <p className="text-xs text-slate-600 mt-2 italic bg-white px-2 py-1 rounded border border-slate-100">“{p.notes}”</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Cumulative Details */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-4">
                    <div className="flex justify-between items-center">
                      <h5 className="text-xs font-bold uppercase tracking-wider text-slate-700">Cumulative / Overall Plot Yields</h5>
                      <span className="text-[10px] text-slate-400 font-medium">Aggregated totals</span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Final Harvest Date</label>
                        <input
                          type="date"
                          value={harvestForm.harvestDate || ''}
                          onChange={e => setHarvestForm(prev => ({ ...prev, harvestDate: e.target.value }))}
                          disabled={isViewer}
                          className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Standard Yield Unit</label>
                        <select
                          value={harvestForm.yieldUnit || 'g/plant'}
                          onChange={e => setHarvestForm(prev => ({ ...prev, yieldUnit: e.target.value }))}
                          disabled={isViewer}
                          className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        >
                          {HARVEST_YIELD_UNITS.map(u => (
                            <option key={u.value} value={u.value}>{u.label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Plot Area (m²)</label>
                        <input
                          type="number"
                          step="any"
                          placeholder="e.g. 15.0"
                          value={harvestForm.plotAreaM2 || ''}
                          onChange={e => setHarvestForm(prev => ({ ...prev, plotAreaM2: e.target.value }))}
                          disabled={isViewer}
                          className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Total Fruit Count per Plant</label>
                        <input
                          type="number"
                          placeholder="e.g. 45"
                          value={harvestForm.actualFruitCount || ''}
                          onChange={e => setHarvestForm(prev => ({ ...prev, actualFruitCount: e.target.value }))}
                          disabled={isViewer}
                          className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Marketable Yield ({harvestForm.yieldUnit || 'g/plant'})</label>
                        <input
                          type="number"
                          step="any"
                          placeholder="Pristine fruits > 20g"
                          value={harvestForm.actualMarketableWeight || ''}
                          onChange={e => setHarvestForm(prev => ({ ...prev, actualMarketableWeight: e.target.value }))}
                          disabled={isViewer}
                          className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Unmarketable Yield ({harvestForm.yieldUnit || 'g/plant'})</label>
                        <input
                          type="number"
                          step="any"
                          placeholder="Cracked/sunburnt/damaged"
                          value={harvestForm.actualUnmarketableWeight || ''}
                          onChange={e => setHarvestForm(prev => ({ ...prev, actualUnmarketableWeight: e.target.value }))}
                          disabled={isViewer}
                          className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Harvest Notes / Remarks</label>
                      <textarea
                        rows="3"
                        placeholder="Enter fruit grades, damage observations, or cumulative yield summaries..."
                        value={harvestForm.notes || ''}
                        onChange={e => setHarvestForm(prev => ({ ...prev, notes: e.target.value }))}
                        disabled={isViewer}
                        className="w-full border rounded-xl px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      ></textarea>
                    </div>
                  </div>

                  {/* Harvest Photo Gallery */}
                  <div className="space-y-2">
                    <div className="flex justify-between items-center">
                      <label className="block text-xs font-semibold text-slate-500 uppercase">Harvest Photos ({(harvestForm.photos || []).length})</label>
                      {!isViewer && (
                        <div className="flex gap-2">
                          {(harvestForm.photos || []).length > 0 && (
                            <button
                              type="button"
                              onClick={handleScanHarvestPhotos}
                              disabled={aiHarvestLoading}
                              className="px-2.5 py-1.5 border rounded-lg text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 disabled:bg-purple-300 disabled:cursor-not-allowed flex items-center gap-1"
                            >
                              <Sparkles className="w-3.5 h-3.5" /> {aiHarvestLoading ? 'Scanning...' : 'AI Scan'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setCameraMode('harvest');
                              harvestFileRef.current?.click();
                            }}
                            className="px-2.5 py-1.5 border rounded-lg text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 flex items-center gap-1"
                          >
                            <ImageIcon className="w-3.5 h-3.5" /> Upload File
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCameraMode('harvest');
                              setIsCameraOpen(true);
                            }}
                            className="px-2.5 py-1.5 border rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 flex items-center gap-1"
                          >
                            <Camera className="w-3.5 h-3.5" /> Camera
                          </button>
                        </div>
                      )}
                    </div>
                    
                    {(harvestForm.photos || []).length > 0 ? (
                      <div className="grid grid-cols-3 gap-3">
                        {(harvestForm.photos || []).map((photo, pIdx) => {
                          const rawSrc = photo.fileData || photo.url || (typeof photo === 'string' ? photo : null);
                          const thumbnailSrc = getPhotoThumbnailSrc(photo, 300) || rawSrc;
                          return (
                            <div key={pIdx} className="relative group rounded-xl overflow-hidden border bg-slate-50 aspect-video flex items-center justify-center">
                              <img src={thumbnailSrc} alt={`Harvest photo ${pIdx + 1}`} className="object-cover w-full h-full" />
                              {!isViewer && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if(window.confirm('Remove this harvest photo?')) {
                                      setHarvestForm(prev => ({
                                        ...prev,
                                        photos: prev.photos.filter((_, idx) => idx !== pIdx)
                                      }));
                                    }
                                  }}
                                  className="absolute top-1 right-1 p-1 bg-red-600 text-white rounded-full opacity-0 group-hover:opacity-100 transition shadow"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 italic py-2">No harvest/yield photos attached yet.</p>
                    )}
                  </div>

                  {/* Save button */}
                  {!isViewer && (
                    <button
                      type="button"
                      onClick={async () => {
                        const totals = calculateHarvestTotals(harvestForm.pickings || []);
                        const updatedForm = {
                          ...harvestForm,
                          ...totals
                        };
                        const updated = {
                          ...detailTrial,
                          HarvestDataJSON: JSON.stringify(updatedForm)
                        };
                        updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updated.ID ? updated : t) });
                        setActiveTrial(updated);
                        try {
                          await updateTrial({ ID: updated.ID, HarvestDataJSON: updated.HarvestDataJSON }, getAppState);
                          window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Harvest & Yield data saved successfully!', type: 'success' } }));
                        } catch (e) {
                          window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Failed to save harvest data', type: 'error' } }));
                        }
                      }}
                      className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition"
                    >
                      Save Harvest & Yield Data
                    </button>
                  )}
                </div>
              )}

              {/* Weather Tab */}
              {detailTab === 'weather' && (() => {
                const risks = getClimateRisks(detailTrial.Temperature, detailTrial.Windspeed, detailTrial.Rain);
                const hasWeather = detailTrial.Temperature || detailTrial.Humidity || detailTrial.Windspeed || detailTrial.Rain;
                return (
                  <div className="space-y-4">
                    <h3 className="font-semibold text-slate-700">Weather at Application</h3>
                    {hasWeather ? (
                      <div className="grid grid-cols-2 gap-4">
                        {[
                          ['Temperature', detailTrial.Temperature, '°C', Thermometer, 'text-orange-500'],
                          ['Humidity', detailTrial.Humidity, '%', Droplets, 'text-blue-500'],
                          ['Wind Speed', detailTrial.Windspeed, 'km/h', Wind, 'text-sky-500'],
                          ['Rainfall', detailTrial.Rain, 'mm', CloudRain, 'text-indigo-500'],
                        ].map(([label, val, unit, Icon, iconCls]) => (
                          <div key={label} className="bg-slate-50 rounded-xl p-4 flex items-center gap-3">
                            <div className={`p-2.5 bg-white rounded-lg shadow-sm ${iconCls}`}><Icon className="w-5 h-5" /></div>
                            <div>
                              <p className="text-xs text-slate-500 font-semibold">{label}</p>
                              <p className="text-xl font-bold text-slate-800">{val ? `${val}${unit}` : '—'}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-8 text-slate-400">
                        <CloudRain className="w-10 h-10 mx-auto mb-3 opacity-30" />
                        <p className="text-sm">No weather data recorded</p>
                        <p className="text-xs mt-1">Edit the trial to add weather conditions</p>
                      </div>
                    )}

                    {/* Spray Weather Risk & Rainfastness Watchdog */}
                    <SprayWeatherRiskBadge
                      weather={{
                        temp: detailTrial.Temperature,
                        humidity: detailTrial.Humidity,
                        wind: detailTrial.Windspeed,
                        rain: detailTrial.Rain
                      }}
                      formulation={detailTrial.FormulationName || detailTrial.FormulationID}
                      activeCategory={detailTrial.Category || state?.activeCategory}
                    />

                    {/* Climate Risk Audit */}
                    <div className="border rounded-xl p-4 bg-slate-50">
                      <p className="text-xs font-bold text-slate-700 uppercase mb-3 flex items-center gap-1.5">
                        <Activity className="w-3.5 h-3.5 text-amber-500" /> Climate Risk Audit
                      </p>
                      {risks.length === 0 ? (
                        <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 rounded-lg p-2">
                          <span className="text-lg">&#10003;</span> No climate risk factors detected for this application.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {risks.map((risk, ri) => (
                            <div key={ri} className={`text-xs px-3 py-2 rounded-lg font-medium ${
                              risk.type === 'danger' ? 'bg-red-50 text-red-700 border border-red-200' :
                              risk.type === 'warning' ? 'bg-amber-50 text-amber-700 border border-amber-200' :
                              'bg-blue-50 text-blue-700 border border-blue-200'
                            }`}>
                              {risk.type === 'danger' ? '⚠️' : risk.type === 'warning' ? '⚠️' : 'ℹ️'} {risk.msg}
                            </div>
                          ))}
                        </div>
                      )}
                      {!hasWeather && (
                        <p className="text-[10px] text-slate-400 mt-2">Add application weather data to enable risk analysis.</p>
                      )}
                    </div>
                  </div>
                );
              })()}
              </ErrorBoundary>
            </div>
          </div>
        </div>,
        document.body
      ) : null)}

      {/* ── AI BATCH ANALYSIS MODAL ── */}
      {aiBatchModalOpen && (typeof document !== 'undefined' ? createPortal(
        <div className="fixed inset-0 bg-black/50 z-[9999] flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-gradient-to-r from-purple-500 to-pink-500 flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-white" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800">AI Photo Analysis</h3>
                <p className="text-xs text-slate-500">Automatically scan all trial photos</p>
              </div>
            </div>

            <div className="bg-slate-50 rounded-xl p-4 mb-4">
              <p className="text-sm text-slate-700 mb-2">This will analyze all photos using AI vision models:</p>
              <ul className="text-xs text-slate-600 space-y-1 list-disc list-inside">
                {activeCategory === 'herbicide' ? (
                  <>
                    <li>Identify weed species and cover %</li>
                    <li>Track burndown vs unaffected weeds</li>
                  </>
                ) : (
                  (catConfig.aiFeatures || []).map((feature, idx) => (
                    <li key={idx}>{feature}</li>
                  ))
                )}
                <li>Auto-create observation entries</li>
                <li>Calculates DAA from photo timestamps</li>
              </ul>
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4">
              <p className="text-xs text-amber-800">
                <strong>Note:</strong> Requires API keys (Gemini, Groq, etc.) configured in Settings. Analysis runs with 4-second delays between photos to respect rate limits.
              </p>
            </div>

            <div className="flex justify-end gap-3">
              <button onClick={() => setAiBatchModalOpen(false)} className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-lg">
                Cancel
              </button>
              <button onClick={() => handleAnalyzeAllPhotos()} className="px-4 py-2 text-sm font-semibold bg-gradient-to-r from-purple-500 to-pink-500 text-white rounded-lg hover:from-purple-600 hover:to-pink-600 shadow-lg flex items-center gap-2">
                <Sparkles className="w-4 h-4" /> Start AI Analysis
              </button>
            </div>
          </div>
        </div>,
        document.body
      ) : null)}

      {/* ── AI BATCH PROGRESS WIDGET ── */}
      {aiBatchRunning && (
        <div className="fixed top-4 right-4 bg-white shadow-xl rounded-xl p-4 z-50 min-w-[260px] border border-purple-200">
          <div className="flex items-center gap-2 mb-3">
            <div className="w-3 h-3 bg-purple-500 rounded-full animate-pulse" />
            <span className="font-bold text-slate-800 text-sm">AI Analysis</span>
            <button onClick={() => setAiBatchRunning(false)} className="ml-auto text-slate-400 hover:text-slate-600 text-lg leading-none">&times;</button>
          </div>
          <div className="text-xs text-slate-600 mb-2">{aiBatchProgress.message}</div>
          <div className="w-full bg-slate-200 rounded-full h-2 mb-1">
            <div
              className="bg-gradient-to-r from-purple-500 to-pink-500 h-2 rounded-full transition-all duration-300"
              style={{ width: `${aiBatchProgress.total > 0 ? (aiBatchProgress.current / aiBatchProgress.total) * 100 : 0}%` }}
            />
          </div>
          <div className="text-[10px] text-slate-400 text-right">{aiBatchProgress.current} / {aiBatchProgress.total}</div>
        </div>
      )}

      {/* ── APPLICATION LOG MODAL ── */}
      <TrialApplicationModal
        isOpen={isAppModalOpen}
        onClose={() => setIsAppModalOpen(false)}
        editingAppIdx={editingAppIdx}
        appForm={appForm}
        setAppForm={setAppForm}
        handleSaveApp={handleSaveApp}
        handleFetchAppWeather={handleFetchAppWeather}
        isFetchingAppWeather={isFetchingAppWeather}
        detailTrial={detailTrial}
        activeTrial={activeTrial}
        activeCategory={activeCategory}
      />

      {/* ── MULTI-HARVEST / PICKING MODAL ── */}
      <TrialHarvestPickingModal
        isOpen={isPickingModalOpen}
        onClose={() => setIsPickingModalOpen(false)}
        editingPickingIdx={editingPickingIdx}
        pickingForm={pickingForm}
        setPickingForm={setPickingForm}
        harvestForm={harvestForm}
        handleSavePicking={handleSavePicking}
      />
      {/* ── PHOTO AI DATA DETAILS DIAGNOSTICS MODAL ── */}
      <Modal
        isOpen={!!selectedPhotoForDetails}
        onClose={() => setSelectedPhotoForDetails(null)}
        title="Photo AI Diagnostics"
        maxWidth="max-w-3xl"
      >
        {selectedPhotoForDetails && (
          <div className="space-y-6">
            <div className="flex flex-col md:flex-row gap-6">
              {/* Photo Image Card */}
              <div className="w-full md:w-1/3">
                <img
                  src={
                    getPhotoThumbnailSrc(selectedPhotoForDetails, 600) ||
                    resolvePhotoSrc(selectedPhotoForDetails, 600) ||
                    (selectedPhotoForDetails.fileData || selectedPhotoForDetails.url || '')
                  }
                  alt={selectedPhotoForDetails.label || 'AI Diagnostics'}
                  className="w-full aspect-square object-cover rounded-xl border border-slate-200 bg-slate-100 shadow-sm"
                  onError={e => {
                    const driveId = getDriveFileId(selectedPhotoForDetails);
                    if (driveId && !e.currentTarget.dataset.fallbackTried) {
                      e.currentTarget.dataset.fallbackTried = '1';
                      e.currentTarget.src = `https://drive.google.com/thumbnail?id=${driveId}&sz=w600`;
                    } else {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = selectedPhotoForDetails.fileData || selectedPhotoForDetails.url;
                    }
                  }}
                />
                <div className="mt-3 space-y-1 text-xs text-slate-500">
                  <p><span className="font-semibold text-slate-600">Label:</span> {selectedPhotoForDetails.label || 'N/A'}</p>
                  <p><span className="font-semibold text-slate-600">Date Taken:</span> {formatPhotoDate(selectedPhotoForDetails.date)}</p>
                  {selectedPhotoForDetails.tag && (
                    <p><span className="font-semibold text-slate-600">View Tag:</span> <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-extrabold uppercase">{selectedPhotoForDetails.tag}</span></p>
                  )}
                </div>
              </div>

              {/* AI Analysis Details */}
              <div className="flex-grow space-y-4">
                {/* Confidence Badge */}
                <div className="flex items-center justify-between border-b pb-2">
                  <h3 className="text-base font-bold text-slate-800">AI Assessment</h3>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-500">Confidence:</span>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-extrabold shadow-sm ${
                      (selectedPhotoForDetails.aiData?.confidence || '').toUpperCase() === 'HIGH' ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' :
                      (selectedPhotoForDetails.aiData?.confidence || '').toUpperCase() === 'MEDIUM' ? 'bg-amber-100 text-amber-800 border border-amber-200' :
                      'bg-rose-100 text-rose-800 border border-rose-200'
                    }`}>
                      {selectedPhotoForDetails.aiData?.confidence || 'MEDIUM'}
                    </span>
                  </div>
                </div>

                {/* Overall Assessment */}
                {selectedPhotoForDetails.aiData?.overallAssessment && (
                  <div className="bg-purple-50/50 border border-purple-100 rounded-xl p-3.5 text-slate-700 text-sm italic">
                    {selectedPhotoForDetails.aiData.overallAssessment}
                  </div>
                )}

                {/* Estimated Metrics Checklist */}
                {selectedPhotoForDetails.aiData?.metrics && Object.keys(selectedPhotoForDetails.aiData.metrics).length > 0 && (
                  <div>
                    <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Estimated Field Parameters</h4>
                    <div className="grid grid-cols-2 gap-2">
                      {Object.entries(selectedPhotoForDetails.aiData.metrics).map(([key, value]) => {
                        const fieldDef = catConfig.observationFields?.find(f => f.key === key);
                        const label = fieldDef?.label || key;
                        const displayValue = value === null || value === undefined ? 'N/A' : value;
                        return (
                          <div key={key} className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-100">
                            <span className="text-xs text-slate-600 font-medium">{label}</span>
                            <span className="text-xs font-bold text-slate-800 bg-white px-2 py-0.5 rounded shadow-sm border">{displayValue}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Detected Targets Table */}
                {(() => {
                  const targets = selectedPhotoForDetails.aiData?.targets || selectedPhotoForDetails.aiData?.weeds || selectedPhotoForDetails.aiData?.weedDetails || [];
                  if (targets.length === 0) return null;
                  return (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                        {activeCategory === 'herbicide' ? 'Detected Weed Species' : `Detected ${catConfig.targetLabel || 'Parameters'}`}
                      </h4>
                      <div className="border border-slate-100 rounded-xl overflow-hidden shadow-sm">
                        <table className="min-w-full divide-y divide-slate-100 text-xs">
                          <thead className="bg-slate-50">
                            <tr>
                              <th className="px-3 py-2 text-left font-semibold text-slate-500">Name / Parameter</th>
                              <th className="px-3 py-2 text-left font-semibold text-slate-500">Value / Pct</th>
                              <th className="px-3 py-2 text-left font-semibold text-slate-500">Status</th>
                              <th className="px-3 py-2 text-left font-semibold text-slate-500">Confidence</th>
                              <th className="px-3 py-2 text-left font-semibold text-slate-500">Observation Notes</th>
                            </tr>
                          </thead>
                          <tbody className="bg-white divide-y divide-slate-100">
                            {targets.map((t, tIdx) => {
                              const name = t.name || t.species || 'Unknown';
                              const value = t.value != null ? t.value : (t.cover != null ? t.cover : '-');
                              const rawStatus = t.status || 'Healthy';
                              const status = rawStatus === 'Unaffected' && activeCategory !== 'herbicide' ? 'Healthy' : rawStatus;
                              const confidenceVal = t.confidence !== undefined && t.confidence !== null ? `${t.confidence}%` : '—';
                              const notes = t.notes || '';
                              return (
                                <tr key={tIdx}>
                                  <td className="px-3 py-2 font-medium text-slate-800">{name}</td>
                                  <td className="px-3 py-2 text-slate-600 font-bold">{value}</td>
                                  <td className="px-3 py-2">
                                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${STATUS_CLS[status] || 'bg-slate-100 text-slate-600 border'}`}>
                                      {status}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-slate-600 font-semibold">{confidenceVal}</td>
                                  <td className="px-3 py-2 text-slate-500">{notes}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}

                {/* Additional Notes */}
                {selectedPhotoForDetails.aiData?.notes && (
                  <div className="text-xs text-slate-500 bg-slate-50 border border-slate-100 rounded-xl p-3">
                    <span className="font-bold text-slate-600 uppercase block mb-1">Observation Notes:</span>
                    {selectedPhotoForDetails.aiData.notes}
                  </div>
                )}
              </div>
            </div>
            
            <div className="pt-4 flex justify-end gap-3 border-t">
              <button
                type="button"
                onClick={() => setSelectedPhotoForDetails(null)}
                className="bg-slate-800 hover:bg-slate-900 text-white px-5 py-2 rounded-lg text-sm font-bold shadow-sm transition"
              >
                Close Diagnostics
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── CROSS-REPLICATE COMPARISON MODAL ── */}
      <TrialRepCompareModal
        isOpen={showRepCompareModal}
        onClose={() => setShowRepCompareModal(false)}
        detailTrial={detailTrial}
        trials={getAppState().trials || state.trials || []}
        activeCategory={activeCategory}
        catConfig={catConfig}
      />

      {/* ── OBSERVATION MODAL ── */}
      <Modal isOpen={isObsModalOpen} onClose={() => setIsObsModalOpen(false)} title={editingObsIdx !== null ? 'Edit Observation' : 'Log Observation'}>
        <form onSubmit={handleSaveObs} className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
          {/* DAA + Date */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Days After App (DAA)</label>
              <input
                type="number"
                required
                min="0"
                value={obsForm.daa}
                onChange={e => {
                  const val = e.target.value;
                  let newDate = obsForm.date;
                  if (val !== '' && activeTrial?.Date) {
                    const parsed = toDateKey(activeTrial.Date);
                    if (parsed) {
                      const [y, m, d] = parsed.split('-').map(Number);
                      const baseDate = new Date(Date.UTC(y, m - 1, d));
                      baseDate.setUTCDate(baseDate.getUTCDate() + parseInt(val, 10));
                      const ry = baseDate.getUTCFullYear();
                      const rm = String(baseDate.getUTCMonth() + 1).padStart(2, '0');
                      const rd = String(baseDate.getUTCDate()).padStart(2, '0');
                      newDate = `${ry}-${rm}-${rd}`;
                    }
                  }
                  const updated = { ...obsForm, daa: val, date: newDate };
                  setObsForm(updated);
                  if (activeTrial) {
                    localStorage.setItem(`obs_draft_${activeTrial.ID}`, JSON.stringify(updated));
                  }
                }}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Date</label>
              <input
                type="datetime-local"
                required
                value={toDatetimeLocal(obsForm.date)}
                onChange={e => {
                  const val = e.target.value;
                  const computedDaa = activeTrial?.Date ? calculateDAA(val, activeTrial.Date) : obsForm.daa;
                  const updated = { ...obsForm, date: val, daa: computedDaa };
                  setObsForm(updated);
                  if (activeTrial) {
                    localStorage.setItem(`obs_draft_${activeTrial.ID}`, JSON.stringify(updated));
                  }
                }}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>
          </div>

          {/* Sample Count Field */}
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Sample Count (Minimum 3 recommended)</label>
            <input
              type="number"
              min="1"
              value={obsForm.sampleCount ?? ''}
              onChange={e => {
                const val = e.target.value === '' ? '' : parseInt(e.target.value, 10);
                const updated = { ...obsForm, sampleCount: val };
                setObsForm(updated);
                if (activeTrial) {
                  localStorage.setItem(`obs_draft_${activeTrial.ID}`, JSON.stringify(updated));
                }
              }}
              placeholder="e.g. 5"
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
          </div>

          {/* AI Auto-fill from Photo for Non-Herbicide Categories */}
          {activeCategory !== 'herbicide' && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col items-center justify-center gap-2">
              <span className="text-xs font-semibold text-slate-700 flex items-center gap-1">✨ AI Observation Automation</span>
              <input 
                type="file" 
                accept="image/*" 
                id="ai-autofill-upload" 
                className="hidden" 
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const reader = new FileReader();
                  reader.onload = async ev => {
                    const dataUrl = ev.target.result;
                    setAiGenRunning(dataUrl || true);
                    try {
                      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Uploading photo & running AI...', type: 'info' } }));
                      
                      const trialDate = activeTrial?.Date ? new Date(activeTrial.Date) : new Date();
                      const pDate = obsForm.date ? new Date(obsForm.date) : new Date();
                      const daa = Math.max(0, Math.round((pDate.getTime() - trialDate.getTime()) / (1000 * 60 * 60 * 24)));
                      const photoDate = formatPhotoDate(pDate.toISOString());
                      
                      // 1. Upload photo to Google Drive (so it goes to trial's photos)
                      const fileName = `photo_${activeTrial.ID}_${Date.now()}.jpg`;
                      const project = activeTrial.ProjectID
                        ? (state.projects || []).find(p => p.ID === activeTrial.ProjectID)
                        : null;
                      const projectName = project ? project.Name : 'Ungrouped Projects';
                      const dosageSuffix = activeTrial.Dosage ? ` (${activeTrial.Dosage})` : '';
                      const idSuffix = activeTrial.ID ? ` - ${String(activeTrial.ID).slice(-5)}` : '';
                      const trialNameWithDate = `${activeTrial.FormulationName || 'Unknown Formulation'}${dosageSuffix} (${activeTrial.Date ? activeTrial.Date.split('T')[0] : photoDate})${idSuffix}`.trim();
                      
                      const rawCategory = activeTrial.Category || project?.Category || state?.activeCategory || 'herbicide';
                      const categoryLower = String(rawCategory).trim().toLowerCase();
                      const categoryName = categoryLower === 'herbicide' ? 'Herbicide' :
                                           categoryLower === 'fungicide' ? 'Fungicide' :
                                           categoryLower === 'pesticide' ? 'Pesticide' :
                                           categoryLower === 'nutrition' ? 'Nutrition' :
                                           categoryLower === 'biostimulant' ? 'Biostimulant' :
                                           categoryLower.charAt(0).toUpperCase() + categoryLower.slice(1);

                      const userName = String(
                        state?.auth?.user?.Name || 
                        state?.auth?.user?.Username || 
                        state?.auth?.Name || 
                        state?.auth?.Username || 
                        activeTrial.InvestigatorName || 
                        'Default User'
                      ).trim() || 'Default User';

                      const folderPath = [categoryName, userName, projectName, trialNameWithDate];

                      let driveUrl = null;
                      if (navigator.onLine && getAppState().isOnline !== false) {
                        const uploadResult = await uploadPhoto({
                          trialId: activeTrial.ID,
                          fileData: dataUrl,
                          mimeType: 'image/jpeg',
                          fileName,
                          isWeed: false,
                          label: 'Field Observation',
                          date: photoDate,
                          folderPath,
                        }, getAppState);
                        driveUrl = uploadResult?.url || uploadResult?.fileUrl || null;
                      }

                      // Update the trial's PhotoURLs list
                      const currentPhotos = safeJsonParse(activeTrial.PhotoURLs, []);
                      const finalEntry = driveUrl
                        ? { url: driveUrl, date: photoDate, label: 'Field Observation', tag: 'Whole Canopy', identifications: [] }
                        : { fileData: dataUrl, date: photoDate, label: 'Field Observation', tag: 'Whole Canopy', identifications: [] };
                      currentPhotos.push(finalEntry);
                      
                      const updatedTrial = { ...activeTrial, PhotoURLs: JSON.stringify(currentPhotos) };
                      updateState({ trials: getAppState().trials.map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
                      if (activeTrial?.ID === updatedTrial.ID) setActiveTrial(updatedTrial);
                      await updateTrial({ ID: updatedTrial.ID, PhotoURLs: updatedTrial.PhotoURLs }, getAppState);

                      // 2. Run AI analysis
                      const result = await analyzePhoto(dataUrl, {
                        category: activeTrial?.Category || activeCategory, // Ensure category context for AI analysis
                        treatment: activeTrial?.FormulationName,
                        trialDesign: activeTrial?.TrialDesign || (activeTrial?.PotLabel ? 'PotTrial' : 'FieldTrial'),
                        crop: activeTrial?.Crop || activeTrial?.CropName || '',
                        daa: obsForm.daa || daa,
                        rep: activeTrial?.Replication || 1,
                      });
                      
                      if (result.success && result.data) {
                        const aiData = result.data;
                        const updatedObs = { ...obsForm, photoUrl: driveUrl || dataUrl };
                        
                        // Populate metrics
                        if (aiData.metrics && typeof aiData.metrics === 'object') {
                          Object.entries(aiData.metrics).forEach(([k, v]) => {
                            const num = parseFloat(v);
                            if (!isNaN(num)) {
                              updatedObs[k] = num;
                            }
                          });
                        }
                        
                        // Populate rootToShootRatio if applicable
                        if (updatedObs.rootBiomass && updatedObs.shootBiomass) {
                          const rb = parseFloat(updatedObs.rootBiomass);
                          const sb = parseFloat(updatedObs.shootBiomass);
                          if (sb > 0) updatedObs.rootToShootRatio = parseFloat((rb / sb).toFixed(3));
                        }
                        
                        // Populate notes and targets
                        const aiNotes = [];
                        if (aiData.overallAssessment) aiNotes.push(aiData.overallAssessment);
                        if (aiData.notes) aiNotes.push(aiData.notes);
                        updatedObs.notes = aiNotes.join(' | ') || updatedObs.notes;
                        
                        if (aiData.targets && Array.isArray(aiData.targets)) {
                          updatedObs.weedDetails = aiData.targets.map(t => ({
                            species: t.name || t.species || 'Unknown',
                            cover: typeof t.value === 'number' ? t.value : parseFloat(t.value || t.cover || 0),
                            status: t.status || '',
                            notes: t.notes || ''
                          }));
                        }
                        
                        setObsForm(updatedObs);
                        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'Photo saved & AI analysis populated!', type: 'success' } }));
                      } else {
                        window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI failed to analyze photo: ' + (result.error || 'unknown error'), type: 'error' } }));
                      }
                    } catch (err) {
                      window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI analysis failed: ' + err.message, type: 'error' } }));
                    } finally {
                      setAiGenRunning(false);
                    }
                  };
                  reader.readAsDataURL(f);
                  e.target.value = '';
                }} 
              />
              <button 
                type="button" 
                onClick={() => document.getElementById('ai-autofill-upload')?.click()}
                disabled={aiGenRunning}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-gradient-to-r from-violet-600 to-indigo-600 text-white rounded-lg hover:from-violet-700 hover:to-indigo-700 font-semibold shadow-sm disabled:opacity-50"
              >
                {aiGenRunning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <BrainCircuit className="w-3.5 h-3.5" />}
                {aiGenRunning ? 'Analyzing Photo...' : 'Scan Photo to Auto-Fill All Fields'}
              </button>
              <p className="text-[10px] text-slate-500 text-center px-4">Upload a plot photo to let AI automatically measure disease severity, pest counts, chlorophyll index, leaf counts, or vigor ratings, and break down species.</p>
            </div>
          )}

          {/* Dynamic Observation Fields */}
          <div className="grid grid-cols-1 gap-4">
            {catConfig.observationFields?.map(field => {
              if (field.key === 'weedDetails') return null;
              const isPrimary = field.key === getPrimaryObservationField(activeCategory);
              return (
                <div key={field.key} className="border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-500 uppercase flex items-center gap-1">
                      {field.label}
                      {isPrimary && (
                        <span className="bg-emerald-100 text-emerald-800 text-[9px] font-bold px-1.5 py-0.5 rounded-full uppercase tracking-wider">
                          Primary Metric
                        </span>
                      )}
                    </label>
                    {isPrimary && activeCategory === 'herbicide' && (
                      <div className="flex items-center gap-2">
                        <input ref={obsPhotoRef} type="file" accept="image/*" className="hidden" onChange={e => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const reader = new FileReader();
                          reader.onload = async ev => {
                            const result = await detectWeedCoverAI(ev.target.result);
                            if (result?.cover !== undefined) {
                              const updated = { ...obsForm, [field.key]: result.cover };
                              setObsForm(updated);
                              if (activeTrial) {
                                localStorage.setItem(`obs_draft_${activeTrial.ID}`, JSON.stringify(updated));
                              }
                            }
                          };
                          reader.readAsDataURL(f);
                          e.target.value = '';
                        }} />
                        <button type="button" onClick={() => obsPhotoRef.current?.click()}
                          disabled={detectingCover}
                          className="flex items-center gap-1 text-xs px-2 py-1 bg-violet-100 text-violet-700 rounded-lg hover:bg-violet-200 font-semibold disabled:opacity-50">
                          {detectingCover ? <RefreshCw className="w-3 h-3 animate-spin" /> : <ScanLine className="w-3 h-3" />}
                          {detectingCover ? `Detect from Photo` : `Detect from Photo`}
                        </button>
                      </div>
                    )}
                  </div>
                  {field.type === 'select' ? (
                    <select
                      value={obsForm[field.key] ?? (field.options?.[0] || '')}
                      onChange={e => {
                        const val = e.target.value;
                        setObsForm(prev => {
                          const next = { ...prev, [field.key]: val };
                          if (activeTrial) {
                            localStorage.setItem(`obs_draft_${activeTrial.ID}`, JSON.stringify(next));
                          }
                          return next;
                        });
                      }}
                      className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                    >
                      {field.options?.map(opt => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="number"
                      min={field.min !== undefined ? field.min : undefined}
                      max={field.max !== undefined ? field.max : undefined}
                      step="0.1"
                      value={obsForm[field.key] ?? ''}
                      onChange={e => {
                        const val = e.target.value;
                        setObsForm(prev => {
                          const next = { ...prev, [field.key]: val };
                          // Real-time calculation of Root-to-Shoot Ratio
                          if (field.key === 'rootBiomass' || field.key === 'shootBiomass') {
                            const rb = parseFloat(next.rootBiomass);
                            const sb = parseFloat(next.shootBiomass);
                            if (!isNaN(rb) && !isNaN(sb) && sb > 0) {
                              next.rootToShootRatio = parseFloat((rb / sb).toFixed(3));
                            }
                          }
                          if (activeTrial) {
                            localStorage.setItem(`obs_draft_${activeTrial.ID}`, JSON.stringify(next));
                          }
                          return next;
                        });
                      }}
                      className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                        isPrimary 
                          ? 'border-emerald-300 ring-2 ring-emerald-50 focus:ring-emerald-400 font-bold text-slate-800' 
                          : 'focus:ring-emerald-400'
                      }`}
                    />
                  )}
                  {isPrimary && coverDetectResult && (
                    <div className="mt-1.5 flex items-center gap-3 text-xs bg-violet-50 border border-violet-200 rounded-lg px-3 py-1.5">
                      <span className="text-violet-700 font-semibold">Detected: {coverDetectResult.cover}%</span>
                      <span className="text-slate-500">🟢 {coverDetectResult.greenPct}% green · 🟡 {coverDetectResult.brownPct}% brown</span>
                      <span className="text-slate-400">via {coverDetectResult.source}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* ── Pot Trial Observation Fields ── */}
          {(() => {
            const currentProj = activeTrial ? projects.find(p => String(p.ID) === String(activeTrial.ProjectID)) : null;
            const isPotTrial = (activeTrial?.TrialDesign === 'PotTrial' || activeTrial?.TrialDesign === 'rcbd-pot' || !!activeTrial?.PotLabel) || (currentProj?.Design === 'PotTrial' || currentProj?.Design === 'rcbd-pot');
            const potObsMode = currentProj?.PotObsMode || activeTrial?.PotObsMode || 'plant-wise';
            if (!isPotTrial) return null;

            // Individual Plant / Pot Entry
            if (potObsMode === 'pot-wise' || potObsMode === 'plant-wise') {
              const potFields = currentProj?.PotFields || ['Plant Height', 'Branches', 'Flowers', 'Fruit Count', 'Yield'];
              const col = activeTrial?.PotCol || (activeTrial?.PotLabel?.match(/C(\d+)/i)?.[1]) || '1';
              const row = activeTrial?.PotRow || (activeTrial?.PotLabel?.match(/R(\d+)/i)?.[1]) || activeTrial?.Replication || '1';
              const potName = activeTrial?.PotLabel || `Col ${col} · Row ${row}`;

              return (
                <div className="bg-emerald-50/80 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-emerald-800 dark:text-emerald-300 uppercase flex items-center gap-1.5">
                      🪴 Pot Plant Metrics ({potName})
                    </label>
                    <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 px-2.5 py-0.5 rounded-full">
                      Col {col} · Row {row} (Rep {row})
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {potFields.map((field, fIdx) => {
                      const fieldKey = typeof field === 'object' ? (field.key || field.label) : String(field);
                      const fieldLabel = typeof field === 'object' ? field.label : String(field);
                      return (
                        <div key={fIdx}>
                          <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                            {fieldLabel}
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            value={obsForm[fieldKey] ?? ''}
                            onChange={e => {
                              const val = e.target.value;
                              setObsForm(prev => {
                                const next = { ...prev, [fieldKey]: val };
                                if (activeTrial) {
                                  localStorage.setItem(`obs_draft_${activeTrial.ID}`, JSON.stringify(next));
                                }
                                return next;
                              });
                            }}
                            placeholder="e.g. 15.5"
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            }

            // Multi-pot composite plots (row-wise or column-wise)
            let potCount = null;
            if (activeTrial?.PotLabel) {
              const m = activeTrial.PotLabel.match(/(\d+)\s*Pots?/i);
              if (m) potCount = parseInt(m[1], 10);
            }
            if (!potCount || isNaN(potCount)) {
              if (potObsMode === 'column-wise' && currentProj) {
                const blocksCount = parseInt(currentProj.PotBlocks) || 3;
                potCount = Math.floor((parseInt(currentProj.PotRows) || 9) / blocksCount);
              } else if (potObsMode === 'row-wise' && currentProj) {
                potCount = parseInt(currentProj.PotCols) || 4;
              }
            }
            if (!potCount || isNaN(potCount) || potCount < 1) potCount = 3;

            const currentHeights = obsForm.potHeights || Array(potCount).fill('');
            const heights = [...currentHeights];
            while (heights.length < potCount) heights.push('');

            const filledHeights = heights.filter(h => h !== '' && h !== null && h !== undefined).map(Number).filter(n => !isNaN(n));
            const avgHeight = filledHeights.length > 0 ? (filledHeights.reduce((s, v) => s + v, 0) / filledHeights.length).toFixed(1) : null;

            return (
              <div className="bg-lime-50/70 border border-lime-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-lime-800 uppercase flex items-center gap-1.5">
                    🌱 Pot-wise Plant Heights (cm)
                  </label>
                  {avgHeight && (
                    <span className="text-xs font-bold text-lime-700 bg-lime-100 px-2 py-0.5 rounded-full">
                      Avg: {avgHeight} cm
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {Array.from({ length: potCount }, (_, idx) => {
                    const potLetter = String.fromCharCode(65 + idx);
                    return (
                      <div key={idx}>
                        <label className="text-[10px] font-semibold text-lime-700 block mb-0.5">Pot {potLetter}</label>
                        <input
                          type="number"
                          min="0"
                          max="500"
                          step="0.1"
                          placeholder="cm"
                          value={heights[idx] || ''}
                          onChange={e => {
                            const newHeights = [...heights];
                            newHeights[idx] = e.target.value;
                            const filled = newHeights.filter(h => h !== '' && h !== null && h !== undefined).map(Number).filter(n => !isNaN(n));
                            const newAvg = filled.length > 0 ? parseFloat((filled.reduce((s, v) => s + v, 0) / filled.length).toFixed(1)) : '';
                            setObsForm(prev => ({
                              ...prev,
                              potHeights: newHeights,
                              plantHeight: newAvg
                            }));
                          }}
                          className="w-full px-2 py-1.5 text-xs border border-lime-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-lime-500 bg-white"
                        />
                      </div>
                    );
                  })}
                </div>
                <p className="text-[10px] text-lime-600 italic">Enter height for each pot. The average is auto-calculated and logged to the observation.</p>
              </div>
            );
          })()}

          {/* Per-species weed details */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-slate-500 uppercase flex items-center gap-1"><Leaf className="w-3.5 h-3.5" />{activeCategory === 'herbicide' ? 'Weed Species Breakdown' : `${catConfig.targetLabel} Breakdown`}</label>
              <button type="button" onClick={() => setObsForm(prev => ({ ...prev, weedDetails: [...prev.weedDetails, { species: '', cover: '', status: '', notes: '' }] }))}
                className="text-xs px-2 py-1 bg-emerald-50 text-emerald-700 rounded font-semibold hover:bg-emerald-100 flex items-center gap-1">
                <Plus className="w-3 h-3" /> Add {activeCategory === 'herbicide' ? 'Species' : catConfig.targetLabel}
              </button>
            </div>
            {obsForm.weedDetails.length === 0 ? (
              <p className="text-xs text-slate-400 italic">No {activeCategory === 'herbicide' ? 'species' : catConfig.targetLabel.toLowerCase()} added — total {activeCategory === 'herbicide' ? 'cover' : catConfig.primaryMetric.label.toLowerCase()} only will be saved.</p>
            ) : (
              <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                {activeCategory === 'herbicide' && (
                  <datalist id="eppo-weed-datalist">
                    {EPPO_CODES.filter(item => item.type === 'weed').map(item => (
                      <option key={item.code} value={`${item.commonName} (${item.scientificName})`}>
                        {item.code} â€” {item.scientificName}
                      </option>
                    ))}
                  </datalist>
                )}
                {obsForm.weedDetails.map((wd, wi) => {
                  const bio = (activeCategory === 'herbicide' && wd.species) ? getWeedBiology(canonicalizeWeedSpecies(wd.species)) : null;
                  return (
                    <div key={wi} className="bg-slate-50 rounded-lg p-2 space-y-1">
                      <div className="grid grid-cols-12 gap-1.5 items-center">
                        <input 
                          list={activeCategory === 'herbicide' ? 'eppo-weed-datalist' : undefined}
                          value={wd.species} 
                          onChange={e => { const d=[...obsForm.weedDetails]; d[wi]={...d[wi],species:e.target.value}; setObsForm(p=>({...p,weedDetails:d})); }}
                          onBlur={e => {
                            if (activeCategory === 'herbicide' && e.target.value) {
                              const canon = canonicalizeWeedSpecies(e.target.value);
                              if (canon !== e.target.value) {
                                const d = [...obsForm.weedDetails];
                                d[wi] = { ...d[wi], species: canon };
                                setObsForm(p => ({ ...p, weedDetails: d }));
                              }
                            }
                          }}
                          placeholder={activeCategory === 'herbicide' ? 'Species (e.g. Cyperus rotundus, Motha)' : `${catConfig.targetLabel} name`} 
                          className="col-span-5 px-2 py-1.5 text-xs border rounded focus:outline-none focus:ring-1 focus:ring-emerald-400" 
                        />
                        <input type="number" min="0" max="100" value={wd.cover} onChange={e => { const d=[...obsForm.weedDetails]; d[wi]={...d[wi],cover:e.target.value}; setObsForm(p=>({...p,weedDetails:d})); }}
                          placeholder="%" className="col-span-2 px-2 py-1.5 text-xs border rounded focus:outline-none focus:ring-1 focus:ring-emerald-400" />
                        <select value={wd.status} onChange={e => { const d=[...obsForm.weedDetails]; d[wi]={...d[wi],status:e.target.value}; setObsForm(p=>({...p,weedDetails:d})); }}
                          className="col-span-3 px-1 py-1.5 text-xs border rounded bg-white focus:outline-none focus:ring-1 focus:ring-emerald-400">
                          <option value="">Status</option>
                          {(activeCategory === 'herbicide' 
                            ? ['Controlled','Burndown','Re-emerged','Resistant','Unaffected','Emerged','Not detected','Suppressed','Top-kill','Regrowth','Eliminated']
                            : ['Healthy','Symptomatic','Deficient','Stressed','Vigorous','Recovered','Not detected']
                          ).map(s=><option key={s} value={s}>{s}</option>)}
                        </select>
                        <button type="button" onClick={() => { const d=[...obsForm.weedDetails]; d.splice(wi,1); setObsForm(p=>({...p,weedDetails:d})); }}
                          className="col-span-2 flex justify-center text-slate-400 hover:text-red-500 p-1">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {bio && bio.type && activeCategory === 'herbicide' && (
                        <div className="flex items-center gap-1.5 text-[10px] pl-1 text-slate-500">
                          {bio.eppoCode && <span className="font-mono font-bold bg-slate-200 text-slate-700 px-1 rounded">EPPO: {bio.eppoCode}</span>}
                          <span className={`px-1 rounded font-semibold ${bio.type === 'Sedge' ? 'bg-amber-100 text-amber-800' : bio.type === 'Grass' ? 'bg-lime-100 text-lime-800' : 'bg-teal-100 text-teal-800'}`}>
                            {bio.type} ({bio.lifecycle})
                          </span>
                          {bio.regrowthRisk && <span className="text-rose-600 font-semibold">âš ï¸ Regrowth risk</span>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* ══ 2.7 — BULK PHOTO UPLOAD PER OBSERVATION ═══════════════ */}
          <div className="border border-slate-200 rounded-xl p-3 bg-white space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Camera className="w-4 h-4 text-emerald-600" />
                <span className="text-xs font-bold text-slate-700 uppercase">Observation Photos</span>
                {(obsForm.photos || []).length > 0 && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                    {obsForm.photos.length} photo{obsForm.photos.length !== 1 ? 's' : ''}
                  </span>
                )}
              </div>
              <span className="text-[10px] text-slate-400">DAA {obsForm.daa !== '' && obsForm.daa !== null ? obsForm.daa : '?'}</span>
            </div>

            {/* Drag & Drop Upload Zone */}
            <div
              onDragOver={(e) => { e.preventDefault(); setObsDragOver(true); }}
              onDragLeave={(e) => { e.preventDefault(); setObsDragOver(false); }}
              onDrop={(e) => {
                e.preventDefault();
                setObsDragOver(false);
                if (e.dataTransfer.files) handleBulkObsPhotoUpload(e.dataTransfer.files);
              }}
              onClick={() => bulkObsPhotoInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-all ${
                obsDragOver ? 'border-emerald-500 bg-emerald-50/70 scale-[0.99]' : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100/70 hover:border-slate-300'
              }`}
            >
              <input
                ref={bulkObsPhotoInputRef}
                type="file"
                multiple
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) handleBulkObsPhotoUpload(e.target.files);
                  e.target.value = '';
                }}
              />
              <div className="flex flex-col items-center justify-center gap-1.5 pointer-events-none">
                <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <Camera className="w-4 h-4" />
                </div>
                <p className="text-xs font-semibold text-slate-700">
                  Drag & drop multiple photos or <span className="text-emerald-600 underline">browse</span>
                </p>
                <p className="text-[10px] text-slate-400">
                  Attach multiple field, canopy, or close-up photos to DAA {obsForm.daa || '?'}
                </p>
              </div>
            </div>

            {/* Photo Thumbnails Grid */}
            {Array.isArray(obsForm.photos) && obsForm.photos.length > 0 && (
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 pt-1">
                {obsForm.photos.map((p, pIdx) => {
                  const pSrc = typeof p === 'string' ? p : (p.url || p.fileData);
                  return (
                    <div key={p.id || pIdx} className="relative group rounded-lg overflow-hidden border border-slate-200 aspect-square bg-slate-100">
                      <img src={pSrc} alt={`Obs photo ${pIdx + 1}`} className="w-full h-full object-cover" />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setObsForm(prev => ({
                              ...prev,
                              photos: prev.photos.filter((_, i) => i !== pIdx)
                            }));
                          }}
                          className="w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center hover:bg-red-700 shadow"
                          title="Remove photo"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <span className="absolute bottom-1 left-1 text-[8px] bg-black/60 text-white px-1 rounded font-bold pointer-events-none">
                        #{pIdx + 1}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Weather conditions at observation */}
          <div className="border rounded-xl p-3 bg-slate-50 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-600 uppercase flex items-center gap-1"><CloudRain className="w-3.5 h-3.5 text-blue-500" />Weather at Observation</p>
              {activeTrial?.Lat && activeTrial?.Lon && (
                <button type="button" onClick={() => fetchObsWeather(obsForm.date)}
                  className="text-xs px-2 py-1 bg-blue-100 text-blue-700 rounded font-semibold hover:bg-blue-200 flex items-center gap-1">
                  <RefreshCw className="w-3 h-3" /> Auto-fetch
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Temp (°C)</label>
                <input type="number" step="0.1" value={obsForm.weatherTemp} onChange={e => setObsForm(p=>({...p,weatherTemp:e.target.value}))} placeholder="e.g. 24" className="w-full px-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Humidity (%)</label>
                <input type="number" min="0" max="100" value={obsForm.weatherHumidity} onChange={e => setObsForm(p=>({...p,weatherHumidity:e.target.value}))} placeholder="e.g. 65" className="w-full px-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Wind (km/h)</label>
                <input type="number" min="0" step="0.1" value={obsForm.weatherWind} onChange={e => setObsForm(p=>({...p,weatherWind:e.target.value}))} placeholder="e.g. 8" className="w-full px-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Rain (mm)</label>
                <input type="number" min="0" step="0.1" value={obsForm.weatherRain} onChange={e => setObsForm(p=>({...p,weatherRain:e.target.value}))} placeholder="e.g. 0" className="w-full px-2 py-1.5 text-xs border rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400" />
              </div>
            </div>
            {/* Live Spray Weather & Rainfastness Risk Preview */}
            <div className="mt-2">
              <SprayWeatherRiskBadge
                weather={{
                  temp: obsForm.weatherTemp,
                  humidity: obsForm.weatherHumidity,
                  wind: obsForm.weatherWind,
                  rain: obsForm.weatherRain
                }}
                formulation={activeTrial?.FormulationName || activeTrial?.FormulationID}
                activeCategory={activeTrial?.Category || state?.activeCategory}
                compact={true}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Growth Stage (BBCH)</label>
            <select value={obsForm.bbchStage || ''} onChange={e => setObsForm({...obsForm, bbchStage: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400 mb-3">
              <option value="">— Select Growth Stage —</option>
              {BBCH_STAGES.map(s => <option key={s.value} value={s.label}>{s.label}</option>)}
            </select>
          </div>

          {/* Task 56: Phytotoxicity fields */}
          <div className="border border-amber-200 rounded-xl p-3 bg-amber-50 space-y-3">
            <p className="text-xs font-bold text-amber-700 uppercase flex items-center gap-1"><Leaf className="w-3.5 h-3.5" /> Crop Injury / Phytotoxicity (optional)</p>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Crop Injury / Phytotoxicity (%)</label>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={obsForm.phytotoxicityPct !== '' && obsForm.phytotoxicityPct != null ? obsForm.phytotoxicityPct : 0}
                  onChange={e => setObsForm(p => ({...p, phytotoxicityPct: e.target.value}))}
                  className="flex-1 accent-amber-500"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={obsForm.phytotoxicityPct || ''}
                  onChange={e => setObsForm(p => ({...p, phytotoxicityPct: e.target.value}))}
                  className="w-16 px-2 py-1 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 text-center"
                  placeholder="0"
                />
                <span className="text-xs text-amber-700 font-semibold">%</span>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Phytotoxicity Notes</label>
              <textarea
                rows="2"
                value={obsForm.phytotoxicityNotes || ''}
                onChange={e => setObsForm(p => ({...p, phytotoxicityNotes: e.target.value}))}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
                placeholder="Describe symptoms, affected area, etc."
              />
            </div>
          </div>

          {/* Institutional / Regulatory R&D Sampling (Miklens Bio Standard) */}
          <details className="border border-emerald-200 rounded-xl bg-emerald-50/50 p-3 group">
            <summary className="text-xs font-bold text-emerald-800 uppercase flex items-center justify-between cursor-pointer select-none">
              <span className="flex items-center gap-1.5">
                <span>📋</span> Institutional Regulatory Data (5 Quadrats, Biomass, 0–10 Scale)
              </span>
              <span className="text-[10px] text-emerald-600 font-normal">Optional</span>
            </summary>
            <div className="mt-3 space-y-3 pt-2 border-t border-emerald-100">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Direct Weed Mortality (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    value={obsForm.weedMortalityPct || ''}
                    onChange={e => setObsForm(p => ({ ...p, weedMortalityPct: e.target.value }))}
                    placeholder="e.g. 90.0"
                    className="w-full px-2.5 py-1.5 text-xs border rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">0–10 Crop Phytotoxicity Score</label>
                  <input
                    type="number"
                    min="0"
                    max="10"
                    step="0.1"
                    value={obsForm.phytotoxicityScore10 || ''}
                    onChange={e => setObsForm(p => ({ ...p, phytotoxicityScore10: e.target.value }))}
                    placeholder="e.g. 4.0"
                    className="w-full px-2.5 py-1.5 text-xs border rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Weed Fresh Biomass (g/m²)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={obsForm.freshBiomassGrams || ''}
                    onChange={e => setObsForm(p => ({ ...p, freshBiomassGrams: e.target.value }))}
                    placeholder="e.g. 332.45"
                    className="w-full px-2.5 py-1.5 text-xs border rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Weed Dry Biomass (g/m²)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={obsForm.dryBiomassGrams || ''}
                    onChange={e => setObsForm(p => ({ ...p, dryBiomassGrams: e.target.value }))}
                    placeholder="e.g. 78.62"
                    className="w-full px-2.5 py-1.5 text-xs border rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <p className="text-[10px] text-emerald-700 italic">
                * Note: If left blank, these values will be automatically modeled and derived from your standard % Weed Cover and % Phytotoxicity for the 15-page Miklens Bio Dossier.
              </p>
            </div>
          </details>

          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Notes</label>
            <textarea rows="2" value={obsForm.notes} onChange={e => setObsForm({...obsForm, notes: e.target.value})} className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
          </div>
          <div className="pt-3 flex justify-end gap-3 border-t">
            <button type="button" onClick={() => setIsObsModalOpen(false)} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">Cancel</button>
            <button type="submit" className="btn-primary px-5 py-2 rounded-lg text-sm font-semibold">Save Observation</button>
          </div>
        </form>
      </Modal>

      {/* ── QUICK ENTRY PARAMETER MODAL ── */}
      <Modal 
        isOpen={quickEditObs !== null} 
        onClose={() => setQuickEditObs(null)} 
        title={`Enter ${quickEditObs?.label || 'Parameter'}`}
      >
        <form onSubmit={handleSaveQuickEdit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">
              Value for DAA {quickEditObs?.obsIdx !== undefined && activeTrial ? (validateEfficacyData(safeJsonParse(activeTrial.EfficacyDataJSON, []), activeCategory, true)[quickEditObs.obsIdx]?.daa ?? '0') : ''}
            </label>
            <input
              type="number"
              step="0.1"
              autoFocus
              required
              value={quickEditObs?.value ?? ''}
              onChange={e => setQuickEditObs({ ...quickEditObs, value: e.target.value })}
              className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
          </div>
          <div className="pt-3 flex justify-end gap-3 border-t">
            <button type="button" onClick={() => setQuickEditObs(null)} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">Cancel</button>
            <button type="submit" className="btn-primary px-5 py-2 rounded-lg text-sm font-semibold">Save Parameter</button>
          </div>
        </form>
      </Modal>

      {/* ── CROPPER MODAL ── */}
      <CropperModal
        isOpen={cropperOpen}
        imageSrc={cropSource}
        onClose={() => { setCropperOpen(false); setCropSource(null); cropCallbackRef.current = null; }}
        onCropComplete={handleCropComplete}
      />

      {/* ── BASELINE WARNING DIALOG — Task 57 ── */}
      {baselineWarningOpen && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => { setBaselineWarningOpen(false); setPendingObsSave(null); }} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
                <span className="text-amber-600 text-xl">⚠</span>
              </div>
              <div>
                <h3 className="font-bold text-slate-800 text-base">No Pre-Spray Baseline Recorded</h3>
                <p className="text-sm text-slate-600 mt-1">
                  No pre-spray baseline observation (DAA = 0) has been recorded for this trial.
                  Recording a baseline is <strong>strongly recommended</strong> for accurate efficacy calculation.
                </p>
                <p className="text-sm text-slate-500 mt-2">Proceed without baseline?</p>
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2 border-t">
              <button
                type="button"
                onClick={() => { setBaselineWarningOpen(false); setPendingObsSave(null); }}
                className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={finalizePendingObsSave}
                className="px-4 py-2 text-sm font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600"
              >
                Proceed Without Baseline
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── PHOTO EDIT MODAL ── */}
      {photoEditModal && (typeof document !== 'undefined' ? createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-800 flex items-center gap-2"><Pencil className="w-4 h-4" /> Edit Photo</h3>
              <button onClick={() => setPhotoEditModal(null)} className="p-1.5 hover:bg-slate-100 rounded-lg"><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Label / Caption</label>
              <input type="text" value={photoEditModal.label} onChange={e => setPhotoEditModal(p => ({...p, label: e.target.value}))}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" placeholder="e.g. Pre-application, DAA 14" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Photo Date</label>
              <input type="datetime-local" value={photoEditModal.date} onChange={e => setPhotoEditModal(p => ({...p, date: e.target.value}))}
                className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
            </div>
            <div className="flex justify-end gap-3 pt-2 border-t">
              <button onClick={() => setPhotoEditModal(null)} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">Cancel</button>
              <button onClick={handleSavePhotoEdit} className="btn-primary px-5 py-2 rounded-lg text-sm font-semibold">Save</button>
            </div>
          </div>
        </div>,
        document.body
      ) : null)}

      {/* ── PHOTO DATE PROMPT MODAL ── */}
      {pendingPhotoAnalysis && (() => {
        const targetTrialForPhoto = pendingPhotoAnalysis.targetTrial || activeTrial;
        const proj = projects.find(p => String(p.ID) === String(targetTrialForPhoto?.ProjectID));
        const isPotTrial = (targetTrialForPhoto?.TrialDesign === 'PotTrial' || targetTrialForPhoto?.TrialDesign === 'rcbd-pot' || !!targetTrialForPhoto?.PotLabel) || (proj?.Design === 'PotTrial' || proj?.Design === 'rcbd-pot');
        
        const SCIENTIFIC_FOCUS_TAGS = [
          { value: 'Whole Canopy (Standard)', label: 'Whole Canopy (Standard)', hint: 'Hold the camera parallel to the ground to avoid perspective bias for ground cover.' },
          { value: 'Leaf Close-up (Top / Adaxial)', label: 'Leaf Close-up (Top / Adaxial)', hint: 'Ensure leaf is centered and in focus. Avoid casting shadows with your hand or device.' },
          { value: 'Leaf Close-up (Underside / Abaxial)', label: 'Leaf Close-up (Underside / Abaxial)', hint: 'Turn the leaf over and shield it from direct sunlight to capture spores, eggs, or mites clearly.' },
          { value: 'Leaf Close-up (New Growth)', label: 'Leaf Close-up (New Growth)', hint: 'Take a high-detail close-up of young leaves at the top of the plant to detect immobile deficiencies (Iron/Calcium).' },
          { value: 'Leaf Close-up (Old Growth)', label: 'Leaf Close-up (Old Growth)', hint: 'Take a high-detail close-up of mature leaves near the bottom of the plant to detect mobile deficiencies (Nitrogen/Potassium).' },
          { value: 'Stem / Meristem Close-up', label: 'Stem / Meristem Close-up', hint: 'Focus directly on stems, node junctions, or growing tips. Avoid hand shadows.' },
          { value: 'Fruit / Produce Close-up', label: 'Fruit / Produce Close-up', hint: 'Ensure fruits/produce are centered and in focus. Avoid extreme glare.' }
        ];

        const PREFIX_REGEX = /^(Plant \d+ \(Pot [A-Z]\)|Pot [a-zA-Z0-9_\-\s]+) - /;
        const potObsMode = proj?.PotObsMode || targetTrialForPhoto?.PotObsMode || 'row-wise';
        const autoPotPrefix = isPotTrial ? getAutomaticPotPrefix(targetTrialForPhoto, state.trials) : '';
        const defaultTag = isPotTrial 
          ? (autoPotPrefix 
              ? `${autoPotPrefix} - Whole Canopy (Standard)` 
              : (potObsMode === 'pot-wise' 
                  ? `Pot ${targetTrialForPhoto?.PotLabel || 'Single Pot'} - Whole Canopy (Standard)`
                  : 'Plant 1 (Pot A) - Whole Canopy (Standard)'))
          : 'Whole Canopy (Standard)';
        const currentTag = pendingPhotoAnalysis.tag || defaultTag;

        const modalContent = (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3 sm:p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-800 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-violet-500" /> Photo details & setup
                </h3>
                <button onClick={() => setPendingPhotoAnalysis(null)} className="p-1.5 hover:bg-slate-100 rounded-lg"><X className="w-4 h-4" /></button>
              </div>
              <p className="text-xs text-slate-500 font-semibold">"For best results, upload photos from different representative plants within this observation unit."</p>
              
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Photo Date</label>
                <input type="datetime-local"
                  value={pendingPhotoAnalysis.date}
                  onChange={e => setPendingPhotoAnalysis(p => ({ ...p, date: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400" />
              </div>

              {isPotTrial && potObsMode !== 'pot-wise' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Target Pot</label>
                  <select
                    value={(() => {
                      const potMatch = currentTag.match(/Plant \d+ \(Pot [A-Z]\)/);
                      return potMatch ? potMatch[0] : 'General';
                    })()}
                    onChange={e => {
                      const selectedPot = e.target.value;
                      const potMatch = currentTag.match(/Plant \d+ \(Pot [A-Z]\)/);
                      const currentFocus = potMatch ? currentTag.replace(`${potMatch[0]} - `, '') : currentTag;
                      const newTag = selectedPot === 'General' ? currentFocus : `${selectedPot} - ${currentFocus}`;
                      setPendingPhotoAnalysis(p => ({ ...p, tag: newTag }));
                    }}
                    className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white text-slate-800 font-medium"
                  >
                    <option value="General">General / All Pots</option>
                    {(() => {
                      let potCount = null;
                      if (targetTrialForPhoto?.PotLabel) {
                        const m = targetTrialForPhoto.PotLabel.match(/(\d+)\s*Pots?/i);
                        if (m) potCount = parseInt(m[1], 10);
                      }
                      if (!potCount || isNaN(potCount)) {
                        if (potObsMode === 'column-wise' && proj) {
                          const blocksCount = parseInt(proj.PotBlocks) || 3;
                          potCount = Math.floor((parseInt(proj.PotRows) || 9) / blocksCount);
                        } else if (potObsMode === 'row-wise' && proj) {
                          potCount = parseInt(proj.PotCols) || 4;
                        }
                      }
                      if (!potCount || isNaN(potCount) || potCount < 1) {
                        potCount = 3;
                      }
                      const options = [];
                      for (let idx = 0; idx < potCount; idx++) {
                        const potLetter = String.fromCharCode(65 + idx);
                        const val = `Plant ${idx + 1} (Pot ${potLetter})`;
                        options.push(
                          <option key={val} value={val}>Plant {idx + 1} (Pot {potLetter})</option>
                        );
                      }
                      return options;
                    })()}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">Photo Tag / Focus Type</label>
                <select
                  value={currentTag.replace(PREFIX_REGEX, '')}
                  onChange={e => {
                    const selectedFocus = e.target.value;
                    const prefixMatch = currentTag.match(PREFIX_REGEX);
                    const prefix = prefixMatch ? prefixMatch[0] : '';
                    setPendingPhotoAnalysis(p => ({ ...p, tag: `${prefix}${selectedFocus}` }));
                  }}
                  className="w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white text-slate-800 font-medium"
                >
                  {SCIENTIFIC_FOCUS_TAGS.map(f => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              </div>

              {(() => {
                const matchingFocus = SCIENTIFIC_FOCUS_TAGS.find(f => currentTag.includes(f.value));
                if (matchingFocus) {
                  return (
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-800 space-y-1">
                      <div className="font-bold text-blue-600 flex items-center gap-1">📸 Camera Capture Guide:</div>
                      <div>{matchingFocus.hint}</div>
                    </div>
                  );
                }
                return null;
              })()}

              {targetTrialForPhoto?.Date && pendingPhotoAnalysis.date ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-800">
                  DAA: <strong>{Math.max(0, Math.round((new Date(pendingPhotoAnalysis.date) - new Date(targetTrialForPhoto.Date)) / 86400000))}</strong> days after application
                  {targetTrialForPhoto?.Lat && targetTrialForPhoto?.Lon && <span className="ml-2 text-emerald-600">• Weather will be auto-fetched</span>}
                </div>
              ) : null}

              <div className="flex justify-end gap-3 pt-2 border-t sticky bottom-0 bg-white pb-1">
                <button onClick={() => setPendingPhotoAnalysis(null)} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium">Cancel</button>
                <button
                  onClick={() => {
                    const { dataUrl, date, targetTrial, tag } = pendingPhotoAnalysis;
                    setPendingPhotoAnalysis(null);
                    saveAndAnalyzePhoto(dataUrl, date, targetTrial, tag || defaultTag);
                  }}
                  className="px-5 py-2 rounded-lg text-sm font-semibold bg-violet-600 text-white hover:bg-violet-700 flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5" /> Analyse Photo
                </button>
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
      })()}

      {/* ── BATCH PHOTO REVIEW & SETUP MODAL (Multi-Pot Continuous Camera Captures) ── */}
      {pendingBatchPhotos && pendingBatchPhotos.length > 0 && (() => {
        const firstTrial = pendingBatchPhotos[0]?.targetTrial || activeTrial;
        const targetProj = (projects || []).find(p => String(p.ID) === String(firstTrial?.ProjectID));
        
        // Find all project trials or general trials for target pot selection
        const candidateTrials = firstTrial?.ProjectID
          ? (state.trials || []).filter(t => String(t.ProjectID) === String(firstTrial.ProjectID))
          : (state.trials || []);

        const sortedCandidates = [...candidateTrials].sort((a, b) => {
          const colA = a.PotCol != null ? parseInt(a.PotCol, 10) : 999;
          const colB = b.PotCol != null ? parseInt(b.PotCol, 10) : 999;
          if (colA !== colB) return colA - colB;
          const rowA = a.PotRow != null ? parseInt(a.PotRow, 10) : (parseInt(a.PlotNumber, 10) || 0);
          const rowB = b.PotRow != null ? parseInt(b.PotRow, 10) : (parseInt(b.PlotNumber, 10) || 0);
          return rowA - rowB;
        });

        const updateBatchItem = (index, updates) => {
          setPendingBatchPhotos(prev => {
            if (!prev) return prev;
            const next = [...prev];
            next[index] = { ...next[index], ...updates };
            return next;
          });
        };

        const applyDateToAll = (newDate) => {
          if (!newDate) return;
          setPendingBatchPhotos(prev => (prev ? prev.map(p => ({ ...p, date: newDate })) : null));
          window.dispatchEvent(new CustomEvent('app:toast', {
            detail: { msg: `Applied date to all ${pendingBatchPhotos.length} photos`, type: 'info' }
          }));
        };

        const applyFocusTagToAll = (newFocus) => {
          if (!newFocus) return;
          setPendingBatchPhotos(prev => (
            prev ? prev.map(p => {
              const prefixMatch = (p.tag || '').match(FOCUS_PREFIX_REGEX);
              const prefix = prefixMatch ? prefixMatch[0] : '';
              return { ...p, tag: `${prefix}${newFocus}` };
            }) : null
          ));
          window.dispatchEvent(new CustomEvent('app:toast', {
            detail: { msg: `Applied tag "${newFocus}" to all photos`, type: 'info' }
          }));
        };

        const handleSaveAll = () => {
          const batch = [...pendingBatchPhotos];
          // Close the modal immediately so the user can keep working
          setPendingBatchPhotos(null);

          window.dispatchEvent(new CustomEvent('app:toast', {
            detail: {
              msg: `Saving ${batch.length} photo${batch.length > 1 ? 's' : ''} in background — you can keep working!`,
              type: 'info'
            }
          }));

          // Non-blocking sequential background saves with per-item yield to keep UI smooth
          let savedCount = 0;
          const saveNext = async (idx) => {
            if (idx >= batch.length) {
              window.dispatchEvent(new CustomEvent('app:toast', {
                detail: {
                  msg: `✅ All ${batch.length} photo${batch.length > 1 ? 's' : ''} saved & analysed!`,
                  type: 'success'
                }
              }));
              setTimeout(() => runAutoPhotoHealer(false), 1500);
              return;
            }
            const item = batch[idx];
            try {
              await saveAndAnalyzePhoto(item.dataUrl, item.date, item.targetTrial, item.tag);
              savedCount++;
            } catch (e) {
              console.warn('[handleSaveAll] Photo save failed for index', idx, e);
            }
            // Yield to browser event loop (keeps UI interactive), then save next
            // First item: 100ms delay; subsequent items: 1600ms (respects Google 15 RPM free-tier)
            setTimeout(() => saveNext(idx + 1), idx === 0 ? 100 : 1600);
          };

          // Kick off the chain without awaiting — fully non-blocking
          saveNext(0);
        };

        const batchModalContent = (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-2 sm:p-4 animate-fade-in backdrop-blur-xs">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92dvh] sm:max-h-[94dvh] flex flex-col overflow-hidden border border-slate-200">
              
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-violet-600 text-white flex items-center justify-center shadow-xs">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-extrabold text-base sm:text-lg text-slate-900 tracking-tight">
                        Batch Photo Review & Setup
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-violet-100 text-violet-800 border border-violet-200">
                        {pendingBatchPhotos.length} {pendingBatchPhotos.length === 1 ? 'Photo' : 'Photos'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-medium hidden sm:block">
                      Crop photos, adjust date/time, reassign plots, or retake/discard photos before saving.
                    </p>
                  </div>
                </div>
                <button 
                  onClick={() => {
                    if (window.confirm(`Discard all ${pendingBatchPhotos.length} captured photo(s) in this batch?`)) {
                      setPendingBatchPhotos(null);
                    }
                  }}
                  className="p-1.5 hover:bg-slate-200/70 rounded-lg text-slate-500 hover:text-slate-800 transition"
                  title="Discard Batch & Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Quick Batch Toolbar: Apply Date or Tag to All */}
              <div className="px-5 py-2.5 bg-violet-50/60 border-b border-violet-100/80 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-violet-900 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-violet-600" /> Apply to All:
                  </span>
                  <div className="flex items-center gap-1">
                    <input 
                      type="datetime-local"
                      id="bulk-batch-date"
                      defaultValue={pendingBatchPhotos[0]?.date}
                      className="px-2 py-1 text-xs border border-violet-200 rounded-md bg-white text-slate-800 focus:outline-none focus:ring-1 focus:ring-violet-500"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const input = document.getElementById('bulk-batch-date');
                        if (input && input.value) applyDateToAll(input.value);
                      }}
                      className="px-2 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white font-semibold transition active:scale-95"
                    >
                      Set Date
                    </button>
                  </div>

                  <div className="flex items-center gap-1 ml-1 sm:ml-3">
                    <select
                      id="bulk-batch-tag"
                      className="px-2 py-1 text-xs border border-violet-200 rounded-md bg-white text-slate-800 focus:outline-none focus:ring-1 focus:ring-violet-500 font-medium"
                    >
                      {SCIENTIFIC_FOCUS_TAGS.map(f => (
                        <option key={f.value} value={f.value}>{f.label}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const sel = document.getElementById('bulk-batch-tag');
                        if (sel && sel.value) applyFocusTagToAll(sel.value);
                      }}
                      className="px-2 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white font-semibold transition active:scale-95"
                    >
                      Set Tag
                    </button>
                  </div>
                </div>
              </div>

              {/* Scrollable Photo Cards List */}
              <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-3.5 bg-slate-50/50">
                {pendingBatchPhotos.map((item, idx) => {
                  const targetTrial = item.targetTrial;
                  const itemProj = (projects || []).find(p => String(p.ID) === String(targetTrial?.ProjectID));
                  const isPotTrial = (targetTrial?.TrialDesign === 'PotTrial' || targetTrial?.TrialDesign === 'rcbd-pot' || !!targetTrial?.PotLabel) || (itemProj?.Design === 'PotTrial' || itemProj?.Design === 'rcbd-pot');
                  const potObsMode = itemProj?.PotObsMode || targetTrial?.PotObsMode || 'row-wise';
                  const currentTag = item.tag || 'Whole Canopy (Standard)';
                  const currentFocus = currentTag.replace(FOCUS_PREFIX_REGEX, '');

                  // Calculate DAA
                  let daaDays = 0;
                  if (targetTrial?.Date && item.date) {
                    const diff = new Date(item.date) - new Date(targetTrial.Date);
                    if (!isNaN(diff)) daaDays = Math.max(0, Math.round(diff / 86400000));
                  }

                  return (
                    <div 
                      key={item.id || idx}
                      className="bg-white border border-slate-200 hover:border-violet-300 rounded-xl p-3.5 shadow-xs transition"
                    >
                      {/* Card Header: Badge, Plot Label & Treatment Name, Discard & Retake */}
                      <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100 gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-5 h-5 rounded-full bg-slate-800 text-white text-[11px] font-black flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <span className="font-extrabold text-xs sm:text-sm text-slate-800 truncate">
                            {targetTrial?.PotLabel ? `🪴 Pot ${targetTrial.PotLabel}` : `Plot ${targetTrial?.PlotNumber || (idx + 1)}`}
                            <span className="font-normal text-slate-600 ml-1.5">
                              • {targetTrial?.FormulationName || 'Untreated Control'}
                            </span>
                            {targetTrial?.Block && (
                              <span className="text-[11px] font-semibold text-slate-400 ml-1">
                                (Block {targetTrial.Block}{targetTrial?.Replication ? ` · Rep ${targetTrial.Replication}` : ''})
                              </span>
                            )}
                          </span>
                        </div>

                        {/* Right: Retake & Discard Buttons */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setRetakingBatchIndex(idx);
                              quickActionTrialRef.current = targetTrial;
                              setActiveTrial(targetTrial);
                              setIsCameraOpen(true);
                            }}
                            className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 border border-sky-200 flex items-center gap-1 transition active:scale-95"
                            title="Re-open camera to retake photo for this pot"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Retake</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setPendingBatchPhotos(prev => {
                                const next = prev.filter((_, i) => i !== idx);
                                return next.length > 0 ? next : null;
                              });
                            }}
                            className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 flex items-center gap-1 transition active:scale-95"
                            title="Discard this photo from batch"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Discard</span>
                          </button>
                        </div>
                      </div>

                      {/* Card Body: Thumbnail & Details Inputs */}
                      <div className="flex flex-col sm:flex-row gap-3.5">
                        
                        {/* Thumbnail & Crop Button */}
                        <div className="flex sm:flex-col items-center gap-2 shrink-0">
                          <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-lg border border-slate-200 overflow-hidden bg-slate-900 shadow-inner group">
                            <img 
                              src={item.dataUrl} 
                              alt={`Capture ${idx + 1}`} 
                              className="w-full h-full object-cover" 
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              openCropperFor(item.dataUrl, (croppedUrl) => {
                                updateBatchItem(idx, { dataUrl: croppedUrl });
                              });
                            }}
                            className="px-3 py-1.5 sm:w-full rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95"
                            title="Crop & zoom photo"
                          >
                            <Crop className="w-3.5 h-3.5 text-violet-600" />
                            <span>Crop</span>
                          </button>
                        </div>

                        {/* Input Options Grid */}
                        <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
                          
                          {/* Target Pot / Plot Reassignment */}
                          <div className="sm:col-span-2">
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                              Target Plot / Pot
                            </label>
                            <select
                              value={targetTrial?.ID || ''}
                              onChange={(e) => {
                                const newId = e.target.value;
                                const selectedTrial = candidateTrials.find(t => String(t.ID) === String(newId));
                                if (selectedTrial) {
                                  const autoPrefix = isPotTrial ? getAutomaticPotPrefix(selectedTrial, state.trials) : '';
                                  const updatedTag = autoPrefix ? `${autoPrefix} - ${currentFocus}` : currentFocus;
                                  updateBatchItem(idx, {
                                    targetTrial: selectedTrial,
                                    potLabel: selectedTrial.PotLabel || selectedTrial.PlotNumber,
                                    tag: updatedTag
                                  });
                                }
                              }}
                              className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-400"
                            >
                              {sortedCandidates.map(cTrial => {
                                const pLabel = cTrial.PotLabel ? `Pot ${cTrial.PotLabel}` : `Plot ${cTrial.PlotNumber || cTrial.ID}`;
                                const repStr = cTrial.Block ? ` · Block ${cTrial.Block}` : '';
                                const formStr = cTrial.FormulationName || 'Untreated Control';
                                return (
                                  <option key={cTrial.ID} value={cTrial.ID}>
                                    {pLabel} - {formStr}{repStr}
                                  </option>
                                );
                              })}
                            </select>
                          </div>

                          {/* Date & Time Input */}
                          <div>
                            <div className="flex items-center justify-between mb-1">
                              <label className="text-[10px] font-bold text-slate-500 uppercase">
                                Photo Date & Time
                              </label>
                              {targetTrial?.Date && (
                                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                                  DAA: {daaDays}d
                                </span>
                              )}
                            </div>
                            <input 
                              type="datetime-local"
                              value={item.date}
                              onChange={e => updateBatchItem(idx, { date: e.target.value })}
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-400"
                            />
                          </div>

                          {/* Sub-Plant Selection (if Pot Trial with multiple plants) */}
                          {isPotTrial && potObsMode !== 'pot-wise' ? (
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                                Target Plant / Pot Letter
                              </label>
                              <select
                                value={(() => {
                                  const potMatch = currentTag.match(/Plant \d+ \(Pot [A-Z]\)/);
                                  return potMatch ? potMatch[0] : 'General';
                                })()}
                                onChange={e => {
                                  const selectedPlant = e.target.value;
                                  const newTag = selectedPlant === 'General' ? currentFocus : `${selectedPlant} - ${currentFocus}`;
                                  updateBatchItem(idx, { tag: newTag });
                                }}
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-400 font-medium"
                              >
                                <option value="General">General / All Pots</option>
                                {(() => {
                                  // Smart potCount: derive from project randomization data
                                  // Priority: PotLabel regex → project PotCols/PotRows → sibling trial count → default 3
                                  let potCount = null;

                                  // 1. Try to read from PotLabel of the trial itself (e.g. "3 Pots")
                                  if (targetTrial?.PotLabel) {
                                    const m = targetTrial.PotLabel.match(/(\d+)\s*Pots?/i);
                                    if (m) potCount = parseInt(m[1], 10);
                                  }

                                  // 2. Try project randomization settings (PotRows = plants per column)
                                  if (!potCount) {
                                    const itemProj = (projects || []).find(p => String(p.ID) === String(targetTrial?.ProjectID));
                                    if (itemProj) {
                                      const projPotRows = parseInt(itemProj.PotRows || itemProj.potRows || 0, 10);
                                      const projPotCols = parseInt(itemProj.PotCols || itemProj.potCols || 0, 10);
                                      if (projPotRows > 0) potCount = projPotRows;
                                      else if (projPotCols > 0) potCount = projPotCols;
                                    }
                                  }

                                  // 3. Fall back: count sibling trials in same project (each = one pot)
                                  if (!potCount) {
                                    const siblings = candidateTrials.filter(t => String(t.ProjectID) === String(targetTrial?.ProjectID));
                                    if (siblings.length > 0) potCount = siblings.length;
                                  }

                                  // 4. Final default + safety cap (A-Z labeling supports up to 26)
                                  if (!potCount || potCount < 1) potCount = 3;
                                  potCount = Math.min(potCount, 26);

                                  const opts = [];
                                  for (let pIdx = 0; pIdx < potCount; pIdx++) {
                                    const potLetter = String.fromCharCode(65 + pIdx);
                                    const val = `Plant ${pIdx + 1} (Pot ${potLetter})`;
                                    opts.push(<option key={val} value={val}>{val}</option>);
                                  }
                                  return opts;
                                })()}
                              </select>
                            </div>
                          ) : null}

                          {/* Focus Tag Selection */}
                          <div className={isPotTrial && potObsMode !== 'pot-wise' ? '' : 'sm:col-span-1'}>
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                              Scientific Focus Tag
                            </label>
                            <select
                              value={currentFocus}
                              onChange={e => {
                                const selectedFocus = e.target.value;
                                const prefixMatch = currentTag.match(FOCUS_PREFIX_REGEX);
                                const prefix = prefixMatch ? prefixMatch[0] : '';
                                updateBatchItem(idx, { tag: `${prefix}${selectedFocus}` });
                              }}
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-400 font-medium"
                            >
                              {SCIENTIFIC_FOCUS_TAGS.map(f => (
                                <option key={f.value} value={f.value}>{f.label}</option>
                              ))}
                            </select>
                          </div>

                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Modal Footer: Save & Analyse All, Add More Pots, and Discard All */}
              <div className="px-4 py-3 sm:px-5 sm:py-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 sticky bottom-0 z-10 shadow-[0_-2px_12px_rgba(0,0,0,0.07)] shrink-0">
                <button
                  type="button"
                  onClick={handleSaveAll}
                  className="order-1 sm:order-2 w-full sm:w-auto justify-center px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-gradient-to-r from-violet-600 to-emerald-600 hover:from-violet-700 hover:to-emerald-700 text-white shadow-md flex items-center gap-2 active:scale-95 transition"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Save & Analyse All ({pendingBatchPhotos.length} {pendingBatchPhotos.length === 1 ? 'Photo' : 'Photos'})</span>
                </button>

                <div className="order-2 sm:order-1 flex items-center justify-between sm:justify-start gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Discard all ${pendingBatchPhotos.length} captured photo(s)?`)) {
                        setPendingBatchPhotos(null);
                      }
                    }}
                    className="px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 rounded-lg border border-transparent hover:border-red-200 transition"
                  >
                    Discard All
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      // Keep current batch intact and reopen camera to snap additional pots
                      setIsCameraOpen(true);
                    }}
                    className="px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 rounded-lg border border-slate-300 flex items-center gap-1.5 transition active:scale-95"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add More Pots</span>
                  </button>
                </div>
              </div>

            </div>
          </div>
        );
        return typeof document !== 'undefined' ? createPortal(batchModalContent, document.body) : batchModalContent;
      })()}

      {/* ── BULK QR CARD PRINT MODAL ── */}
      {isBulkQrModalOpen && (typeof document !== 'undefined' ? createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3 sm:p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg text-slate-800 flex items-center gap-2">
                <Printer className="w-5 h-5 text-emerald-600" />
                Print QR Cards
                <span className="text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full text-sm">{selectedForBulk.size} trials</span>
              </h3>
              <button onClick={() => setIsBulkQrModalOpen(false)} className="p-1.5 hover:bg-slate-100 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-2">Card Size</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { value: 'id-card', label: 'ID Card', desc: '85×54mm' },
                    { value: 'a6', label: 'A6', desc: '148×105mm' },
                    { value: 'a4', label: 'A4', desc: '210×297mm' },
                  ].map(opt => (
                    <button
                      key={opt.value}
                      onClick={() => setQrCardSize(opt.value)}
                      className={`p-3 rounded-lg border text-left transition ${qrCardSize === opt.value ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 hover:border-emerald-300'}`}
                    >
                      <div className="font-semibold text-sm text-slate-700">{opt.label}</div>
                      <div className="text-xs text-slate-500">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 uppercase mb-2">Print Sequence / Order</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    { 
                      value: 'column', 
                      label: 'By Column / Treatment (Lane Order)', 
                      desc: 'Col 1 (All Pots/Reps) → Col 2 → Col 3 (Recommended)',
                      icon: '🪴'
                    },
                    { 
                      value: 'row', 
                      label: 'By Row / Replication (Cross-Lane)', 
                      desc: 'Row 1 (All Cols) → Row 2 (All Cols)...',
                      icon: '📐'
                    },
                    { 
                      value: 'plot', 
                      label: 'By Plot Number', 
                      desc: 'Plot 1 → Plot 2 → Plot 3...',
                      icon: '🔢'
                    },
                  ].map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setQrPrintOrder(opt.value)}
                      className={`p-2.5 rounded-lg border text-left transition ${qrPrintOrder === opt.value ? 'border-emerald-500 bg-emerald-50 ring-1 ring-emerald-500' : 'border-slate-200 hover:border-emerald-300 bg-white'}`}
                    >
                      <div className="font-bold text-xs text-slate-800 flex items-center gap-1.5">
                        <span>{opt.icon}</span>
                        <span>{opt.label}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-slate-50 rounded-lg p-3 space-y-2">
                <label className="block text-xs font-semibold text-slate-600 uppercase">Include Parameters</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { key: 'formulationName', label: 'Formulation Name' },
                    { key: 'investigator', label: 'Investigator' },
                    { key: 'date', label: 'Trial Date' },
                    { key: 'dosage', label: 'Dosage' },
                    { key: 'targetField', label: 'Target Value' },
                    { key: 'location', label: 'Location' },
                    { key: 'designDetails', label: 'Layout (Block/Plot/Pot)' },
                    { key: 'trialId', label: 'Trial ID' },
                    { key: 'logo', label: 'Company Logo' },
                  ].map(field => (
                    <label key={field.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer hover:text-emerald-700">
                      <input
                        type="checkbox"
                        checked={qrFields[field.key]}
                        onChange={(e) => setQrFields(prev => ({ ...prev, [field.key]: e.target.checked }))}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 w-3.5 h-3.5"
                      />
                      <span>{field.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2 p-3 bg-amber-50 border border-amber-200 rounded-lg">
                <Info className="w-4 h-4 text-amber-600 shrink-0" />
                <p className="text-xs text-amber-700">
                  Make sure to allow popups for this site. QR codes will open in a new window ready for printing.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2 border-t">
              <button
                onClick={() => setIsBulkQrModalOpen(false)}
                className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                Cancel
              </button>
              <button
                onClick={() => { generateBulkQrCardsLegacy(); setIsBulkQrModalOpen(false); }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2 rounded-lg text-sm font-semibold flex items-center gap-2"
              >
                <Printer className="w-4 h-4" />
                Generate & Print
              </button>
            </div>
          </div>
        </div>,
        document.body
      ) : null)}

      {/* ── CAMERA ── */}
      {isCameraOpen && (() => {
        const currentTrial = quickActionTrialRef.current || activeTrial;
        const liveSettings = currentTrial ? safeJsonParse(currentTrial.LiveQRSettings, {}) : {};
        const initialAspect = liveSettings.cameraAspectRatio || '3:4';

        // Find and sort project trials so user can seamlessly navigate pots inside the camera
        const projectTrials = currentTrial?.ProjectID
          ? (state.trials || []).filter(t => String(t.ProjectID) === String(currentTrial.ProjectID))
          : [];

        const sortedProjectTrials = [...projectTrials].sort((a, b) => {
          const colA = a.PotCol != null ? parseInt(a.PotCol, 10) : 999;
          const colB = b.PotCol != null ? parseInt(b.PotCol, 10) : 999;
          if (colA !== colB) return colA - colB;
          const rowA = a.PotRow != null ? parseInt(a.PotRow, 10) : (parseInt(a.PlotNumber, 10) || 0);
          const rowB = b.PotRow != null ? parseInt(b.PotRow, 10) : (parseInt(b.PlotNumber, 10) || 0);
          return rowA - rowB;
        });

        return (
          <CameraCapture
            trial={currentTrial}
            trials={sortedProjectTrials}
            onSelectTrial={(nextTrial) => {
              // Update ref only while camera is open to avoid re-rendering 100+ trial cards behind the viewfinder on every snap
              quickActionTrialRef.current = nextTrial;
            }}
            onCapture={handleCapturePhoto}
            onClose={() => {
              setIsCameraOpen(false);
              setRetakingBatchIndex(null);
            }}
            initialAspectRatio={initialAspect}
            allowBurst={true}
            initialCaptures={
              // When retaking a specific photo, open camera fresh in single mode (no previous captures loaded)
              retakingBatchIndex !== null
                ? []
                : pendingBatchPhotos
                  ? pendingBatchPhotos.map(p => ({
                      id: p.id,
                      dataUrl: p.dataUrl,
                      targetTrial: p.targetTrial,
                      trialId: p.targetTrial?.ID,
                      potLabel: p.potLabel,
                      timestamp: p.date
                    }))
                  : []
            }
            onMultiCaptureDone={(captures) => {
              setIsCameraOpen(false);
              handleBatchCapturesDone(captures);
            }}
            onBurstCapture={(burstDataUrl, count, targetTrial) => {
              const trialToSave = targetTrial || currentTrial;
              const label = trialToSave?.PotLabel || trialToSave?.PlotNumber ? `Pot ${trialToSave?.PotLabel || trialToSave?.PlotNumber}` : `Photo #${count}`;
              window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: `${label} captured!`, type: 'info' } }));
              const now = new Date().toISOString();
              saveAndAnalyzePhoto(burstDataUrl, now, trialToSave, `Plot Plant ${count}`);
            }}
            onAspectChange={async (ratio) => {
              if (currentTrial) {
                const updatedSettings = { ...safeJsonParse(currentTrial.LiveQRSettings, {}), cameraAspectRatio: ratio };
                const updatedTrial = { ...currentTrial, LiveQRSettings: JSON.stringify(updatedSettings) };
                
                // Optimistic UI update
                updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
                if (activeTrial && activeTrial.ID === currentTrial.ID) {
                  setActiveTrial(updatedTrial);
                }
                
                try {
                  await updateTrial({ ID: currentTrial.ID, LiveQRSettings: updatedTrial.LiveQRSettings }, getAppState);
                } catch (e) {
                  console.warn("Failed to sync aspect ratio to Firebase", e);
                }
              }
            }}
          />
        );
      })()}

      {/* ── GRID WEED COVER TOOL ── */}
      {isGridOpen && (() => {
        const photos = safeJsonParse(activeTrial?.PhotoURLs, []);
        const lastPhoto = photos.length ? photos[photos.length - 1] : null;
        const imgUrl = lastPhoto?.url || lastPhoto?.fileData || null;
        const gridModal = (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-3 sm:p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90dvh] overflow-y-auto flex flex-col">
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
                <h2 className="font-bold text-slate-800 flex items-center gap-2">
                  <Grid className="w-4 h-4 text-blue-600" /> Grid {activeCategory === 'herbicide' ? 'Weed Cover' : catConfig.primaryMetric.label} Tool
                </h2>
                <button onClick={() => setIsGridOpen(false)} className="text-slate-400 hover:text-slate-600">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 flex-1">
                {!imgUrl && (
                  <p className="text-sm text-amber-600 bg-amber-50 rounded-lg px-3 py-2 mb-4">
                    No photo found for this trial. Upload a photo first, then use the Grid Tool to measure {activeCategory === 'herbicide' ? 'weed cover' : catConfig.primaryMetric.label.toLowerCase()}.
                  </p>
                )}
                <GridWeedCoverTool
                  imageUrl={imgUrl}
                  onUpdate={(data) => setGridCoverPct(data.cover ?? 0)}
                />
              </div>
              <div className="flex justify-end gap-2 px-5 py-4 border-t border-slate-200">
                <button onClick={() => setIsGridOpen(false)} className="px-4 py-2 text-sm rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50">
                  Cancel
                </button>
                <button
                  onClick={() => { handleGridResult(gridCoverPct); setGridCoverPct(0); }}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  Confirm Cover ({gridCoverPct}%)
                </button>
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' ? createPortal(gridModal, document.body) : gridModal;
      })()}

      {/* Photo Analyzer – AI bounding box overlay */}
      {/* ── Customise Report Columns Modal ── */}
      <TrialReportColumnsModal
        isOpen={customiseReportModalOpen}
        onClose={() => setCustomiseReportModalOpen(false)}
        detailTrial={detailTrial}
        projects={projects}
        activeCategory={activeCategory}
        reportFieldSelection={reportFieldSelection}
        setReportFieldSelection={setReportFieldSelection}
        pendingReportExport={pendingReportExport}
      />

      <PhotoAnalyzerView
        isOpen={photoAnalyzerOpen}
        onClose={() => { setPhotoAnalyzerOpen(false); setPhotoAnalyzerResults([]); setPhotoAnalyzerUrl(null); }}
        imageUrl={photoAnalyzerUrl}
        allPhotos={safeJsonParse(activeTrial?.PhotoURLs, [])}
        loading={photoAnalyzerLoading}
        results={photoAnalyzerResults}
        onApplyValue={(val) => {
          const primaryField = getPrimaryObservationField(activeCategory);
          setObsForm(prev => ({ ...prev, [primaryField]: val }));
        }}
        onSave={async (updatedBounds) => {
          setPhotoAnalyzerResults(updatedBounds);
          setWeedIdResult(updatedBounds);
          
          if (!activeTrial) return;
          const photos = safeJsonParse(activeTrial.PhotoURLs, []);
          const targetIdx = photos.findIndex(p => {
            const pSrc = typeof p === 'string' ? p : (p.fileData || p.url);
            return pSrc === photoAnalyzerUrl;
          });
          
          if (targetIdx !== -1) {
            const updatedPhotos = photos.map((p, idx) => {
              if (idx === targetIdx) {
                if (typeof p === 'string') {
                  const isDrive = p.includes('drive.google.com');
                  return {
                    [isDrive ? 'url' : 'fileData']: p,
                    bounds: updatedBounds
                  };
                } else {
                  return { ...p, bounds: updatedBounds };
                }
              }
              return p;
            });
            const updatedTrial = { ...activeTrial, PhotoURLs: JSON.stringify(updatedPhotos) };
            updateState({ trials: (getAppState().trials || state.trials || []).map(t => t.ID === updatedTrial.ID ? updatedTrial : t) });
            setActiveTrial(updatedTrial);
            try {
              await updateTrial({ ID: updatedTrial.ID, PhotoURLs: updatedTrial.PhotoURLs }, getAppState);
            } catch (dbErr) {
              console.error('Failed to save cached bounds:', dbErr);
            }
          }
        }}
        activeCategory={activeCategory}
      />

      <AppSharingModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        initialSharedWith={sharingTrial?.SharedWith || []}
        initialSharedWithEdit={sharingTrial?.SharedWithEdit || []}
        onSave={handleSaveSharing}
      />

      {pendingHarvestAiResult && (
        <Modal
          isOpen={true}
          onClose={() => setPendingHarvestAiResult(null)}
          title="AI Harvest Analysis Results"
        >
          <div className="space-y-4">
            <p className="text-xs text-slate-500">
              AI has completed the analysis. Please review the suggested values and confirm if you want to apply them:
            </p>
            
            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-lg border">
              {pendingHarvestAiResult.harvestDate && (
                <div className="col-span-2 border--1.5 mb-1">
                  <span className="font-semibold text-slate-500">Suggested Date:</span>{' '}
                  <span className="font-bold text-slate-800">{pendingHarvestAiResult.harvestDate}</span>
                </div>
              )}
              <div>
                <span className="font-semibold text-slate-500">Fruit Count:</span>{' '}
                <span className="font-bold text-slate-800">{pendingHarvestAiResult.fruitCount}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-500">Defects/Notes:</span>{' '}
                <span className="font-bold text-slate-800 truncate block">{pendingHarvestAiResult.defects || 'None'}</span>
              </div>
              <div className="col-span-2 border-t pt-2 mt-1">
                <p className="font-bold text-slate-700 mb-1 flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-purple-600" /> Suggested Weights (Needs Confirmation)
                </p>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="bg-emerald-50 border border-emerald-100 p-2 rounded">
                    <span className="block text-slate-500 font-semibold">Marketable Weight:</span>
                    <span className="text-emerald-700 font-bold text-sm">{pendingHarvestAiResult.marketableWeight} g</span>
                  </div>
                  <div className="bg-red-50 border border-red-100 p-2 rounded">
                    <span className="block text-slate-500 font-semibold">Unmarketable Weight:</span>
                    <span className="text-red-700 font-bold text-sm">{pendingHarvestAiResult.unmarketableWeight} g</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setPendingHarvestAiResult(null)}
                className="flex-1 py-2 border rounded-xl text-xs font-bold text-slate-600 bg-white hover:bg-slate-50 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setHarvestForm(prev => ({
                    ...prev,
                    harvestDate: pendingHarvestAiResult.harvestDate || prev.harvestDate || new Date().toISOString().split('T')[0],
                    actualFruitCount: pendingHarvestAiResult.fruitCount ?? prev.actualFruitCount,
                    actualMarketableWeight: pendingHarvestAiResult.marketableWeight ?? prev.actualMarketableWeight,
                    actualUnmarketableWeight: pendingHarvestAiResult.unmarketableWeight ?? prev.actualUnmarketableWeight,
                    notes: pendingHarvestAiResult.defects ? `${prev.notes ? prev.notes + ' | ' : ''}AI: ${pendingHarvestAiResult.defects}` : prev.notes
                  }));
                  setPendingHarvestAiResult(null);
                  window.dispatchEvent(new CustomEvent('app:toast', { detail: { msg: 'AI values applied successfully!', type: 'success' } }));
                }}
                className="flex-1 py-2 bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold rounded-xl shadow transition"
              >
                Accept Suggestions & Apply
              </button>
            </div>
          </div>
        </Modal>
      )}

      {quickPeekForm && (
        <FormulationQuickPeekModal
          isOpen={!!quickPeekForm}
          onClose={() => setQuickPeekForm(null)}
          formulation={quickPeekForm}
          allTrials={state.trials}
          ingredientsList={state.ingredients}
          activeCategory={activeCategory}
          onApplyTrialFilter={(filterVal) => setFilterFormulation(filterVal)}
        />
      )}

      {isVoiceScoutOpen && (
        <VoiceFieldScoutModal
          isOpen={isVoiceScoutOpen}
          onClose={() => setIsVoiceScoutOpen(false)}
          onApply={handleApplyVoiceScout}
          currentTrial={activeTrial}
          knownFormulations={formulations}
          activeCategory={activeCategory}
          knownTargets={Array.from(new Set(trials.map(t => t?.WeedSpecies || t?.DiseaseTarget || t?.PestTarget || t?.Target).filter(Boolean)))}
        />
      )}

      {activePhotoComparisonTrial && (
        <PhotoComparisonModal
          isOpen={!!activePhotoComparisonTrial}
          onClose={() => setActivePhotoComparisonTrial(null)}
          trial={activePhotoComparisonTrial}
        />
      )}

      {batchObsModalProject && (() => {
        const modalProj = batchObsModalProject.project || batchObsModalProject;
        const modalProjId = modalProj?.ID;
        const liveProjTrials = (state.trials || []).filter(t => String(t.ProjectID) === String(modalProjId));
        return (
          <ProjectBatchObservationModal
            isOpen={!!batchObsModalProject}
            onClose={() => setBatchObsModalProject(null)}
            project={modalProj}
            trialsList={liveProjTrials.length > 0 ? liveProjTrials : (batchObsModalProject.trials || groupedRcbdTrials.groups[modalProjId] || [])}
            activeCategory={modalProj?.Category || activeCategory}
            catConfig={catConfig}
            onSaveBatch={handleSaveBatchObservation}
            getAppState={getAppState}
          />
        );
      })()}

      {/* ── Trial Data Quality Doctor Modal ── */}
      {dataHealthModalData && (() => {
        const modalProj = dataHealthModalData.project;
        const modalProjId = modalProj?.ID;
        const liveProjTrials = (state.trials || []).filter(t => String(t.ProjectID) === String(modalProjId));
        const modalCat = modalProj?.Category || activeCategory;
        return (
          <ProjectDataHealthModal
            isOpen={!!dataHealthModalData}
            onClose={() => setDataHealthModalData(null)}
            project={modalProj}
            trialsList={liveProjTrials.length > 0 ? liveProjTrials : (dataHealthModalData.trials || [])}
            catConfig={getCategoryConfig(modalCat)}
            onSaveCorrection={handleSaveDataHealthCorrection}
            currentUserName={user?.displayName || user?.email || 'Agronomist'}
          />
        );
      })()}

      {batchAppModalData && (
        <BatchApplicationModal
          isOpen={!!batchAppModalData}
          onClose={() => setBatchAppModalData(null)}
          trialsList={batchAppModalData.trials || []}
          project={batchAppModalData.project}
          activeCategory={activeCategory}
          onSaveBatchApplication={handleSaveBatchApplication}
        />
      )}

      {/* ── AUTOMATIC BACKGROUND PHOTO AI HEALER STATUS ── */}
      {autoHealProgress && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900/95 backdrop-blur-md text-white px-4 py-3 rounded-2xl shadow-2xl border border-violet-500/40 flex items-center gap-3 animate-fade-in text-xs pointer-events-auto">
          <Sparkles className={`w-5 h-5 text-violet-400 shrink-0 ${isAutoHealingPaused ? '' : 'animate-spin'}`} />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-slate-100">
                {isAutoHealingPaused ? 'Auto-Analysis Paused' : 'Auto-Analyzing Photos'}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-500/20 text-violet-300 border border-violet-500/30">
                {autoHealProgress.current} / {autoHealProgress.total}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[200px]">
              {autoHealProgress.trialName ? `Analyzing ${autoHealProgress.trialName}...` : 'Auto-logging observations...'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 ml-2">
            <button
              onClick={() => {
                isPausedRef.current = !isPausedRef.current;
                setIsAutoHealingPaused(isPausedRef.current);
              }}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition"
              title={isAutoHealingPaused ? 'Resume auto-analysis' : 'Pause auto-analysis'}
            >
              {isAutoHealingPaused ? <Play className="w-3.5 h-3.5 text-emerald-400" /> : <Pause className="w-3.5 h-3.5 text-amber-400" />}
            </button>
            <button
              onClick={() => {
                isCancelledRef.current = true;
                setAutoHealProgress(null);
              }}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-red-400 transition"
              title="Stop auto-analysis"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
      <input ref={harvestFileRef} type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
    </div>
  );
}
