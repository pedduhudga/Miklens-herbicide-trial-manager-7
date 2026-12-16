import { ArrowLeft, Image } from 'lucide-react';
import TopBar from '../TopBar.jsx';
import { safeJsonParse } from '../../utils/helpers.js';
import { formatDate } from '../../utils/dateUtils.js';

export default function ProjectSideBySideView({
  activeProject,
  projectTrials,
  projectConfig,
  onMenuClick,
  onBack,
  selectedControlTrialId,
  setSelectedControlTrialId,
  selectedTreatedTrialId,
  setSelectedTreatedTrialId,
  selectedDaa,
  setSelectedDaa,
  renderModals,
}) {
  const controlTrials = projectTrials.filter((t) => t.IsControl === true || t.IsControl === 'true');
  const treatedTrials = projectTrials.filter((t) => !(t.IsControl === true || t.IsControl === 'true'));

  const activeControlTrial = controlTrials.find((t) => t.ID === selectedControlTrialId) || controlTrials[0] || projectTrials[0];
  const activeTreatedTrial = treatedTrials.find((t) => t.ID === selectedTreatedTrialId) || treatedTrials[0] || projectTrials[0];

  const allDaas = [...new Set(projectTrials.flatMap((t) => {
    const eff = safeJsonParse(t.EfficacyDataJSON, []);
    return eff.map((o) => Number(o.daa));
  }))].filter((n) => !isNaN(n)).sort((a, b) => a - b);
  if (allDaas.length === 0) allDaas.push(0);

  const currentDaa = allDaas.includes(selectedDaa) ? selectedDaa : allDaas[0];

  const getPhotoForDaa = (trial, targetDaa) => {
    if (!trial) return null;
    const photos = safeJsonParse(trial.PhotoURLs, []);
    if (photos.length === 0) return null;
    const eff = safeJsonParse(trial.EfficacyDataJSON, []);
    const obsAtDaa = eff.find((o) => Number(o.daa) === targetDaa);
    if (obsAtDaa && obsAtDaa.date) {
      const obsDate = obsAtDaa.date.split('T')[0];
      const match = photos.find((p) => {
        const pDate = p.date || '';
        return pDate.split('T')[0] === obsDate;
      });
      if (match) return match;
    }
    const calcMatch = photos.find((p) => {
      if (!p.date || !trial.Date) return false;
      const diffTime = Math.abs(new Date(p.date.split('T')[0]) - new Date(trial.Date.split('T')[0]));
      const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
      return diffDays === targetDaa;
    });
    if (calcMatch) return calcMatch;
    return photos[0];
  };

  const controlPhoto = getPhotoForDaa(activeControlTrial, currentDaa);
  const treatedPhoto = getPhotoForDaa(activeTreatedTrial, currentDaa);

  const controlPhotoSrc = controlPhoto ? (typeof controlPhoto === 'string' ? controlPhoto : (controlPhoto.fileData || controlPhoto.url)) : null;
  const treatedPhotoSrc = treatedPhoto ? (typeof treatedPhoto === 'string' ? treatedPhoto : (treatedPhoto.fileData || treatedPhoto.url)) : null;

  const getObsAtDaa = (trial, targetDaa) => {
    if (!trial) return null;
    const eff = safeJsonParse(trial.EfficacyDataJSON, []);
    return eff.find((o) => Number(o.daa) === targetDaa);
  };

  const controlObs = getObsAtDaa(activeControlTrial, currentDaa);
  const treatedObs = getObsAtDaa(activeTreatedTrial, currentDaa);

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-50">
      <TopBar title={`Side-by-Side Analysis - ${activeProject.Name}`} onMenuClick={onMenuClick} />

      <div className="bg-white border-b px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3">
          <button onClick={onBack} className="p-2 rounded-full hover:bg-slate-100 transition">
            <ArrowLeft className="h-6 w-6 text-slate-600" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-slate-800">Side-by-Side Plot Viewer</h1>
            <p className="text-xs text-slate-500">Sync treated and control plot imagery at identical Days After Application (DAA)</p>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto py-1 max-w-full">
          <span className="text-xs font-semibold text-slate-500 mr-2 shrink-0">Select DAA:</span>
          {allDaas.map((d) => (
            <button
              key={d}
              onClick={() => setSelectedDaa(d)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition shrink-0 ${
                currentDaa === d
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/10'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              DAA {d}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-7xl mx-auto">
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-purple-500" />
                <h2 className="font-bold text-sm text-slate-800">Control Plot / Standard Check</h2>
              </div>
              <select
                value={activeControlTrial?.ID || ''}
                onChange={(e) => setSelectedControlTrialId(e.target.value)}
                className="text-xs border rounded-lg px-2.5 py-1.5 bg-white font-medium focus:outline-none focus:ring-2 focus:ring-purple-400 max-w-xs truncate"
              >
                {controlTrials.map((t) => (
                  <option key={t.ID} value={t.ID}>
                    {t.FormulationName} (Block {t.Replication || '1'})
                  </option>
                ))}
                {controlTrials.length === 0 && (
                  <option value="">No Control Trials Available</option>
                )}
              </select>
            </div>

            <div className="aspect-video w-full bg-slate-900 flex items-center justify-center relative group overflow-hidden">
              {controlPhotoSrc ? (
                <img
                  src={controlPhotoSrc}
                  alt="Control plot at selected DAA"
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center text-slate-500">
                  <Image className="w-12 h-12 mx-auto mb-2 opacity-30 text-white" />
                  <p className="text-sm font-semibold">No Image Available</p>
                  <p className="text-xs mt-1">No plot photo uploaded for DAA {currentDaa}</p>
                </div>
              )}
              {controlPhoto && (
                <div className="absolute bottom-3 left-3 bg-black/70 text-white px-2 py-0.5 rounded text-[10px] font-bold">
                  {controlPhoto.tag || controlPhoto.label || 'Observation'}
                </div>
              )}
            </div>

            <div className="p-5 flex-1 flex flex-col justify-between">
              <div>
                <div className="grid grid-cols-2 gap-4 mb-4">
                  <div className="bg-slate-50 rounded-xl p-3 border">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block mb-0.5">Primary Observation</span>
                    <span className="text-lg font-extrabold text-slate-800">
                      {controlObs ? `${controlObs[projectConfig.primaryMetric.key] ?? '—'}${projectConfig.primaryMetric.unit || ''}` : '—'}
                    </span>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-3 border">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block mb-0.5">Recorded On</span>
                    <span className="text-xs font-bold text-slate-700">
                      {controlObs?.date ? formatDate(controlObs.date) : 'No observation log'}
                    </span>
                  </div>
                </div>

                {controlObs?.notes && (
                  <div className="mb-4">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block mb-1">Observation Notes</span>
                    <p className="text-xs text-slate-600 bg-slate-50 rounded-lg p-2.5 border italic">
                      &ldquo;{controlObs.notes}&rdquo;
                    </p>
                  </div>
                )}
              </div>

              <div className="border-t pt-3 flex items-center justify-between text-xs text-slate-400">
                <span>Block ID: {activeControlTrial?.BlockID || '—'}</span>
                <span>Replication: {activeControlTrial?.Replication || '1'}</span>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                <h2 className="font-bold text-sm text-slate-800">Treated Plot</h2>
              </div>
              <select
                value={activeTreatedTrial?.ID || ''}
                onChange={(e) => setSelectedTreatedTrialId(e.target.value)}
                className="text-xs border rounded-lg px-2.5 py-1.5 bg-white font-medium focus:outline-none focus:ring-2 focus:ring-emerald-400 max-w-xs truncate"
              >
                {treatedTrials.map((t) => (
                  <option key={t.ID} value={t.ID}>
                    {t.FormulationName} (Block {t.Replication || '1'})
                  </option>
                ))}
                {treatedTrials.length === 0 && (
                  <option value="">No Treated Trials Available</option>
                )}
              </select>
            </div>

            <div className="aspect-video w-full bg-slate-900 flex items-center justify-center relative group overflow-hidden">
              {treatedPhotoSrc ? (
                <img
                  src={treatedPhotoSrc}
                  alt="Treated plot at selected DAA"
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center text-slate-500">
                  <Image className="w-12 h-12 mx-auto mb-2 opacity-30 text-white" />
                  <p className="text-sm font-semibold">No Image Available</p>
                  <p className="text-xs mt-1">No plot photo uploaded for DAA {currentDaa}</p>
                </div>
              )}
              {treatedPhoto && (
                <div className="absolute bottom-3 left-3 bg-black/70 text-white px-2 py-0.5 rounded text-[10px] font-bold">
                  {treatedPhoto.tag || treatedPhoto.label || 'Observation'}
                </div>
              )}
            </div>

            <div className="p-5 flex-1 flex flex-col justify-between">
              <div>
                <div className="grid grid-cols-2 gap-4 mb-4">
                  <div className="bg-slate-50 rounded-xl p-3 border">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block mb-0.5">Primary Observation</span>
                    <span className="text-lg font-extrabold text-slate-800">
                      {treatedObs ? `${treatedObs[projectConfig.primaryMetric.key] ?? '—'}${projectConfig.primaryMetric.unit || ''}` : '—'}
                    </span>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-3 border">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block mb-0.5">Recorded On</span>
                    <span className="text-xs font-bold text-slate-700">
                      {treatedObs?.date ? formatDate(treatedObs.date) : 'No observation log'}
                    </span>
                  </div>
                </div>

                {treatedObs?.notes && (
                  <div className="mb-4">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block mb-1">Observation Notes</span>
                    <p className="text-xs text-slate-600 bg-slate-50 rounded-lg p-2.5 border italic">
                      &ldquo;{treatedObs.notes}&rdquo;
                    </p>
                  </div>
                )}
              </div>

              <div className="border-t pt-3 flex items-center justify-between text-xs text-slate-400">
                <span>Block ID: {activeTreatedTrial?.BlockID || '—'}</span>
                <span>Replication: {activeTreatedTrial?.Replication || '1'}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      {renderModals()}
    </div>
  );
}
