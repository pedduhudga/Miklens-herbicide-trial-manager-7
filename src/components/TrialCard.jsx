import React, { memo, useMemo, useCallback, useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, MapPin, FlaskConical, Activity, Image as ImageIcon, ChevronLeft, ChevronRight, Edit, MoreVertical, Eye, Copy, FolderOpen, FileDown, ScanLine, MonitorPlay, Archive, FileCode, FileSpreadsheet, Share2, BrainCircuit, Trash2, Camera, CheckCircle, Clock, Pencil, Sparkles, Maximize2, Minimize2, X, ShieldCheck, FileText, AlertTriangle, ArrowLeftRight, RotateCcw, Plus } from 'lucide-react';
import { safeJsonParse, formatInvestigatorName } from '../utils/helpers.js';
import { formatDateTime } from '../utils/dateUtils.js';
import { calculateEffectiveControlDays, getDetailedControlDaysInfo } from '../utils/trialLifecycle.js';
import { getCategoryConfig, getPrimaryObservationField, getObservationPrimaryValue, getEWRSScale, calculateEfficacy, computeTrialResultRating } from '../utils/categoryConfig.js';
import { canonicalizeWeedSpecies, getWeedBiology, getWeedEPPOCode } from '../utils/weedUtils.js';
import { useAuth } from '../hooks/useAuth.js';
import { getUserIdentifiers, isRecordOwnedByUser, hasSharedEditAccess } from '../utils/permissions.js';
import { resolvePhotoSrc, getPhotoThumbnailSrc, getDriveFileId, isPhotoMarkedBroken, markPhotoUrlBroken } from '../utils/photoUtils.js';
import { loadOfflinePhoto } from '../services/offlineStorage.js';
import { mergeHarvestPickingsWithEfficacy } from '../utils/harvestUtils.js';
import PhotoComparisonModal from './PhotoComparisonModal.jsx';

const RESULT_COLORS = {
  'Excellent': 'bg-emerald-100 text-emerald-700',
  'Good': 'bg-blue-100 text-blue-700',
  'Fair': 'bg-amber-100 text-amber-700',
  'Poor': 'bg-red-100 text-red-700',
  'Control': 'bg-purple-100 text-purple-700',
};

const BLOCK_COLORS = [
  { emoji: '🟢', bg: 'bg-emerald-50', border: 'border-emerald-300', text: 'text-emerald-700', ring: 'ring-emerald-200' },
  { emoji: '🔵', bg: 'bg-blue-50', border: 'border-blue-300', text: 'text-blue-700', ring: 'ring-blue-200' },
  { emoji: '🟣', bg: 'bg-purple-50', border: 'border-purple-300', text: 'text-purple-700', ring: 'ring-purple-200' },
  { emoji: '🟠', bg: 'bg-orange-50', border: 'border-orange-300', text: 'text-orange-700', ring: 'ring-orange-200' },
  { emoji: '🔴', bg: 'bg-red-50', border: 'border-red-300', text: 'text-red-700', ring: 'ring-red-200' },
  { emoji: '🟡', bg: 'bg-yellow-50', border: 'border-yellow-300', text: 'text-yellow-700', ring: 'ring-yellow-200' },
];

const RESULT_BORDER_COLORS = {
  'Excellent': 'border-l-4 border-emerald-500',
  'Good': 'border-l-4 border-blue-500',
  'Fair': 'border-l-4 border-amber-500',
  'Poor': 'border-l-4 border-red-500',
  '': 'border-l-4 border-slate-200',
};

