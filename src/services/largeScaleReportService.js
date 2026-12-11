import { formatDate } from '../utils/dateUtils.js';
import { safeJsonParse } from '../utils/helpers.js';
import { validateEfficacyData } from '../utils/analysisUtils.js';
import { getObservationPrimaryValue } from '../utils/categoryConfig.js';

export function buildPrintableTrialUrl(trial, settings, activeCategory = 'herbicide') {
  const appBase = window.location.origin + window.location.pathname;
  const trialCategory = trial?.Category || activeCategory || 'herbicide';
  if (settings?.firebaseEnabled && settings?.firebaseConfig?.apiKey) {
    const config = settings.firebaseConfig;
    const params = new URLSearchParams({
      apiKey: config.apiKey || '',
      authDomain: config.authDomain || '',
      projectId: config.projectId || '',
      storageBucket: config.storageBucket || '',
      messagingSenderId: config.messagingSenderId || '',
      appId: config.appId || '',
      cat: trialCategory,
    }).toString();
    return `${appBase}#/live/${trial.ID}?${params}`;
  }
  return `${appBase}#/live/${trial.ID}?cat=${trialCategory}`;
}

export function buildQrText(trial, mode, settings, activeCategory = 'herbicide') {
  if (mode === 'online') {
    return buildPrintableTrialUrl(trial, settings, activeCategory);
  }
  const fields = settings?.qrOfflineFields || ['FormulationName', 'Dosage', 'WeedSpecies', 'Date', 'Location'];
  const lines = ['MIKLENS-TRIAL', `ID:${trial.ID}`];
  if (fields.includes('FormulationName') && trial.FormulationName) lines.push(`Product:${trial.FormulationName}`);
  if (fields.includes('InvestigatorName') && trial.InvestigatorName) lines.push(`Inv:${trial.InvestigatorName}`);
  if (fields.includes('Date') && trial.Date) lines.push(`Date:${formatDate(trial.Date)}`);
  if (fields.includes('Dosage') && trial.Dosage) lines.push(`Dose:${trial.Dosage}`);
  if (fields.includes('Location') && trial.Location) lines.push(`Loc:${trial.Location}`);
  if (fields.includes('WeedSpecies') && trial.WeedSpecies) lines.push(`Weeds:${trial.WeedSpecies}`);
  if (fields.includes('Result') && trial.Result) lines.push(`Result:${trial.Result}`);
  if (trial.Replication) lines.push(`Rep:${trial.Replication}`);
  return lines.join('\n');
}

export async function generateTrialQrCanvas({
  trial,
  canvas,
  mode,
  qrMode,
  settings,
  activeCategory,
  setQrGenerated,
  toastService,
}) {
  if (!trial || !canvas) return;
  setQrGenerated?.(false);
  const resolvedMode = mode || qrMode;
  const qrText = buildQrText(trial, resolvedMode, settings, activeCategory);
  try {
    const { default: QRCodeLib } = await import('qrcode');
    await QRCodeLib.toCanvas(canvas, qrText, {
      width: 220,
      margin: 2,
      color: { dark: '#1e293b', light: '#ffffff' },
      errorCorrectionLevel: 'H',
    });
    setQrGenerated?.(true);
  } catch (e) {
    console.error('QR gen error', e);
    toastService?.show({ msg: 'QR generation failed: ' + e.message, type: 'error' });
  }
}

