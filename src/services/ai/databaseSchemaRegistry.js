// src/services/ai/databaseSchemaRegistry.js
// Canonical Database Schema Registry for Miklens Trial Manager
// Describes collections, field types, foreign keys, category-specific fields,
// searchable/filterable dimensions, and scientific interpretation rules.

export const DATABASE_SCHEMA_REGISTRY = {
  trials: {
    collectionKey: 'trials',
    primaryKey: 'ID',
    foreignKeys: {
      FormulationID: { references: 'formulations', targetKey: 'ID' },
      ProjectID: { references: 'projects', targetKey: 'ID' },
      BlockID: { references: 'blocks', targetKey: 'ID' },
    },
    fields: {
      ID: { type: 'string', searchable: true },
      Category: { type: 'enum', values: ['herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant'], default: 'herbicide' },
      FormulationID: { type: 'string', foreignKey: 'formulations.ID' },
      FormulationName: { type: 'string', searchable: true },
      ProjectID: { type: 'string', foreignKey: 'projects.ID' },
      Dosage: { type: 'string', searchable: true, scientific: 'application_rate' },
      Crop: { type: 'string', searchable: true, filterable: true },
      Location: { type: 'string', searchable: true, filterable: true },
      InvestigatorName: { type: 'string', searchable: true, filterable: true },
      Date: { type: 'date', filterable: true, sortable: true },
      Temperature: { type: 'number', unit: '°C', scientific: 'microclimate' },
      Humidity: { type: 'number', unit: '%', scientific: 'microclimate' },
      Rainfall: { type: 'number', unit: 'mm', scientific: 'rainfastness_and_regrowth' },
      WindSpeed: { type: 'number', unit: 'km/h', scientific: 'drift_risk' },
      IsCompleted: { type: 'boolean', filterable: true },
      ControlFinalized: { type: 'boolean', filterable: true },
      FinalEfficacy: { type: 'number', unit: '%', scientific: 'primary_efficacy_summary' },
      FinalControlDuration: { type: 'number', unit: 'days', scientific: 'ewrs_70pct_sustained_days' },
      EfficacyDataJSON: { type: 'json_array', scientific: 'daa_observation_timeline' },
      PhotoURLs: { type: 'json_array', scientific: 'visual_evidence' },
      WeedPhotosJSON: { type: 'json_array', scientific: 'visual_evidence' },
      Notes: { type: 'string', searchable: true },
    },
    categoryTargetFields: {
      herbicide: ['WeedSpecies', 'WeedTarget', 'Target'],
      fungicide: ['DiseaseTarget', 'Pathogen', 'Target'],
      pesticide: ['PestTarget', 'InsectTarget', 'Target'],
      nutrition: ['NutrientType', 'Target'],
      biostimulant: ['BiostimulantType', 'Target'],
    },
  },
  formulations: {
    collectionKey: 'formulations',
    primaryKey: 'ID',
    fields: {
      ID: { type: 'string', searchable: true },
      Category: { type: 'enum', values: ['herbicide', 'fungicide', 'pesticide', 'nutrition', 'biostimulant'], default: 'herbicide' },
      Name: { type: 'string', searchable: true },
      Code: { type: 'string', searchable: true },
      Dosage: { type: 'string', searchable: true },
      IngredientsJSON: { type: 'json_array', scientific: 'recipe_composition' },
      EstimatedCost: { type: 'number', unit: '₹/L' },
      Notes: { type: 'string', searchable: true },
      CreatedAt: { type: 'date', sortable: true },
    },
  },
  ingredients: {
    collectionKey: 'ingredients',
    primaryKey: 'ID',
    fields: {
      ID: { type: 'string' },
      Category: { type: 'string', filterable: true },
      Name: { type: 'string', searchable: true },
      Type: { type: 'string', filterable: true },
      CostPerUnit: { type: 'number', unit: '₹' },
      Unit: { type: 'string' },
      Supplier: { type: 'string', searchable: true },
      HRAC: { type: 'string', searchable: true, scientific: 'mode_of_action' },
      ModeOfAction: { type: 'string', searchable: true, scientific: 'mode_of_action' },
    },
  },
  projects: {
    collectionKey: 'projects',
    primaryKey: 'ID',
    fields: {
      ID: { type: 'string' },
      Category: { type: 'string', filterable: true },
      ProjectName: { type: 'string', searchable: true },
      Design: { type: 'string', filterable: true },
      Location: { type: 'string', searchable: true },
      Crop: { type: 'string', searchable: true },
      InvestigatorName: { type: 'string', searchable: true },
    },
  },
  blocks: {
    collectionKey: 'blocks',
    primaryKey: 'ID',
    foreignKeys: { ProjectID: { references: 'projects', targetKey: 'ID' } },
    fields: {
      ID: { type: 'string' },
      Category: { type: 'string', filterable: true },
      ProjectID: { type: 'string', foreignKey: 'projects.ID' },
      Name: { type: 'string', searchable: true },
      ReplicateCount: { type: 'number' },
    },
  },
  organisations: {
    collectionKey: 'organisations',
    primaryKey: 'ID',
    fields: {
      ID: { type: 'string' },
      Name: { type: 'string', searchable: true },
      Location: { type: 'string', searchable: true },
    },
  },
  sprayLogs: {
    collectionKey: 'sprayLogs',
    primaryKey: 'ID',
    foreignKeys: { TrialID: { references: 'trials', targetKey: 'ID' } },
    fields: {
      ID: { type: 'string' },
      TrialID: { type: 'string', foreignKey: 'trials.ID' },
      Date: { type: 'date', sortable: true },
      Temperature: { type: 'number', unit: '°C' },
      Humidity: { type: 'number', unit: '%' },
      WindSpeed: { type: 'number', unit: 'km/h' },
    },
  },
  analysisLogs: {
    collectionKey: 'analysisLogs',
    primaryKey: 'ID',
    fields: {
      ID: { type: 'string' },
      Category: { type: 'string', filterable: true },
      Type: { type: 'string', filterable: true },
      CreatedAt: { type: 'date', sortable: true },
    },
  },
};

/**
 * Returns category-aware schema metadata for planning queries.
 */
export function getSchemaForCategory(category = 'herbicide') {
  const cat = String(category || 'herbicide').trim().toLowerCase();
  return {
    category: cat,
    targetFields: DATABASE_SCHEMA_REGISTRY.trials.categoryTargetFields[cat] || ['Target'],
    collections: DATABASE_SCHEMA_REGISTRY,
  };
}
