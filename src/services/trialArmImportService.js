import { importARMCSV } from './armExporter.js';

/**
 * Parses an ARM CSV export string and maps each imported row into the active category.
 * @param {string} csvText
 * @param {string} activeCategory
 * @returns {Array<Object>}
 */
export function parseAndMapArmTrials(csvText, activeCategory = 'herbicide') {
  if (typeof csvText !== 'string' || !csvText.trim()) return [];
  const importedTrials = importARMCSV(csvText);
  return importedTrials.map((payload) => ({
    ...payload,
    Category: payload.Category || activeCategory,
  }));
}

/**
 * Reads an ARM CSV File object and persists imported trials via addTrialFn.
 */
export async function processArmCsvFile({
  file,
  activeCategory,
  existingTrials = [],
  getAppState,
  addTrialFn,
  updateState,
  toastService,
}) {
  if (!file) return 0;
  const csvText = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (evt) => resolve(evt.target?.result);
    reader.onerror = () => reject(new Error('Failed to read ARM CSV file.'));
    reader.readAsText(file);
  });

  if (typeof csvText !== 'string') return 0;

  const mappedTrials = parseAndMapArmTrials(csvText, activeCategory);
  if (mappedTrials.length === 0) {
    toastService?.show({ msg: 'No trials found in the CSV file or invalid format.', type: 'error' });
    return 0;
  }

  const baseTrials = getAppState?.()?.trials || existingTrials || [];
  const updatedTrials = [...baseTrials];
  let addedCount = 0;
  let failedCount = 0;
  for (const catPayload of mappedTrials) {
    try {
      const res = await addTrialFn(catPayload, getAppState);
      if (res && res._errType) {
        failedCount++;
        console.error('Failed to add trial in DB:', res.message || res._errType);
        continue;
      }
      updatedTrials.push(res && typeof res === 'object' && res.ID ? res : catPayload);
      addedCount++;
    } catch (dbErr) {
      failedCount++;
      console.error('Failed to add trial in DB:', dbErr);
    }
  }
  if (addedCount > 0) {
    updateState?.({ trials: updatedTrials });
  }
  if (failedCount === 0) {
    toastService?.show({ msg: `Successfully imported ${addedCount} trials!`, type: 'success' });
  } else if (addedCount > 0) {
    toastService?.show({ msg: `Imported ${addedCount} trials (${failedCount} failed to save).`, type: 'warning' });
  } else {
    toastService?.show({ msg: 'Failed to import trials to database.', type: 'error' });
  }
  return addedCount;
}