function ResultBadge({ result, ewrs, autoRating, onApplySuggested, isEditable, isBaselineOnly }) {
  const isBaseline = !result && isBaselineOnly;
  const style = RESULT_COLORS[result] || (isBaseline ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-slate-100 text-slate-600 border-slate-200');
  const label = result || (isBaseline ? 'Unrated (Baseline Only)' : 'Unrated');
  return (
    <div className="inline-flex items-center gap-1.5 flex-wrap">
      <span 
        className={`text-[10px] font-bold px-2 py-0.5 rounded border ${style}`}
        title={isBaseline ? 'Only pre-treatment baseline observation recorded. Log post-application observations or use Rate buttons above to set rating.' : undefined}
      >
        {label}
      </span>
      {ewrs && ewrs.score != null && (
        <span 
          className={`text-[9px] font-bold px-1.5 py-0.5 rounded shadow-xs ${ewrs.badgeColor}`}
          title={ewrs.description || `EWRS Rating Scale (1-9): ${ewrs.grade}`}
        >
          {ewrs.shortLabel}
        </span>
      )}
      {!result && autoRating && (
        <span 
          className="text-[9px] bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded font-semibold flex items-center gap-1 cursor-pointer hover:bg-indigo-100 transition"
          title={`Scientific auto-recommendation: ${autoRating}. ${isEditable ? 'Click to apply.' : ''}`}
          onClick={isEditable && onApplySuggested ? (e) => { e.stopPropagation(); onApplySuggested(autoRating); } : undefined}
        >
          <Sparkles className="w-2.5 h-2.5 text-indigo-500" />
          Auto: {autoRating}
        </span>
      )}
    </div>
  );
}

const TrialCard = memo(function TrialCard({
  trial,
  project,
  subTrialLabel,
  isSelected,
  isHighlighted,
  isMenuOpen,
  onToggleBulk,
  onToggleMenu,
  onViewDetails,
  onEdit,
  onDuplicate,
  onMoveToProject,
  onExportPdf,
  onExportSciPdf,
  onExportInstitutionalDossier,
  onExportPpt,
  onExportHtml,
  onExportTxt,
  onExportCsv,
  onExportJson,
  onShare,
  onAppSharing,
  onAiGenerate,
  onDelete,
  onActivateToggle,
  onQuickRate,
  onQuickPhoto,
  onQuickGalleryUpload,
  onMarkComplete,
  onEditControlDays,
  onQuickPeekFormulation,
  onComparePhotos,
  isPendingSync,
}) {
  const [showPhotoComparison, setShowPhotoComparison] = useState(false);
  const handleOpenComparison = useCallback((e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    if (onComparePhotos) {
      onComparePhotos(trial);
    } else {
      setShowPhotoComparison(true);
    }
  }, [onComparePhotos, trial]);
  const { isViewer, user, isAdmin } = useAuth();
  const { identifiers: ownIdentifiers } = getUserIdentifiers(user);
  const isOwnData = isAdmin || isRecordOwnedByUser(trial, user);
  const isShared = !!(trial.CreatedBy && !ownIdentifiers.includes(trial.CreatedBy));
  const efficacyData = useMemo(() => {
    const parsed = safeJsonParse(trial.EfficacyDataJSON, []);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(obs => {
      if (!obs || typeof obs !== 'object') return false;
      const daa = parseFloat(obs.daa);
      return !isNaN(daa) && daa >= 0;
    });
  }, [trial.EfficacyDataJSON]);
  // Task 57: Baseline indicator
  const hasBaseline = useMemo(() => {
    return efficacyData.some(o => Number(o.daa) === 0);
  }, [efficacyData]);
  const latestHeightInfo = useMemo(() => {
    if (!efficacyData.length) return null;
    const withHeight = efficacyData
      .map(o => {
        const raw = o.plantHeight ?? o['Plant Height'] ?? o.plant_height;
        let val = raw !== undefined && raw !== null && raw !== '' ? parseFloat(raw) : NaN;
        if (isNaN(val) && Array.isArray(o.potHeights) && o.potHeights.length > 0) {
          const nums = o.potHeights.map(v => parseFloat(v)).filter(v => !isNaN(v));
          if (nums.length > 0) val = parseFloat((nums.reduce((s, v) => s + v, 0) / nums.length).toFixed(1));
        }
        return !isNaN(val) ? { val, daa: Number(o.daa) || 0, date: o.date || '' } : null;
      })
      .filter(Boolean);
    if (!withHeight.length) return null;
    withHeight.sort((a, b) => {
      if (a.date && b.date && a.date !== b.date) return b.date.localeCompare(a.date);
      return b.daa - a.daa;
    });
    return withHeight[0];
  }, [efficacyData]);
  const isSharedEdit = hasSharedEditAccess(trial, user, { project });
  const hasBeenShared = !isShared && Array.isArray(trial.SharedWith) && trial.SharedWith.length > 0;
  const isEditable = !isViewer && (isOwnData || isSharedEdit);
  const canDownloadTrial = !isViewer && isOwnData && user?.tabPermissions?.['Allow Downloads'] !== false;
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDraggingPhoto, setIsDraggingPhoto] = useState(false);
  const [photoFallbackSteps, setPhotoFallbackSteps] = useState({});
  const [resolvedLocalPhotos, setResolvedLocalPhotos] = useState({});

  const photos = useMemo(() => {
    const parsed = safeJsonParse(trial.PhotoURLs, []);
    return Array.isArray(parsed) ? parsed.filter(p => p && !p.deleted) : [];
  }, [trial.PhotoURLs]);

  const weedPhotos = useMemo(() => {
    const parsed = safeJsonParse(trial.WeedPhotosJSON, []);
    return Array.isArray(parsed) ? parsed.filter(p => p && !p.deleted) : [];
  }, [trial.WeedPhotosJSON]);

  // Lazily rehydrate any local-photo-id:* entries from IndexedDB so pending offline photos stay visible
  useEffect(() => {
    const localKeys = [];
    [...photos, ...weedPhotos].forEach((p) => {
      const raw = typeof p === 'string' ? p : (p?.fileData || p?.url || p?.src || '');
      if (typeof raw === 'string' && raw.startsWith('local-photo-id:') && !resolvedLocalPhotos[raw]) {
        localKeys.push(raw);
      }
    });
    if (localKeys.length === 0) return;
    let cancelled = false;
    Promise.all(
      localKeys.map(async (refStr) => {
        const key = refStr.substring('local-photo-id:'.length);
        const dataUrl = await loadOfflinePhoto(key).catch(() => null);
        return dataUrl ? [refStr, dataUrl] : null;
      })
    ).then((pairs) => {
      if (cancelled) return;
      const updates = {};
      pairs.forEach((pair) => {
        if (pair) updates[pair[0]] = pair[1];
      });
      if (Object.keys(updates).length > 0) {
        setResolvedLocalPhotos((prev) => ({ ...prev, ...updates }));
      }
    });
    return () => { cancelled = true; };
  }, [photos, weedPhotos, resolvedLocalPhotos]);

  // Aggregate trial photos, weed photos, and observation photos for seamless in-card carousel
  const allCardPhotos = useMemo(() => {
    const list = [];
    const seenKeys = new Set();
    const pushPhotoItem = (p, fallbackId, defaultLabel, daaVal = null, dateVal = '') => {
      let src = getPhotoThumbnailSrc(p, 400) || resolvePhotoSrc(p, 400) || (typeof p === 'string' ? p : (p?.url || p?.src || p?.fileUrl || p?.photoUrl || p?.fileData || p?.dataUrl));
      if (!src || src === '[base64-removed]') return;
      if (typeof src === 'string' && src.startsWith('local-photo-id:')) {
        src = resolvedLocalPhotos[src] || null;
        if (!src) return;
      }
      const driveId = getDriveFileId(p) || getDriveFileId(src);
      const dedupeKey = driveId ? `drive:${driveId}` : (typeof p === 'object' && p?.tempId ? `tmp:${p.tempId}` : `src:${src.slice(0, 120)}:${src.length}`);
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      list.push({
        id: (typeof p === 'object' && (p.id || p.tempId)) || fallbackId,
        src,
        rawItem: p,
        label: (typeof p === 'object' && (p.label || p.name)) || defaultLabel,
        daa: (typeof p === 'object' && p.daa !== undefined) ? p.daa : daaVal,
        date: (typeof p === 'object' && p.date) || dateVal,
        isPendingUpload: Boolean(typeof p === 'object' && p?.tempId && !driveId && !(typeof p?.url === 'string' && /^https?:\/\//i.test(p.url))),
      });
    };

    photos.forEach((p, idx) => pushPhotoItem(p, `tp_${idx}`, 'Trial Photo'));
    weedPhotos.forEach((p, idx) => pushPhotoItem(p, `wp_${idx}`, 'Weed Photo'));

    if (Array.isArray(efficacyData)) {
      efficacyData.forEach((obs, oIdx) => {
        if (obs.photoUrl) {
          pushPhotoItem(obs.photoUrl, `obs_${oIdx}`, `DAA ${obs.daa ?? '?'} Obs Photo`, obs.daa, obs.date || '');
        }
        if (Array.isArray(obs.photos)) {
          obs.photos.forEach((op, opIdx) => {
            pushPhotoItem(op, `obs_${oIdx}_${opIdx}`, `DAA ${obs.daa ?? '?'} Obs Photo`, obs.daa, obs.date || '');
          });
        }
      });
    }
    return list;
  }, [photos, weedPhotos, efficacyData, resolvedLocalPhotos]);

  const safePhotoIdx = allCardPhotos.length > 0
    ? ((activePhotoIdx % allCardPhotos.length) + allCardPhotos.length) % allCardPhotos.length
    : 0;

  const handlePrevPhoto = useCallback((e) => {
    if (e?.stopPropagation) e.stopPropagation();
    if (allCardPhotos.length <= 1) return;
    setActivePhotoIdx(prev => {
      const cur = ((prev % allCardPhotos.length) + allCardPhotos.length) % allCardPhotos.length;
      return cur > 0 ? cur - 1 : allCardPhotos.length - 1;
    });
  }, [allCardPhotos.length]);

  const handleNextPhoto = useCallback((e) => {
    if (e?.stopPropagation) e.stopPropagation();
    if (allCardPhotos.length <= 1) return;
    setActivePhotoIdx(prev => {
      const cur = ((prev % allCardPhotos.length) + allCardPhotos.length) % allCardPhotos.length;
      return (cur + 1) % allCardPhotos.length;
    });
  }, [allCardPhotos.length]);

  const touchCoordsRef = useRef({ startX: 0, startY: 0, startTime: 0, isSwipe: false, lastSwipeAt: 0 });

  const handleTouchStart = useCallback((e) => {
    if (e.touches && e.touches[0]) {
      touchCoordsRef.current = {
        ...touchCoordsRef.current,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        startTime: Date.now(),
        isSwipe: false
      };
      setDragOffsetX(0);
      setIsDraggingPhoto(false);
    }
  }, []);

  const handleTouchMove = useCallback((e) => {
    if (!e.touches || !e.touches[0] || allCardPhotos.length <= 1) return;
    const dx = e.touches[0].clientX - touchCoordsRef.current.startX;
    const dy = e.touches[0].clientY - touchCoordsRef.current.startY;

    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
      touchCoordsRef.current.isSwipe = true;
      setIsDraggingPhoto(true);
      setDragOffsetX(Math.max(-140, Math.min(140, dx)));
    }
  }, [allCardPhotos.length]);

  const handleTouchEnd = useCallback((e) => {
    setIsDraggingPhoto(false);
    setDragOffsetX(0);
    if (!e.changedTouches || !e.changedTouches[0] || allCardPhotos.length <= 1) return;
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const diffX = touchCoordsRef.current.startX - endX;
    const diffY = touchCoordsRef.current.startY - endY;
    const elapsed = Date.now() - touchCoordsRef.current.startTime;

    const isHorizontal = Math.abs(diffX) > Math.abs(diffY);
    const isSwiped = Math.abs(diffX) > 25 || (Math.abs(diffX) > 14 && elapsed < 320);

    if (isHorizontal && isSwiped) {
      touchCoordsRef.current.isSwipe = true;
      touchCoordsRef.current.lastSwipeAt = Date.now();
      if (diffX > 0) {
        handleNextPhoto();
      } else {
        handlePrevPhoto();
      }
    }
  }, [allCardPhotos.length, handleNextPhoto, handlePrevPhoto]);

  const [photoFitMode, setPhotoFitMode] = useState('contain'); // 'contain' (Full Photo uncropped) | 'cover' (Fill)
  const [lightboxPhoto, setLightboxPhoto] = useState(null);
  const [lightboxHighRes, setLightboxHighRes] = useState({ forSrc: null, url: null });
  const lightboxHighResSrc = lightboxPhoto && lightboxHighRes.forSrc === lightboxPhoto.src ? lightboxHighRes.url : null;
  const lightboxTouchRef = useRef({ startX: 0, startY: 0, startTime: 0 });

  // Preload 1600px high-res image for the open lightbox photo while showing cached thumbnail immediately
  useEffect(() => {
    if (!lightboxPhoto) return;
    let cancelled = false;
    const baseSrc = lightboxPhoto.src;
    const targetHighRes = resolvePhotoSrc(lightboxPhoto.rawItem, 1600) || baseSrc;
    if (!targetHighRes || targetHighRes === baseSrc) return;
    const img = new window.Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (!cancelled) setLightboxHighRes({ forSrc: baseSrc, url: targetHighRes });
    };
    img.src = targetHighRes;
    return () => { cancelled = true; };
  }, [lightboxPhoto]);

  // Keyboard navigation when fullscreen lightbox is open
  useEffect(() => {
    if (!lightboxPhoto) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setLightboxPhoto(null);
      } else if (e.key === 'ArrowLeft' && allCardPhotos.length > 1) {
        const nextIdx = safePhotoIdx > 0 ? safePhotoIdx - 1 : allCardPhotos.length - 1;
        setActivePhotoIdx(nextIdx);
        setLightboxPhoto(allCardPhotos[nextIdx]);
      } else if (e.key === 'ArrowRight' && allCardPhotos.length > 1) {
        const nextIdx = (safePhotoIdx + 1) % allCardPhotos.length;
        setActivePhotoIdx(nextIdx);
        setLightboxPhoto(allCardPhotos[nextIdx]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxPhoto, safePhotoIdx, allCardPhotos]);

  const isLive = String(trial.IsLive) !== 'false';
  const isCompleted = trial.IsCompleted === true || trial.IsCompleted === 'true';

  // Block badge info for RCBD Pot Trials & Pot Identification
  const isMisdefaultedOpenFieldPot = trial.TrialDesign === 'PotTrial' && !trial.ProjectID && !trial.PotLabel && !trial.PotRow && !trial.PotCol && (!trial.SiteType || /open field|fallow|non-crop/i.test(trial.SiteType));
  const isPotTrial = !isMisdefaultedOpenFieldPot && (trial.TrialDesign === 'PotTrial' || trial.TrialDesign === 'rcbd-pot' || !!trial.PotLabel);
  const isRcbdPot = (project?.PotLayout === 'rcbd-pot' || trial.TrialDesign === 'rcbd-pot') && trial.TrialDesign !== 'stripe';

  const blockInfo = useMemo(() => {
    if (!isPotTrial || !trial.Replication) return null;
    let blockNum = parseInt(trial.Replication, 10);
    if (isNaN(blockNum) || blockNum < 1) return null;

    // Sanitize accidental plotNum as replication (e.g. 101, 102, 201...)
    if (blockNum > 50) {
      blockNum = trial.PotRow ? parseInt(trial.PotRow, 10) : Math.floor(blockNum / 100);
      if (isNaN(blockNum) || blockNum < 1) blockNum = 1;
    }

    const colorIdx = (blockNum - 1) % BLOCK_COLORS.length;
    const colors = BLOCK_COLORS[colorIdx];
    // Calculate represented pots from project data
    let potsPerColumn = null;
    if (project && project.PotObsMode === 'column-wise' && project.PotRows && project.PotBlocks) {
      const rows = parseInt(project.PotRows, 10) || 9;
      const blocks = parseInt(project.PotBlocks, 10) || 3;
      potsPerColumn = Math.floor(rows / blocks);
    } else if (trial.PotLabel && trial.PotLabel.includes('Pots')) {
      // Fallback: parse from PotLabel like "Col 1 (3 Pots)"
      const m = trial.PotLabel.match(/(\d+)\s*Pots?/i);
      if (m) potsPerColumn = parseInt(m[1], 10);
    }
    return { 
      blockNum, 
      colors, 
      potsPerColumn, 
      isRcbd: isRcbdPot,
      isColumnWise: project?.PotObsMode === 'column-wise' || (trial.PotRow === null && trial.PotCol != null) 
    };
  }, [isPotTrial, isRcbdPot, trial.Replication, trial.PotRow, trial.PotLabel, trial.PotCol, project]);

  const posVal = useMemo(() => {
    if (trial.TrialDesign !== 'PotTrial') return '';
    const rowVal = String(trial.PotRow || '').trim();
    const colVal = String(trial.PotCol || '').trim();
    
    let colClean = colVal.replace(/^Col\s*/i, '').replace(/^C/i, '').trim();
    if (colClean && !colClean.startsWith('C') && !isNaN(colClean)) {
      colClean = 'C' + colClean;
    }
    
    let rowClean = rowVal.replace(/^Row\s*/i, '').replace(/^R/i, '').trim();
    if (rowClean && !rowClean.startsWith('R') && !isNaN(rowClean)) {
      rowClean = 'R' + rowClean;
    }

    if (rowClean && colClean) {
      return `${rowClean}${colClean}`;
    } else if (rowClean) {
      if (project) {
        const potCols = parseInt(project.PotCols) || 4;
        return `${rowClean} (C1-C${potCols})`;
      }
      return rowClean;
    } else if (colClean) {
      if (project) {
        const potRows = parseInt(project.PotRows) || 9;
        const blocksCount = parseInt(project.PotBlocks || project.BlocksCount || safeJsonParse(project.ReplicationsJSON, []).length || 3) || 3;
        const rowsPerBlock = Math.floor(potRows / blocksCount) || 1;
        const repNum = parseInt(trial.Replication) || 1;
        const startRow = (repNum - 1) * rowsPerBlock + 1;
        const endRow = Math.min(repNum * rowsPerBlock, potRows);
        if (blocksCount > 1) {
          return `${colClean} (R${startRow}-R${endRow})`;
        }
        return colClean;
      }
      return colClean;
    }
    return '';
  }, [trial.PotRow, trial.PotCol, trial.TrialDesign, trial.Replication, project]);

  // Control days calculation (Scientific EPPO/EWRS Linear Interpolation & Sustained Threshold)
  const controlDaysInfo = useMemo(() => {
    return getDetailedControlDaysInfo(trial);
  }, [trial, efficacyData]);

  const controlDays = useMemo(() => {
    if (controlDaysInfo?.effectiveDays > 0) return controlDaysInfo.effectiveDays;
    if (trial.FinalControlDuration) return parseInt(trial.FinalControlDuration, 10);
    return controlDaysInfo?.effectiveDays ?? 0;
  }, [controlDaysInfo, trial.FinalControlDuration]);

  const categoryId = project?.Category || trial?.Category || 'herbicide';

  const cumulativeYieldSummary = useMemo(() => {
    if (categoryId === 'herbicide') return null;
    const hData = safeJsonParse(trial.HarvestDataJSON, {});
    const pickings = mergeHarvestPickingsWithEfficacy(trial, Array.isArray(hData.pickings) ? hData.pickings : []);
    if (!pickings.length) return null;
    let totalFlowerWt = 0;
    let totalFruitWt = 0;
    let totalFlowerCnt = 0;
    let totalFruitCnt = 0;
    pickings.forEach((p) => {
      totalFlowerWt += parseFloat(p.flowerWeight ?? 0) || 0;
      totalFruitWt += parseFloat(p.fruitWeight ?? 0) || 0;
      totalFlowerCnt += parseFloat(p.flowerCount ?? 0) || 0;
      totalFruitCnt += parseFloat(p.fruitCount ?? 0) || 0;
    });
    if (!(totalFlowerWt > 0 || totalFruitWt > 0)) return null;
    return {
      totalFlowerWt: parseFloat(totalFlowerWt.toFixed(1)),
      totalFruitWt: parseFloat(totalFruitWt.toFixed(1)),
      totalFlowerCnt,
      totalFruitCnt,
      pickingsCount: pickings.length,
    };
  }, [categoryId, trial]);

  const latestObs = useMemo(() => {
    if (!efficacyData || efficacyData.length === 0) return null;
    const primaryField = getPrimaryObservationField(categoryId);
    const validObs = efficacyData.filter(o => !o.isInvalid && !o.isPrecluded && o[primaryField] !== null && o[primaryField] !== undefined);
    if (validObs.length === 0) return null;
    return validObs.slice().sort((a, b) => (parseFloat(b.daa) || 0) - (parseFloat(a.daa) || 0))[0];
  }, [efficacyData, categoryId]);

  const isHerbicide = categoryId === 'herbicide';

  // Harvest yield & apps info for Nutrition / Biostimulant / All
  const harvestPickings = useMemo(() => safeJsonParse(trial.HarvestPickingsJSON, []), [trial.HarvestPickingsJSON]);
  const totalHarvestYield = useMemo(() => {
    return harvestPickings.reduce((sum, p) => sum + (parseFloat(p.marketableYield) || parseFloat(p.yield) || 0), 0);
  }, [harvestPickings]);
  const harvestUnit = harvestPickings[0]?.yieldUnit || trial.YieldUnit || 'kg';
  const appCount = useMemo(() => safeJsonParse(trial.ApplicationLogJSON, []).length, [trial.ApplicationLogJSON]);

  const maxDaa = useMemo(() => {
    if (!efficacyData || efficacyData.length === 0) return 0;
    return Math.max(...efficacyData.map(o => parseFloat(o.daa) || 0), 0);
  }, [efficacyData]);

  // EWRS Rating and suggested grade based on scientific efficacy (EWRS for herbicide only)
  const efficacyMetrics = useMemo(() => {
    if (!latestObs) return { primaryVal: null, ewrs: null, autoRating: null };
    const primaryVal = getObservationPrimaryValue(categoryId, latestObs);
    let ewrs = null;
    if (isHerbicide) {
      let efficacyPct = latestObs.controlPct !== undefined && latestObs.controlPct !== null && latestObs.controlPct !== ''
        ? parseFloat(latestObs.controlPct)
        : null;
      if ((efficacyPct === null || isNaN(efficacyPct)) && primaryVal !== null && primaryVal !== undefined && !isNaN(primaryVal)) {
        const baselineObs = efficacyData.find(o => !o.isInvalid && !o.isPrecluded && (parseFloat(o.daa) || 0) <= 0);
        const baselineVal = baselineObs ? parseFloat(getObservationPrimaryValue(categoryId, baselineObs)) : 100;
        const effectiveBase = (!isNaN(baselineVal) && baselineVal > 0) ? baselineVal : 100;
        efficacyPct = calculateEfficacy(categoryId, Number(primaryVal), effectiveBase);
      }
      if (efficacyPct !== null && !isNaN(efficacyPct)) {
        const rawEwrs = getEWRSScale(efficacyPct);
        if (rawEwrs && rawEwrs.score != null) {
          ewrs = {
            ...rawEwrs,
            shortLabel: `EWRS ${rawEwrs.score}`,
            badgeColor: rawEwrs.score <= 3
              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
              : rawEwrs.score <= 5
                ? 'bg-amber-100 text-amber-800 border border-amber-200'
                : 'bg-red-100 text-red-800 border border-red-200',
          };
        }
      }
    }
    const autoRatingRaw = computeTrialResultRating(efficacyData, trial.IsControl === true || trial.IsControl === 'true', categoryId, trial, []);
    const autoRating = autoRatingRaw && autoRatingRaw !== 'Unrated' && autoRatingRaw !== 'Control' ? autoRatingRaw : null;
    return { primaryVal, ewrs, autoRating };
  }, [latestObs, categoryId, isHerbicide, efficacyData, trial]);

  // Category-specific rating scale tooltips
  const ratingScaleHints = useMemo(() => {
    if (categoryId === 'nutrition' || categoryId === 'biostimulant') {
      return [
        ['Excellent', 'bg-emerald-500', '≥20% Vigor / Yield Boost'],
        ['Good', 'bg-blue-500', '10–19% Vigor / Yield Boost'],
        ['Fair', 'bg-amber-500', '5–9% Vigor / Yield Boost'],
        ['Poor', 'bg-red-500', '<5% Vigor / Yield Boost']
      ];
    }
    if (categoryId === 'fungicide') {
      return [
        ['Excellent', 'bg-emerald-500', '≥85% Disease Control (DCE)'],
        ['Good', 'bg-blue-500', '70–84% Disease Control (DCE)'],
        ['Fair', 'bg-amber-500', '50–69% Disease Control (DCE)'],
        ['Poor', 'bg-red-500', '<50% Disease Control (DCE)']
      ];
    }
    if (categoryId === 'pesticide') {
      return [
        ['Excellent', 'bg-emerald-500', '≥85% Pest Mortality'],
        ['Good', 'bg-blue-500', '70–84% Pest Mortality'],
        ['Fair', 'bg-amber-500', '50–69% Pest Mortality'],
        ['Poor', 'bg-red-500', '<50% Pest Mortality']
      ];
    }
    return [
      ['Excellent', 'bg-emerald-500', '≥90% WCE • EWRS 1–2'],
      ['Good', 'bg-blue-500', '80–89% WCE • EWRS 3–4'],
      ['Fair', 'bg-amber-500', '60–79% WCE • EWRS 5–6'],
      ['Poor', 'bg-red-500', '<60% WCE • EWRS 7–9']
    ];
  }, [categoryId]);

  // Advanced botanical weed taxonomy parsing
  const weedSpeciesList = useMemo(() => {
    if (!trial.WeedSpecies) return [];
    return String(trial.WeedSpecies)
      .split(/[,;\n]+/)
      .map(s => s.trim())
      .filter(Boolean)
      .map(raw => {
        const canonical = canonicalizeWeedSpecies(raw);
        const bio = getWeedBiology(canonical);
        return {
          raw,
          canonical,
          type: bio.type,
          lifecycle: bio.lifecycle,
          isPerennial: bio.isPerennial,
          regrowthRisk: bio.regrowthRisk,
          eppoCode: bio.eppoCode || getWeedEPPOCode(canonical)
        };
      });
  }, [trial.WeedSpecies]);

  const latestObsDetails = useMemo(() => {
    if (!latestObs) return null;
    const config = getCategoryConfig(categoryId);
    const primaryField = getPrimaryObservationField(categoryId);
    const primaryVal = getObservationPrimaryValue(categoryId, latestObs);

    const parts = [];
    if (primaryVal !== undefined && primaryVal !== null) {
      parts.push({
        label: config.primaryMetric?.label || 'Efficacy',
        value: `${primaryVal}${config.primaryMetric?.unit || ''}`
      });
    }

    let count = 0;
    (config.observationFields || []).forEach(f => {
      if (f.key !== primaryField && f.key !== 'weedDetails' && count < 2) {
        const val = latestObs[f.key];
        if (val !== undefined && val !== null && val !== '') {
          parts.push({ label: f.label, value: val });
          count++;
        }
      }
    });

    return {
      daa: latestObs.daa,
      date: latestObs.date,
      parts
    };
  }, [latestObs, categoryId]);

  const handleCardClick = useCallback(() => {
    if (isViewer) {
      onViewDetails(trial);
      return;
    }
    onToggleBulk(trial.ID);
  }, [onToggleBulk, trial, isViewer, onViewDetails]);

  const handleMenuClick = useCallback((e) => {
    e.stopPropagation();
    onToggleMenu(trial.ID);
  }, [onToggleMenu, trial.ID]);

  const handleViewDetails = useCallback(() => {
    onViewDetails(trial);
    onToggleMenu(null);
  }, [onViewDetails, trial, onToggleMenu]);

  const handleEdit = useCallback((e) => {
    e.stopPropagation();
    onEdit(trial, false);
  }, [onEdit, trial]);

  const handleDuplicate = useCallback(() => {
    onDuplicate(trial);
    onToggleMenu(null);
  }, [onDuplicate, trial, onToggleMenu]);

  const handleMove = useCallback(() => {
    onMoveToProject(trial);
    onToggleMenu(null);
  }, [onMoveToProject, trial, onToggleMenu]);

  const handleExportPdf = useCallback(() => {
    onExportPdf(trial);
    onToggleMenu(null);
  }, [onExportPdf, trial, onToggleMenu]);

  const handleExportInstitutionalPdf = useCallback(() => {
    onExportInstitutionalDossier && onExportInstitutionalDossier(trial, 'pdf');
    onToggleMenu(null);
  }, [onExportInstitutionalDossier, trial, onToggleMenu]);

  const handleExportInstitutionalDocx = useCallback(() => {
    onExportInstitutionalDossier && onExportInstitutionalDossier(trial, 'docx');
    onToggleMenu(null);
  }, [onExportInstitutionalDossier, trial, onToggleMenu]);

  const handleExportSciPdf = useCallback(() => {
    onExportSciPdf(trial);
    onToggleMenu(null);
  }, [onExportSciPdf, trial, onToggleMenu]);

  const handleExportPpt = useCallback(() => {
    onExportPpt(trial);
    onToggleMenu(null);
  }, [onExportPpt, trial, onToggleMenu]);

  const handleExportHtml = useCallback(() => {
    onExportHtml(trial);
    onToggleMenu(null);
  }, [onExportHtml, trial, onToggleMenu]);

  const handleExportTxt = useCallback(() => {
    onExportTxt(trial);
    onToggleMenu(null);
  }, [onExportTxt, trial, onToggleMenu]);

  const handleExportCsv = useCallback(() => {
    onExportCsv(trial);
    onToggleMenu(null);
  }, [onExportCsv, trial, onToggleMenu]);

  const handleExportJson = useCallback(() => {
    onExportJson(trial);
    onToggleMenu(null);
  }, [onExportJson, trial, onToggleMenu]);

  const handleShare = useCallback(() => {
    onShare(trial);
    onToggleMenu(null);
  }, [onShare, trial, onToggleMenu]);

  const handleAppSharing = useCallback(() => {
    onAppSharing(trial);
    onToggleMenu(null);
  }, [onAppSharing, trial, onToggleMenu]);

  const handleAiGenerate = useCallback(() => {
    onAiGenerate(trial);
    onToggleMenu(null);
  }, [onAiGenerate, trial, onToggleMenu]);

  const handleDelete = useCallback((e) => {
    onDelete(trial.ID, e);
    onToggleMenu(null);
  }, [onDelete, trial.ID, onToggleMenu]);

  const handleActivateToggle = useCallback(() => {
    onActivateToggle(trial);
  }, [onActivateToggle, trial]);

  const handleQuickRate = useCallback((e, rating) => {
    if (e && e.stopPropagation) e.stopPropagation();
    onQuickRate && onQuickRate(trial, rating);
  }, [onQuickRate, trial]);

  const handleQuickPhoto = useCallback((e) => {
    e.stopPropagation();
    onQuickPhoto && onQuickPhoto(trial);
  }, [onQuickPhoto, trial]);

  const handleQuickGalleryUpload = useCallback((e) => {
    e.stopPropagation();
    onQuickGalleryUpload && onQuickGalleryUpload(trial);
  }, [onQuickGalleryUpload, trial]);

  const handleMarkComplete = useCallback((e) => {
    e.stopPropagation();
    onMarkComplete && onMarkComplete(trial);
  }, [onMarkComplete, trial]);

  const handleEditControlDays = useCallback((e) => {
    e.stopPropagation();
    onEditControlDays && onEditControlDays(trial);
  }, [onEditControlDays, trial]);

  const stopPropagation = useCallback((e) => e.stopPropagation(), []);

  const resultBorderClass = RESULT_BORDER_COLORS[trial.Result || ''] || RESULT_BORDER_COLORS[''];

  return (
    <div
      id={`trial-card-${trial.ID}`}
      onClick={handleCardClick}
      className={`cv-auto bg-white rounded-xl shadow-sm relative transition-shadow duration-150 hover:shadow-md active:scale-[0.99] touch-manipulation cursor-pointer flex flex-col
        ${resultBorderClass}
        ${isHighlighted ? 'ring-4 ring-amber-400 border-amber-500 shadow-xl animate-pulse scale-[1.01] z-10' : isSelected ? 'border-2 border-emerald-500 ring-2 ring-emerald-100' : 'border border-slate-100 hover:border-emerald-300'}`}
    >
      {/* Checkbox */}
      {!isViewer && !isShared && (
        <div className={`absolute top-3 left-3 w-5 h-5 rounded border-2 flex items-center justify-center transition ${isSelected ? 'bg-emerald-500 border-emerald-500' : 'border-slate-300 bg-white'}`}>
          {isSelected && (
            <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          )}
        </div>
      )}

      {/* Shared Badge */}
      {isShared && (
        <div className="absolute top-3 left-3 bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 shadow-sm">
          <Share2 className="w-3 h-3" /> Shared by {formatInvestigatorName(trial.InvestigatorName) || 'Scientist'}{isSharedEdit ? ' (Edit Access)' : ''}
        </div>
      )}

      {/* Top Banner: Pot Information or RCBD Block Banner */}
      {isPotTrial && (
        <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-t-xl ${
          isRcbdPot && blockInfo ? `${blockInfo.colors.bg} border-b ${blockInfo.colors.border}` : 'bg-emerald-50 text-emerald-900 border-b border-emerald-200'
        }`}>
          <span className="text-sm leading-none">{isRcbdPot && blockInfo ? blockInfo.colors.emoji : '🪴'}</span>
          <span className={`text-[11px] font-extrabold uppercase tracking-wide ${
            isRcbdPot && blockInfo ? blockInfo.colors.text : 'text-emerald-800'
          }`}>
            {isRcbdPot && blockInfo ? `Block ${blockInfo.blockNum}` : `Pot ${trial.PotLabel || (trial.PotRow && trial.PotCol ? `R${trial.PotRow}C${trial.PotCol}` : '') || posVal || trial.PlotNumber}`}
          </span>
          <span className={`ml-auto text-[10px] font-semibold ${
            isRcbdPot && blockInfo ? `${blockInfo.colors.text} opacity-75` : 'text-emerald-700'
          }`}>
            {trial.PotCol ? `Col ${trial.PotCol}` : ''}
            {trial.PotRow ? ` · Row ${trial.PotRow}` : ''}
            {blockInfo?.blockNum ? ` · Rep ${blockInfo.blockNum}` : ''}
          </span>
        </div>
      )}

      <div className={`p-3.5 sm:p-4 ${isPotTrial || blockInfo ? 'pt-2.5 sm:pt-3' : 'pt-8 sm:pt-10'} flex-1 flex flex-col`}>
        <div className="flex items-start justify-between gap-2 sm:gap-3 mb-1.5 sm:mb-2">
          <div className="min-w-0 flex-1">
            <h3 className="font-bold text-slate-800 text-xs sm:text-sm leading-snug break-words line-clamp-2" title={isRcbdPot && blockInfo ? `Block ${blockInfo.blockNum} - ${trial.FormulationName}` : (trial.TrialName || trial.FormulationName)}>
              {subTrialLabel && (
                <span className="bg-emerald-600 text-white text-[10px] font-extrabold px-1.5 py-0.5 rounded-md mr-1.5 align-middle shadow-sm">
                  {subTrialLabel}
                </span>
              )}
              {isRcbdPot && blockInfo && (
                <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-md mr-1.5 align-middle shadow-sm ${blockInfo.colors.bg} ${blockInfo.colors.text} border ${blockInfo.colors.border}`}>
                  B{blockInfo.blockNum}
                </span>
              )}
              <span className="align-middle">{trial.TrialName || trial.FormulationName || 'Untitled'}</span>
            </h3>
            {trial.FormulationName && (
              <p className="text-[11px] font-semibold text-slate-500 leading-tight mt-0.5 flex items-center gap-1 flex-wrap">
                <span className="text-slate-400 font-medium">Product:</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onQuickPeekFormulation) {
                      onQuickPeekFormulation(trial.FormulationID, trial.FormulationName);
                    }
                  }}
                  className="text-emerald-700 dark:text-emerald-400 font-bold hover:underline inline-flex items-center gap-0.5 group cursor-pointer break-words line-clamp-1 text-left"
                  title="Quick peek formulation recipe and performance"
                >
                  <span className="break-words">{trial.FormulationName}</span>
                  <Eye className="w-3 h-3 text-emerald-500 shrink-0 opacity-60 group-hover:opacity-100 transition" />
                </button>
              </p>
            )}
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              {isPendingSync && (
                <span className="text-[10px] bg-amber-50 text-amber-600 border border-amber-200 px-1.5 py-0.5 rounded font-bold flex items-center gap-0.5" title="Offline changes queued, pending sync">
                  <Clock className="w-2.5 h-2.5 text-amber-500" /> Pending Sync
                </span>
              )}
              {trial.IsControl && <span className="text-[10px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded">Control</span>}
              {trial.IsStandardCheck && <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">Standard</span>}
              {trial.IsCompleted && <span className="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded">Finalized</span>}
              {/* Task 57: Baseline indicator */}
              {efficacyData.length > 0 && hasBaseline && (
                <span className="text-[10px] bg-emerald-50 text-emerald-600 border border-emerald-200 px-1.5 py-0.5 rounded font-bold flex items-center gap-0.5" title="Pre-spray baseline recorded"><CheckCircle className="w-2.5 h-2.5" /> Baseline</span>
              )}
              {hasBeenShared && (
                <span className="text-[10px] bg-teal-50 text-teal-700 border border-teal-200 px-1.5 py-0.5 rounded font-bold flex items-center gap-0.5" title={`Shared with ${trial.SharedWith.length} user(s)`}>
                  <Share2 className="w-2.5 h-2.5" /> Shared ({trial.SharedWith.length})
                </span>
              )}
              {trial.TrialDesign && trial.TrialDesign !== 'RCBD' && trial.TrialDesign !== 'Standard' && !isMisdefaultedOpenFieldPot && (
                <span className="text-[10px] bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded font-semibold">{trial.TrialDesign}</span>
              )}
              {project && <span className="text-xs text-emerald-600 font-medium truncate block">{project.Name}</span>}
            </div>
          </div>
          <div className="flex gap-1 shrink-0" onClick={stopPropagation}>
            {isEditable && (
              <button onClick={handleEdit} className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded" title="Edit">
                <Edit className="w-3.5 h-3.5" />
              </button>
            )}
            {/* 3-dot menu */}
            <div className="relative">
              <button
                onClick={handleMenuClick}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded" title="More actions">
                <MoreVertical className="w-3.5 h-3.5" />
              </button>
              {isMenuOpen && (
                <div className="absolute right-0 top-8 z-50 bg-white rounded-xl shadow-2xl border border-slate-200 min-w-48 py-1 max-h-72 overflow-y-auto" onClick={stopPropagation}>
                  <button onClick={handleViewDetails} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                    <Eye className="w-3.5 h-3.5 text-slate-500" /> View Details
                  </button>
                  {isEditable && (
                    <button onClick={handleDuplicate} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                      <Copy className="w-3.5 h-3.5 text-emerald-500" /> Duplicate
                    </button>
                  )}
                  {isEditable && (
                    <button onClick={handleMove} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                      <FolderOpen className="w-3.5 h-3.5 text-blue-500" /> Move to Project
                    </button>
                  )}
                  {canDownloadTrial && (
                    <>
                      <hr className="my-1 border-slate-100" />
                      {onExportInstitutionalDossier && (
                        <>
                          <button
                            onClick={handleExportInstitutionalPdf}
                            className="w-full flex items-center justify-between px-3 py-2 text-xs text-emerald-800 bg-emerald-50/70 hover:bg-emerald-100 font-semibold transition"
                            title="15-Page Miklens Bio Institutional Regulatory Dossier (PDF)"
                          >
                            <span className="flex items-center gap-2">
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span className="truncate">Institutional Dossier (PDF)</span>
                            </span>
                            <span className="text-[9px] bg-emerald-200/80 text-emerald-800 px-1.5 py-0.5 rounded font-extrabold uppercase shrink-0">15p</span>
                          </button>
                          <button
                            onClick={handleExportInstitutionalDocx}
                            className="w-full flex items-center justify-between px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 transition"
                            title="15-Page Miklens Bio Institutional Regulatory Dossier (Word DOCX)"
                          >
                            <span className="flex items-center gap-2">
                              <FileText className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                              <span className="truncate">Institutional Dossier (DOCX)</span>
                            </span>
                            <span className="text-[9px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-semibold uppercase shrink-0">DOCX</span>
                          </button>
                        </>
                      )}
                      <button onClick={handleExportPdf} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                        <FileDown className="w-3.5 h-3.5 text-red-500" /> Comprehensive PDF
                      </button>
                      <button onClick={handleExportSciPdf} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                        <ScanLine className="w-3.5 h-3.5 text-indigo-500" /> Scientific PDF
                      </button>
                      <button onClick={handleExportPpt} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                        <MonitorPlay className="w-3.5 h-3.5 text-orange-500" /> PowerPoint (.pptx)
                      </button>
                      <button onClick={handleExportHtml} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                        <Archive className="w-3.5 h-3.5 text-blue-500" /> HTML Report
                      </button>
                      <button onClick={handleExportTxt} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                        <FileCode className="w-3.5 h-3.5 text-slate-500" /> Field Report (.txt)
                      </button>
                      <button onClick={handleExportCsv} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" /> Export CSV
                      </button>
                      <button onClick={handleExportJson} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                        <FileDown className="w-3.5 h-3.5 text-violet-500" /> Export JSON
                      </button>
                    </>
                  )}
                  <button onClick={handleShare} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                    <Share2 className="w-3.5 h-3.5 text-sky-500" /> Share / Copy
                  </button>
                  {isAdmin && (
                    <button onClick={handleAppSharing} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                      <Share2 className="w-3.5 h-3.5 text-indigo-500" /> App Sharing (In-App)
                    </button>
                  )}
                  <hr className="my-1 border-slate-100" />
                  <button onClick={handleAiGenerate} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-violet-50">
                    <BrainCircuit className="w-3.5 h-3.5 text-violet-500" /> Generate AI Report
                  </button>
                  <button
                    onClick={(e) => {
                      handleOpenComparison(e);
                      onToggleMenu && onToggleMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs text-indigo-700 hover:bg-indigo-50 font-medium"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5 text-indigo-500" /> Compare Photos (Before/After)
                  </button>
                  {!isViewer && isOwnData && (
                    <>
                      <hr className="my-1 border-slate-100" />
                      <button onClick={handleDelete} className="w-full flex items-center gap-2 px-3 py-2 text-xs text-red-600 hover:bg-red-50">
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-1.5 text-xs text-slate-500">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/90 text-emerald-950 border border-emerald-200 font-bold text-[11px] shadow-xs">
            <Calendar className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
            <span>{formatDateTime(trial.Date) || '—'}</span>
          </div>
          <div className="flex items-center gap-1.5"><FlaskConical className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{trial.Dosage || '—'}</span></div>
          {/* Advanced Botanical Weed Identification - Herbicide trials only */}
          {isHerbicide && (
            weedSpeciesList.length > 0 ? (
              <div className="space-y-1 pt-0.5">
                {weedSpeciesList.map((w, idx) => (
                  <div key={idx} className="flex items-center gap-1.5 text-xs flex-wrap">
                    <Activity className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                    <span className="font-semibold text-slate-700 truncate">{w.canonical}</span>
                    {w.eppoCode && (
                      <span className="text-[9px] font-mono font-bold bg-slate-100 text-slate-700 px-1 py-0.2 rounded border border-slate-200" title={`EPPO Code: ${w.eppoCode}`}>
                        {w.eppoCode}
                      </span>
                    )}
                    <span className={`text-[9px] font-semibold px-1 py-0.2 rounded ${
                      w.type === 'Sedge' ? 'bg-amber-100 text-amber-800' :
                      w.type === 'Grass' ? 'bg-lime-100 text-lime-800' :
                      'bg-teal-100 text-teal-800'
                    }`}>
                      {w.type}
                    </span>
                    {w.regrowthRisk && (
                      <span className="text-[9px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-1 py-0.2 rounded flex items-center gap-0.5" title="Perennial weed or sedge with tuber/rhizome regrowth risk">
                        ⚠️ Perennial
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : trial.WeedSpecies ? (
              <div className="flex items-center gap-1.5"><Activity className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{trial.WeedSpecies}</span></div>
            ) : null
          )}
          {trial.TrialDesign === 'Split-Plot' && (trial.MainFactor || trial.SubFactor) && (
            <div className="text-[10px] text-slate-500 bg-slate-50 border border-slate-200 rounded p-1 pl-1.5 font-medium space-y-0.5">
              <div>Main Factor: <span className="font-bold text-slate-700">{trial.MainFactor || 'N/A'}</span></div>
              <div>Sub Factor: <span className="font-bold text-slate-700">{trial.SubFactor || 'N/A'}</span></div>
            </div>
          )}
          {trial.TrialDesign === 'Factorial' && (trial.MainFactor || trial.SubFactor) && (
            <div className="text-[10px] text-slate-500 bg-slate-50 border border-slate-200 rounded p-1 pl-1.5 font-medium space-y-0.5">
              <div>Factor A: <span className="font-bold text-slate-700">{trial.MainFactor || 'N/A'}</span></div>
              <div>Factor B: <span className="font-bold text-slate-700">{trial.SubFactor || 'N/A'}</span></div>
            </div>
          )}
          {trial.TrialDesign === 'Lattice' && trial.SubBlockID && (
            <div className="text-[10px] text-slate-500 bg-slate-50 border border-slate-200 rounded p-1 pl-1.5 font-medium">
              <div>Sub-Block: <span className="font-bold text-slate-700">{trial.SubBlockID}</span></div>
            </div>
          )}
          {/* Category-Specific Lifecycle & Duration Indicator */}
          {categoryId === 'nutrition' || categoryId === 'biostimulant' ? (
            <div className="flex items-center gap-1.5 flex-wrap pt-0.5" onClick={stopPropagation}>
              {totalHarvestYield > 0 ? (
                <div 
                  className="flex items-center gap-1 text-xs text-emerald-700 font-bold" 
                  title={`Total Marketable Yield: ${totalHarvestYield.toFixed(2)} ${harvestUnit} across ${harvestPickings.length} pickings`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>{totalHarvestYield.toFixed(1)} {harvestUnit} ({harvestPickings.length} pickings)</span>
                  {isCompleted && <span className="text-[10px] font-normal text-slate-400 ml-1">(finalized)</span>}
                </div>
              ) : (
                <div 
                  className="flex items-center gap-1.5 text-xs text-slate-600 font-semibold" 
                  title={`Trial monitored over ${maxDaa} days with ${appCount} agronomic inputs`}
                >
                  <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{maxDaa > 0 ? `${maxDaa}d monitored` : (appCount > 0 ? `${appCount} inputs applied` : 'Active crop')}</span>
                  {appCount > 0 && maxDaa > 0 && (
                    <span className="text-[10px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-1 py-0.2 rounded ml-1">
                      {appCount} apps
                    </span>
                  )}
                  {isCompleted && <span className="text-[10px] font-normal text-slate-400 ml-1">(finalized)</span>}
                </div>
              )}
            </div>
          ) : categoryId === 'fungicide' ? (
            <div className="flex items-center gap-1.5 flex-wrap pt-0.5" onClick={stopPropagation} title={`Disease protection period: ${controlDays} days`}>
              <ShieldCheck className="w-3.5 h-3.5 text-teal-600 shrink-0" />
              <span className={`text-xs font-semibold ${isCompleted ? 'text-emerald-600' : 'text-teal-700'}`}>
                {controlDays}d protection
                {isCompleted && <span className="text-[10px] font-normal text-slate-400 ml-1">(finalized)</span>}
              </span>
            </div>
          ) : categoryId === 'pesticide' ? (
            <div className="flex items-center gap-1.5 flex-wrap pt-0.5" onClick={stopPropagation} title={`Pest knockdown/suppression period: ${controlDays} days`}>
              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className={`text-xs font-semibold ${isCompleted ? 'text-emerald-600' : 'text-blue-600'}`}>
                {controlDays}d suppression
                {isCompleted && <span className="text-[10px] font-normal text-slate-400 ml-1">(finalized)</span>}
              </span>
            </div>
          ) : (
            /* Scientific Herbicide Control Days with Breakdown & Linear Interpolation */
            <>
              {controlDaysInfo?.status === 'baseline_only' && (
                <div 
                  className="flex items-center gap-1.5 flex-wrap pt-0.5" 
                  onClick={stopPropagation}
                  title={controlDaysInfo?.reason || 'Baseline recorded — awaiting post-application evaluations'}
                >
                  <Clock className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                  <span className="font-semibold text-slate-500 text-[11px]">
                    Baseline (Awaiting field observations)
                  </span>
                </div>
              )}
              {controlDaysInfo?.status !== 'baseline_only' && controlDays !== null && controlDays >= 0 && (
                <div 
                  className="flex items-center gap-1.5 flex-wrap pt-0.5" 
                  onClick={stopPropagation}
                  title={controlDaysInfo?.reason || `Scientific EPPO Control Duration: ${controlDays} days`}
                >
                  <Clock className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                  <span className={`font-semibold ${
                    controlDaysInfo?.status === 'breakdown_regrowth'
                      ? 'text-amber-700 font-bold'
                      : (isCompleted ? 'text-emerald-600' : 'text-blue-600')
                  }`}>
                    {controlDays}d control
                    {controlDaysInfo?.status === 'breakdown_regrowth' && (
                      <span className="text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-1 py-0.2 rounded ml-1">
                        Regrowth @ {controlDaysInfo.breakdownDaa}d
                      </span>
                    )}
                    {controlDaysInfo?.status === 'active_sustained' && !isCompleted && (
                      <span className="text-[10px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-1 py-0.2 rounded ml-1">
                        Sustained ≥70%
                      </span>
                    )}
                    {isCompleted ? ' (finalized)' : ''}
                  </span>
                  {isEditable && (
                    <button onClick={handleEditControlDays} title="Edit / override control days" className="text-slate-300 hover:text-slate-600 transition">
                      <Pencil className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Quick Rating with Category-Specific Scientific Scales */}
        {isEditable && (
          <div className="mt-2 flex items-center gap-1.5 sm:gap-1 flex-wrap" onClick={stopPropagation}>
            <span className="text-[10px] text-slate-400 mr-0.5 font-medium">Rate:</span>
            {ratingScaleHints.map(([r, col, eppoHint]) => (
              <button key={r} onClick={e => handleQuickRate(e, r)}
                title={trial.Result === r ? `${r} (active) — tap to clear` : `${r} (${eppoHint})`}
                className={`min-w-[30px] h-7 sm:h-6 sm:min-w-[22px] flex items-center justify-center text-[11px] sm:text-[9px] font-bold rounded-md transition active:scale-95 touch-manipulation ${
                  trial.Result === r
                    ? `${col} text-white ring-2 ring-offset-1 ring-current shadow-xs`
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}>
                {r[0]}
              </button>
            ))}
            {trial.Result && (
              <button onClick={e => handleQuickRate(e, trial.Result)} title="Clear rating"
                className="w-7 h-7 sm:w-5 sm:h-6 flex items-center justify-center text-sm sm:text-xs text-slate-400 hover:text-red-500 transition active:scale-90 px-1">
                ×
              </button>
            )}
          </div>
        )}

        <div className="mt-2.5 flex items-center gap-2 flex-wrap">
          <ResultBadge 
            result={trial.Result} 
            ewrs={efficacyMetrics.ewrs}
            autoRating={efficacyMetrics.autoRating}
            onApplySuggested={(suggested) => handleQuickRate(null, suggested)}
            isEditable={isEditable}
            isBaselineOnly={controlDaysInfo?.status === 'baseline_only'}
          />
          {photos.length > 0 && <span className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full flex items-center gap-1"><ImageIcon className="w-3 h-3" />{photos.length}</span>}
          {efficacyData.length > 0 && <span className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">{efficacyData.length} obs</span>}
          {latestHeightInfo && (
            <span
              className="text-xs bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full font-semibold"
              title={`Latest Plant Height: ${latestHeightInfo.val} cm${latestHeightInfo.date ? ` on ${latestHeightInfo.date}` : ''} (DAA ${latestHeightInfo.daa})`}
            >
              🌱 {latestHeightInfo.val} cm
            </span>
          )}
          {cumulativeYieldSummary && cumulativeYieldSummary.totalFlowerWt > 0 && (
            <span
              className="text-xs bg-pink-50 text-pink-700 border border-pink-200 px-2 py-0.5 rounded-full font-semibold"
              title={`Cumulative Flower Yield across ${cumulativeYieldSummary.pickingsCount} picking(s)${cumulativeYieldSummary.totalFlowerCnt > 0 ? ` • ${cumulativeYieldSummary.totalFlowerCnt} flowers` : ''}`}
            >
              🌸 {cumulativeYieldSummary.totalFlowerWt}g
            </span>
          )}
          {cumulativeYieldSummary && cumulativeYieldSummary.totalFruitWt > 0 && (
            <span
              className="text-xs bg-orange-50 text-orange-700 border border-orange-200 px-2 py-0.5 rounded-full font-semibold"
              title={`Cumulative Fruit Yield across ${cumulativeYieldSummary.pickingsCount} picking(s)${cumulativeYieldSummary.totalFruitCnt > 0 ? ` • ${cumulativeYieldSummary.totalFruitCnt} fruits` : ''}`}
            >
              🍅 {cumulativeYieldSummary.totalFruitWt}g
            </span>
          )}
          {trial.YieldValue && <span className="text-xs bg-teal-50 text-teal-700 px-2 py-0.5 rounded-full font-semibold">{trial.YieldValue} kg/ha</span>}
          {categoryId === 'herbicide' && controlDaysInfo?.regrowthDetected && (
            <span
              className="text-xs bg-rose-50 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-full font-semibold flex items-center gap-1"
              title={controlDaysInfo.reason || 'Weed regrowth detected after initial control'}
            >
              <AlertTriangle className="w-3 h-3" /> Regrowth
            </span>
          )}
        </div>

        {/* ══ JIO-MART STYLE IN-CARD PHOTO CAROUSEL ═══════════════════════ */}
        {allCardPhotos.length > 0 && (
          <div
            className="mt-2.5 relative rounded-xl overflow-hidden bg-slate-950/20 border border-slate-200/80 shadow-xs group select-none cursor-pointer h-36 sm:h-40 w-full"
            style={{ touchAction: 'pan-y' }}
            onClick={(e) => {
              stopPropagation(e);
              if (touchCoordsRef.current.isSwipe || (Date.now() - touchCoordsRef.current.lastSwipeAt) < 350) {
                touchCoordsRef.current.isSwipe = false;
                return;
              }
              setLightboxPhoto(allCardPhotos[safePhotoIdx]);
            }}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            {/* Fast Hardware-Accelerated Sliding Track with windowed neighbor rendering */}
            <div
              className={`flex h-full w-full ${isDraggingPhoto ? 'transition-none' : 'transition-transform duration-150 ease-out'}`}
              style={{
                transform: `translate3d(calc(-${safePhotoIdx * 100}% + ${dragOffsetX}px), 0, 0)`,
                willChange: 'transform',
              }}
            >
              {allCardPhotos.map((p, pIdx) => {
                const photoKey = `${trial.ID || ''}:${p.id || pIdx}`;
                const total = allCardPhotos.length;
                const dist = Math.min(
                  Math.abs(pIdx - safePhotoIdx),
                  total - Math.abs(pIdx - safePhotoIdx)
                );
                const shouldRenderImg = total <= 3 || dist <= 1;
                const primarySrc = p.src || getPhotoThumbnailSrc(p.rawItem, 400) || resolvePhotoSrc(p.rawItem, 400);
                const driveId = getDriveFileId(primarySrc) || getDriveFileId(p.rawItem);
                const step = photoFallbackSteps[photoKey] || 0;

                let resolvedSrc = isPhotoMarkedBroken(driveId || primarySrc || p.rawItem) ? null : primarySrc;
                if (resolvedSrc && step === 1 && driveId) {
                  resolvedSrc = `https://drive.google.com/thumbnail?id=${driveId}&sz=w400`;
                } else if (step >= 2 || (step >= 1 && !driveId)) {
                  resolvedSrc = null;
                }

                return (
                  <div key={photoKey} className={`w-full h-full shrink-0 relative overflow-hidden ${photoFitMode === 'contain' ? 'bg-slate-900' : 'bg-slate-900/10'}`}>
                    {shouldRenderImg && resolvedSrc ? (
                      <img
                        src={resolvedSrc}
                        alt={p.label || 'Trial photo'}
                        className={`relative z-1 w-full h-full ${photoFitMode === 'contain' ? 'object-contain' : 'object-cover'}`}
                        loading={pIdx === safePhotoIdx ? 'eager' : 'lazy'}
                        decoding="async"
                        referrerPolicy="no-referrer"
                        draggable={false}
                        onError={() => {
                          setPhotoFallbackSteps(prev => {
                            const cur = prev[photoKey] || 0;
                            const next = driveId ? Math.min(cur + 1, 2) : 2;
                            if (next >= 2) {
                              markPhotoUrlBroken(driveId || primarySrc, 'Photo unreachable or restricted on Google Drive');
                            }
                            if (cur === next) return prev;
                            return { ...prev, [photoKey]: next };
                          });
                        }}
                      />
                    ) : !resolvedSrc ? (
                      <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 bg-slate-100 px-3 text-center">
                        <ImageIcon className="w-5 h-5 mb-1 opacity-50" />
                        <span className="text-[10px] font-medium text-slate-500">Photo unavailable</span>
                        <span className="text-[9px] text-slate-400 mt-0.5">Drive permission or deleted</span>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Top Overlay Bar: DAA Tag, Fit/Fill Toggle, Expand Fullscreen, Photo Counter (solid pills, zero backdrop-blur GPU lag) */}
            <div className="absolute top-1.5 left-1.5 right-1.5 flex items-center justify-between z-10 pointer-events-none">
              <div>
                {allCardPhotos[safePhotoIdx]?.daa !== null &&
                allCardPhotos[safePhotoIdx]?.daa !== undefined ? (
                  <span className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-emerald-700/95 text-white shadow-xs border border-white/20">
                    DAA {allCardPhotos[safePhotoIdx].daa}
                  </span>
                ) : <span />}
              </div>

              <div className="flex items-center gap-1.5">
                {/* Compare / Split Slider button when 2+ photos exist */}
                {allCardPhotos.length > 1 && (
                  <button
                    type="button"
                    onClick={handleOpenComparison}
                    className="pointer-events-auto px-2 py-0.5 rounded-md bg-indigo-600/95 hover:bg-indigo-600 text-white text-[9px] font-bold transition shadow-xs border border-white/20 flex items-center gap-1 active:scale-95"
                    title="Compare Baseline vs Observation Photos with Interactive Split Slider"
                  >
                    <ArrowLeftRight className="w-2.5 h-2.5" />
                    <span>Compare</span>
                  </button>
                )}

                {/* Fit / Fill Toggle */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPhotoFitMode(m => m === 'contain' ? 'cover' : 'contain');
                  }}
                  className="pointer-events-auto px-2 py-0.5 rounded-md bg-slate-950/75 hover:bg-black/90 text-white text-[9px] font-semibold transition shadow-xs border border-white/15 flex items-center gap-0.5 active:scale-95"
                  title={photoFitMode === 'contain' ? 'Currently: Full Uncropped photo. Click to Fill frame.' : 'Currently: Fill frame. Click to view Full Uncropped photo.'}
                >
                  {photoFitMode === 'contain' ? 'Fit' : 'Fill'}
                </button>

                {/* Lightbox / Zoom full photo button */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightboxPhoto(allCardPhotos[safePhotoIdx]);
                  }}
                  className="pointer-events-auto w-6 h-6 rounded-md bg-slate-950/75 hover:bg-black/90 text-white flex items-center justify-center transition shadow-xs border border-white/15 active:scale-95"
                  title="Expand to Fullscreen Photo Lightbox"
                >
                  <Maximize2 className="w-3 h-3" />
                </button>

                {/* Photo Counter Badge */}
                {allCardPhotos.length > 1 && (
                  <span className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-slate-950/75 text-white shadow-xs border border-white/15">
                    {safePhotoIdx + 1}/{allCardPhotos.length}
                  </span>
                )}
              </div>
            </div>

            {/* Left / Right Carousel Arrow Buttons */}
            {allCardPhotos.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={handlePrevPhoto}
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-slate-950/70 hover:bg-black/90 text-white shadow-md border border-white/20 flex items-center justify-center opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity duration-150 z-10 active:scale-95"
                  title="Previous photo"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleNextPhoto}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-slate-950/70 hover:bg-black/90 text-white shadow-md border border-white/20 flex items-center justify-center opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity duration-150 z-10 active:scale-95"
                  title="Next photo"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                {/* Clickable Interactive Dot Indicators */}
                <div className="absolute bottom-1.5 left-0 right-0 flex items-center justify-center z-10 pointer-events-none">
                  <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-950/65 border border-white/15 pointer-events-auto shadow-xs">
                    {allCardPhotos.slice(0, 7).map((_, dotIdx) => (
                      <button
                        key={dotIdx}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActivePhotoIdx(dotIdx);
                        }}
                        aria-label={`Go to photo ${dotIdx + 1}`}
                        className={`h-1.5 rounded-full transition-all duration-150 cursor-pointer ${
                          dotIdx === safePhotoIdx
                            ? 'w-4 bg-white shadow-xs'
                            : 'w-1.5 bg-white/50 hover:bg-white/85'
                        }`}
                      />
                    ))}
                    {allCardPhotos.length > 7 && (
                      <span className="text-[8px] text-white/90 font-bold ml-0.5">+</span>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        <div className="mt-2 flex items-center justify-between" onClick={stopPropagation}>
          <div className="flex items-center gap-1.5">
            {isCompleted ? (
              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">FINALIZED</span>
            ) : (
              <>
                <span className={`w-2 h-2 rounded-full ${isLive ? 'bg-green-500' : 'bg-slate-400'}`} />
                <span className={`text-[10px] font-bold ${isLive ? 'text-green-700' : 'text-slate-500'}`}>
                  {isLive ? 'LIVE' : 'INACTIVE'}
                </span>
              </>
            )}
          </div>
          {isEditable && (
            <div className="flex items-center gap-1">
              {isCompleted ? (
                <button
                  onClick={handleActivateToggle}
                  title="Reactivate and resume trial"
                  className="text-[10px] font-bold px-2 py-0.5 rounded border bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 flex items-center gap-0.5 transition">
                  <RotateCcw className="w-3 h-3" /> Reactivate
                </button>
              ) : (
                <>
                  <button onClick={handleMarkComplete}
                    title="Mark as Completed"
                    className="text-[10px] font-bold px-2 py-0.5 rounded border bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 flex items-center gap-0.5 transition">
                    <CheckCircle className="w-3 h-3" /> Done
                  </button>
                  <button
                    onClick={handleActivateToggle}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded border transition ${
                      isLive
                        ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                        : 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100'
                    }`}>
                    {isLive ? 'Deactivate' : 'Activate'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="border-t px-2.5 py-2 space-y-1.5" onClick={stopPropagation}>
        {isEditable && (
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" onClick={handleQuickPhoto} title="Capture field photo" className="w-full h-[34px] flex items-center justify-center gap-1.5 text-[11px] font-semibold text-blue-600 bg-blue-50/30 hover:bg-blue-50 px-2 rounded-lg border border-slate-200 transition active:scale-95 touch-manipulation whitespace-nowrap">
              <Camera className="w-3.5 h-3.5 shrink-0" />
              <span>Photo</span>
            </button>
            <button type="button" onClick={handleQuickGalleryUpload} title="Upload photo from gallery" className="w-full h-[34px] flex items-center justify-center gap-1.5 text-[11px] font-semibold text-indigo-600 bg-indigo-50/30 hover:bg-indigo-50 px-2 rounded-lg border border-slate-200 transition active:scale-95 touch-manipulation whitespace-nowrap">
              <ImageIcon className="w-3.5 h-3.5 shrink-0" />
              <span>Gallery</span>
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={() => onViewDetails(trial)}
          title="View Details"
          className="w-full h-[30px] text-xs font-bold text-[#154734] hover:text-[#0e3525] flex items-center justify-center gap-1 rounded-lg bg-slate-50/80 hover:bg-emerald-50 border border-slate-200/80 hover:border-emerald-200 active:scale-95 transition touch-manipulation whitespace-nowrap"
        >
          <span>View Details</span>
          <ChevronRight className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
        </button>
      </div>

      {showPhotoComparison && (
        <PhotoComparisonModal
          isOpen={showPhotoComparison}
          onClose={() => setShowPhotoComparison(false)}
          trial={trial}
          initialBeforeUrl={allCardPhotos.find(p => p.daa === 0 || p.daa === '0')?.src || (allCardPhotos[0]?.src || null)}
          initialAfterUrl={allCardPhotos.length > 1 ? allCardPhotos[allCardPhotos.length - 1]?.src : null}
        />
      )}

      {/* ══ FULLSCREEN PHOTO LIGHTBOX MODAL ═══════════════════════ */}
      {lightboxPhoto && (typeof document !== 'undefined' ? createPortal(
        <div
          className="fixed inset-0 z-[10000] bg-black/95 flex flex-col items-center justify-center p-4 select-none"
          onClick={(e) => {
            e.stopPropagation();
            setLightboxPhoto(null);
          }}
        >
          {/* Top Bar */}
          <div className="absolute top-4 left-4 right-4 flex items-center justify-between text-white z-20" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2.5">
              <span className="font-bold text-sm sm:text-base">{trial.FormulationName || 'Trial Photo'}</span>
              {lightboxPhoto.daa !== null && lightboxPhoto.daa !== undefined && (
                <span className="px-2.5 py-0.5 bg-emerald-600 rounded-full text-xs font-bold text-white shadow">
                  DAA {lightboxPhoto.daa}
                </span>
              )}
              {lightboxPhoto.date && (
                <span className="text-xs text-white/70 hidden sm:inline">{lightboxPhoto.date}</span>
              )}
            </div>

            <div className="flex items-center gap-2 sm:gap-3">
              {allCardPhotos.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightboxPhoto(null);
                    handleOpenComparison(e);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition shadow flex items-center gap-1.5 active:scale-95"
                  title="Compare Before/After with Split Slider"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Compare Before/After</span>
                  <span className="sm:hidden">Compare</span>
                </button>
              )}
              <span className="text-xs font-semibold text-white/80 bg-white/10 px-2.5 py-1 rounded-full">
                {safePhotoIdx + 1} / {allCardPhotos.length}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxPhoto(null);
                }}
                className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 text-white flex items-center justify-center transition shadow"
                title="Close (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Main Photo View (Instant cached thumbnail -> high-res swap + swipe navigation) */}
          <div
            className="relative max-w-5xl max-h-[82vh] w-full h-full flex items-center justify-center p-2"
            style={{ touchAction: 'pan-y' }}
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => {
              if (e.touches && e.touches[0]) {
                lightboxTouchRef.current = {
                  startX: e.touches[0].clientX,
                  startY: e.touches[0].clientY,
                  startTime: Date.now()
                };
              }
            }}
            onTouchEnd={(e) => {
              if (!e.changedTouches || !e.changedTouches[0] || allCardPhotos.length <= 1) return;
              const diffX = lightboxTouchRef.current.startX - e.changedTouches[0].clientX;
              const diffY = lightboxTouchRef.current.startY - e.changedTouches[0].clientY;
              const elapsed = Date.now() - lightboxTouchRef.current.startTime;
              if (Math.abs(diffX) > Math.abs(diffY) && (Math.abs(diffX) > 28 || (Math.abs(diffX) > 15 && elapsed < 320))) {
                const nextIdx = diffX > 0
                  ? (safePhotoIdx + 1) % allCardPhotos.length
                  : (safePhotoIdx > 0 ? safePhotoIdx - 1 : allCardPhotos.length - 1);
                setActivePhotoIdx(nextIdx);
                setLightboxPhoto(allCardPhotos[nextIdx]);
              }
            }}
          >
            <img
              key={`${trial.ID || ''}:${lightboxPhoto?.id || safePhotoIdx}`}
              src={lightboxHighResSrc || lightboxPhoto?.src || resolvePhotoSrc(lightboxPhoto?.rawItem, 1600)}
              alt={lightboxPhoto?.label || 'Full trial photo'}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[80vh] w-auto h-auto object-contain rounded-xl shadow-2xl allow-pinch-zoom"
              onError={(e) => {
                const driveId = getDriveFileId(lightboxPhoto?.src) || getDriveFileId(lightboxPhoto?.rawItem);
                if (!driveId) {
                  e.currentTarget.onerror = null;
                  return;
                }
                const step = e.currentTarget.dataset.fallbackStep || '0';
                if (step === '0') {
                  e.currentTarget.dataset.fallbackStep = '1';
                  e.currentTarget.src = `https://drive.google.com/thumbnail?id=${driveId}&sz=w1600`;
                } else {
                  e.currentTarget.onerror = null;
                  markPhotoUrlBroken(driveId, 'Photo unreachable or restricted on Google Drive');
                }
              }}
            />

            {/* Left Nav Arrow */}
            {allCardPhotos.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const nextIdx = safePhotoIdx > 0 ? safePhotoIdx - 1 : allCardPhotos.length - 1;
                  setActivePhotoIdx(nextIdx);
                  setLightboxPhoto(allCardPhotos[nextIdx]);
                }}
                className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/60 hover:bg-black/90 text-white flex items-center justify-center transition shadow-lg z-10"
                title="Previous photo"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
            )}

            {/* Right Nav Arrow */}
            {allCardPhotos.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const nextIdx = (safePhotoIdx + 1) % allCardPhotos.length;
                  setActivePhotoIdx(nextIdx);
                  setLightboxPhoto(allCardPhotos[nextIdx]);
                }}
                className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/60 hover:bg-black/90 text-white flex items-center justify-center transition shadow-lg z-10"
                title="Next photo"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            )}
          </div>

          {/* Bottom Caption */}
          <div className="absolute bottom-4 left-4 right-4 flex items-center justify-center text-center text-xs text-white/70 pointer-events-none">
            <span>{lightboxPhoto.label || 'Trial observation photo'} — tap anywhere outside or press Close</span>
          </div>
        </div>,
        document.body
      ) : null)}
    </div>
  );
});

export default TrialCard;
