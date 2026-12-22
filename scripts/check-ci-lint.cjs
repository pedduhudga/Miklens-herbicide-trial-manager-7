const path = require('node:path');
const { ESLint } = require('eslint');

const STRICT_ZERO_ERROR_FILES = new Set([
  'src/services/projectGreenhousePdf.js',
  'src/services/projectReportActions.js',
  'src/components/projects/ProjectGreenhousePotGrid.jsx',
  'src/services/trialQrPrintService.js',
  'src/services/trialArmImportService.js',
  'src/utils/reportDateUtils.js',
  'src/services/largeScaleReportService.js',
  'src/services/aiChatExportService.js',
  'src/services/aiActionHandlers.js',
  'src/hooks/useSync.js',
  'src/services/pdfPrimitives.js',
  'src/services/dataLayer.js',
  'src/services/firebaseDB.js',
  'src/services/sync.js',
  'src/services/syncManager.js',
  'src/services/syncTracker.js',
  'src/components/trials/TrialsByProjectView.jsx',
  'src/components/trials/TrialInlinePhotoModals.jsx',
  'src/utils/projectTheme.js',
  'src/components/projects/ProjectWorkspaceWidgets.jsx',
  'src/components/projects/ProjectSecondaryTabsView.jsx',
  'src/utils/largeScaleHelpers.js',
  'src/components/largeScaleTrials/LargeScaleSubTrialDetailTabs.jsx',
  'src/services/trialReports.js',
  'src/services/reports/trialReportHelpers.js',
  'src/services/reports/trialTextExports.js',
  'src/services/reports/trialOfficeExports.js',
  'src/utils/aiChatHelpers.js',
  'src/components/ai/AiMessageSubViews.jsx',
  'src/components/ai/AiOutcomeLabView.jsx',
  'src/services/firebaseAuth.js',
  'src/services/mfaService.js',
  'src/services/offlineStorage.js',
  'src/services/sheetMirror.js',
  'src/services/trialAutoFinalize.js',
  'src/utils/printHelper.js',
  'src/components/HarvestAiResultModal.jsx',
  'src/components/VirtualizedList.jsx',
  'src/components/trials/TrialBulkActionToolbar.jsx',
  'src/components/trials/TrialAutoHealProgressHud.jsx',
  'src/utils/trialPhotoHealerUtils.js',
  'src/components/projects/ProjectListView.jsx',
  'src/components/largeScaleTrials/LargeScalePhotoAndBulkBar.jsx',
  'src/hooks/useTrialPhotoBackgroundSync.js',
  'src/components/trials/TrialFormModal.jsx',
  'src/components/projects/ProjectFormModal.jsx',
  'src/components/projects/ProjectSideBySideView.jsx',
  'src/components/largeScale/LargeScaleProjectModal.jsx',
  'src/components/largeScale/LargeScaleSubTrialModal.jsx',
  'src/pages/Dashboard.jsx',
  'src/pages/Settings.jsx',
  'src/pages/Formulations.jsx',
  'src/pages/FormulationOptimizer.jsx',
  'src/pages/Ingredients.jsx',
  'src/pages/CompareTrials.jsx',
  'src/components/ErrorBoundary.jsx',
  'src/utils/fetchWithTimeout.js',
  'src/pages/AIAssistant.jsx',
  'src/pages/DataManagement.jsx',
  'src/pages/LargeScaleTrials.jsx',
  'src/utils/formulationIntelligence.js',
  'src/utils/formulationOptimizer.js',
  'src/pages/Projects.jsx',
  'src/pages/Trials.jsx',
  'src/utils/statsUtils.js',
  'src/utils/stats/statsDistributions.js',
  'src/utils/stats/statsAdvancedModels.js',
  'src/pages/Reports.jsx',
  'src/components/SecuritySettings.jsx',
  'src/services/reports/reportStatsHelpers.js',
  'src/components/formulations/FormulationViewCards.jsx',
]);

async function main() {
  const eslint = new ESLint();
  const results = await eslint.lintFiles(['src/']);

  const noUndefErrors = [];
  const strictFileErrors = [];

  for (const result of results) {
    const relPath = path.relative(process.cwd(), result.filePath).replace(/\\/g, '/');
    const isStrictFile = STRICT_ZERO_ERROR_FILES.has(relPath);

    for (const msg of result.messages) {
      if (msg.severity !== 2) continue;

      if (msg.ruleId === 'no-undef') {
        noUndefErrors.push(`${relPath}:${msg.line}:${msg.column} ${msg.message}`);
      }
      if (isStrictFile) {
        strictFileErrors.push(`${relPath}:${msg.line}:${msg.column} [${msg.ruleId}] ${msg.message}`);
      }
    }
  }

  if (noUndefErrors.length > 0) {
    console.error(`❌ CI Lint failed: ${noUndefErrors.length} no-undef error(s) in src/:`);
    noUndefErrors.forEach(e => console.error(`  ${e}`));
    process.exit(1);
  }

  if (strictFileErrors.length > 0) {
    console.error(`❌ CI Lint failed: ${strictFileErrors.length} error(s) in strict Phase 4 modules:`);
    strictFileErrors.forEach(e => console.error(`  ${e}`));
    process.exit(1);
  }

  console.log(`✅ CI Lint passed: 0 no-undef errors across ${results.length} files in src/ and 0 errors in strict Phase 4 modules.`);
}

main().catch((err) => {
  console.error('CI Lint crashed:', err);
  process.exit(1);
});
