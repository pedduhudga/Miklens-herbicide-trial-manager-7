import { useCallback } from 'react';
import { analyzePhoto } from '../services/multiProviderAI.js';
import { fetchObservationWeather } from '../services/weather.js';
import { resolvePhotoSrc } from '../utils/photoUtils.js';
import { calculateDAA, toDatetimeLocal } from '../utils/dateUtils.js';
import { toastService } from '../services/toastService.js';

/**
 * Encapsulates single-photo and background-healer AI photo analysis for Trials.
 */
export function useTrialPhotos({
  activeTrial,
  activeCategory,
  aiGenRunning,
  setAiGenRunning,
  getAppState,
  updatePhotoAiStatus,
  createObservationFromAI,
}) {
  const handleAnalyzeSinglePhoto = useCallback(async (photoSrc, photoDate) => {
    if (!activeTrial || aiGenRunning) return;
    setAiGenRunning(photoSrc || true);
    const effectiveDate = activeTrial.Date || activeTrial.StartDate || activeTrial.CreatedAt;
    const daa = calculateDAA(photoDate, effectiveDate);

    toastService.show({ msg: `Analyzing photo with AI (DAA ${daa})...`, type: 'info' });
    try {
      await updatePhotoAiStatus(activeTrial.ID, photoSrc, 'processing');
      const analyzePromise = analyzePhoto(photoSrc, {
        category: activeTrial.Category || activeCategory,
        treatment: activeTrial.FormulationName,
        trialDesign: activeTrial.TrialDesign || (activeTrial.PotLabel ? 'PotTrial' : 'FieldTrial'),
        crop: activeTrial.Crop || activeTrial.CropName || '',
        daa,
        rep: activeTrial.Replication || 1,
        trial: activeTrial,
      }, (msg) => toastService.show({ msg, type: 'info' }));
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('AI analysis timed out after 60s')), 60000)
      );
      const result = await Promise.race([analyzePromise, timeoutPromise]);

      const freshTrial = (getAppState()?.trials || []).find(t => t.ID === activeTrial.ID) || activeTrial;
      if (result.success) {
        let singleWx = null;
        if (freshTrial.Lat && freshTrial.Lon) {
          singleWx = await fetchObservationWeather(freshTrial.Lat, freshTrial.Lon, photoDate, effectiveDate, getAppState, { category: freshTrial.Category || activeCategory }).catch(() => null);
        }
        await createObservationFromAI(freshTrial, daa, result.data, photoDate, photoSrc, singleWx);
        await updatePhotoAiStatus(freshTrial.ID, photoSrc, 'completed', '', result.data, singleWx);
        const wxSummary = singleWx?.intervalSummary ? ` [${singleWx.intervalSummary}]` : '';
        const targetCount = result.data.weeds?.length || result.data.weedDetails?.length || result.data.targets?.length || 0;
        toastService.show({ msg: `AI complete! Detected ${targetCount} targets at DAA ${daa}${wxSummary}. Observation saved.`, type: singleWx?.rainfastnessRisk === 'HIGH' ? 'warning' : 'success' });
      } else {
        await updatePhotoAiStatus(activeTrial.ID, photoSrc, 'failed', result.error || 'AI analysis skipped');
        toastService.show({ msg: 'AI analysis failed: ' + (result.error || 'Unknown error'), type: 'error' });
      }
    } catch (e) {
      await updatePhotoAiStatus(activeTrial.ID, photoSrc, 'failed', e.message);
      toastService.show({ msg: 'AI analysis error: ' + e.message, type: 'error' });
    } finally {
      setAiGenRunning(false);
    }
  }, [activeTrial, activeCategory, aiGenRunning, setAiGenRunning, getAppState, updatePhotoAiStatus, createObservationFromAI]);

  const analyzeTrialPhoto = useCallback(async (trial, photo) => {
    const photoSrc = resolvePhotoSrc(photo);
    if (!trial || !photoSrc) return { success: false, error: 'No photo source' };
    const effectiveTrialDate = trial.Date || trial.StartDate || trial.CreatedAt || (trial.ProjectID ? (getAppState().projects?.find(p => p.ID === trial.ProjectID)?.StartDate || getAppState().projects?.find(p => p.ID === trial.ProjectID)?.Date) : null);
    const photoDate = photo.date || effectiveTrialDate || toDatetimeLocal(new Date());
    const daa = (photo.daa !== undefined && photo.daa !== null && String(photo.daa).trim() !== '' && !isNaN(Number(photo.daa)))
      ? Number(photo.daa)
      : calculateDAA(photoDate, effectiveTrialDate);

    await updatePhotoAiStatus(trial.ID, photoSrc, 'processing');
    try {
      const analyzePromise = analyzePhoto(photoSrc, {
        category: trial.Category || activeCategory,
        treatment: trial.FormulationName,
        trialDesign: trial.TrialDesign || (trial.PotLabel ? 'PotTrial' : 'FieldTrial'),
        crop: trial.Crop || trial.CropName || '',
        daa,
        rep: trial.Replication || 1,
        photoTag: photo.tag || '',
        trial,
      });
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('AI analysis timed out after 60s')), 60000)
      );
      const result = await Promise.race([analyzePromise, timeoutPromise]);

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

  return { handleAnalyzeSinglePhoto, analyzeTrialPhoto };
}