export async function generateLargeScaleMasterReport({
  isViewer,
  toast,
  subTrials,
  activeCategory,
  activeProject,
  activeProjectId,
  config,
  projectAnalysis,
  getAppState,
  updateState,
  projects,
  addProjectFn,
  setAiReportRunning,
  toastService,
}) {
  if (isViewer) {
    toast?.('Viewer role cannot generate AI reports.', 'error');
    return;
  }
  if (!subTrials || subTrials.length === 0) {
    toastService?.show({ msg: 'Please add sub-trials to synthesize a report.', type: 'error' });
    return;
  }

  const { getAPIKeys, generateTextWithAI } = await import('./multiProviderAI.js');
  const keys = getAPIKeys('gemini');
  if (!keys.length) {
    toastService?.show({ msg: 'Configure Gemini API key in Settings.', type: 'error' });
    return;
  }

  setAiReportRunning?.(true);
  try {
    const subTrialText = subTrials
      .map((st) => {
        const eff = validateEfficacyData(safeJsonParse(st.EfficacyDataJSON, []));
        const obs = eff
          .map((o) => {
            const val = getObservationPrimaryValue(activeCategory, o) ?? 0;
            return `DAA ${o.daa}: value=${val}${config.primaryMetric.unit || '%'} [${(o.weedDetails || []).map((w) => `${w.species} ${w.cover}%`).join(', ')}]`;
          })
          .join('; ');
        return `Sub-trial formulation: ${st.FormulationName}, dosage: ${st.Dosage || 'N/A'}, replication: ${st.Replication}, plot: ${st.PlotNumber || 'N/A'}. History: ${obs}`;
      })
      .join('\n\n');

    const treatmentSummaryText = projectAnalysis.treatmentSummary
      .map((ts) => {
        return `Treatment: ${ts.label}, replicates: ${ts.n}, mean final ${config.primaryMetric.label}: ${ts.mean.toFixed(1)}${config.primaryMetric.unit || '%'}, CV: ${ts.cv.toFixed(1)}%`;
      })
      .join('\n');

    let anovaSummary = '';
    let postHocSummary = '';
    if (projectAnalysis.anova && !projectAnalysis.anova.error) {
      anovaSummary = `ANOVA (${projectAnalysis.analysisMethod}) on final ${config.primaryMetric.label} values: F = ${projectAnalysis.anova.fStatistic?.toFixed(2) || 'N/A'}, p = ${projectAnalysis.anova.pValue?.toFixed(4) || 'N/A'}. ${projectAnalysis.anova.significant ? 'The treatment effect is statistically significant at α=0.05.' : 'No statistically significant treatment effect was detected at α=0.05.'}`;
      if (projectAnalysis.postHoc && projectAnalysis.postHoc.groups) {
        const groups = Object.entries(projectAnalysis.postHoc.groups)
          .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
          .map(([name, letter]) => `${name} (${letter})`)
          .join(', ');
        postHocSummary = `Post-hoc Tukey HSD grouping: ${groups}.`;
      }
    }
    const warningText = [projectAnalysis.balanceWarning, projectAnalysis.missingFinalWarning, projectAnalysis.insufficientWarning]
      .filter(Boolean)
      .join(' ');
    const warningSummary = warningText ? `Note: ${warningText}` : '';

    const prompt = `You are an expert agricultural scientist evaluating a large-scale field study for the ${config.name} category. Please write a highly professional, comprehensive executive master summary (4-6 paragraphs) synthesizing study outcomes across all monitoring spots/sub-trials:\n\nProject Name: ${activeProject.Name}\nCrop: ${activeProject.Crop || 'N/A'}\nTarget ${config.targetLabel.toLowerCase()}s: ${activeProject.TargetWeed || 'N/A'}\nLocation: ${activeProject.Location || 'N/A'}\nTrial design: ${projectAnalysis.design} with ${subTrials.length} spots/sub-trials and ${projectAnalysis.treatmentSummary.map((ts) => `${ts.label} (${ts.n} reps)`).join(', ')}.\n\nTreatment summary:\n${treatmentSummaryText}\n${warningSummary ? `\n${warningSummary}` : ''}\n${anovaSummary ? `\nANOVA summary: ${anovaSummary}` : ''}\n${postHocSummary ? `\n${postHocSummary}` : ''}\n\nSub-Trial Data:\n${subTrialText}\n\nDiscuss: \n1. Overall efficacy trajectory (measured as ${config.primaryMetric.label}).\n2. ${config.targetLabel}-specific outcomes (which targets were successfully controlled/suppressed).\n3. Spatial variability (differences across replicates/spots).\n4. Definitive scientific conclusion and recommendation for future applications.`;

    const summaryText = await generateTextWithAI(
      prompt,
      `You are an expert agricultural scientist evaluating a large-scale field study for the ${config.name} category.`
    );

    const updatedProject = {
      ...activeProject,
      _aiMasterSummary: summaryText,
      _aiSummaryGeneratedAt: new Date().toISOString(),
    };
    await addProjectFn(updatedProject, getAppState);
    updateState({ projects: (projects || []).map((p) => (p.ID === activeProjectId ? updatedProject : p)) });
    toastService?.show({ msg: 'Master AI Synthesis Complete!', type: 'success' });
  } catch (err) {
    console.error(err);
    toastService?.show({ msg: 'AI synthesis failed: ' + err.message, type: 'error' });
  } finally {
    setAiReportRunning?.(false);
  }
}
