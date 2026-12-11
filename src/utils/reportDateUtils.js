/**
 * Lightweight date and ordinal/stage field helpers for reporting and data quality checks.
 * Kept dependency-free so utilities like dataQualityDoctor.js do not pull in heavy report renderers.
 */

export function normalizeReportDateKey(val) {
  if (!val) return '';
  const s = String(val).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  }
  return '';
}

export function isOrdinalOrStageField(field) {
  if (!field) return false;
  const key = typeof field === 'string' ? field : (field.key || '');
  const label = typeof field === 'string' ? field : (field.label || '');
  const type = typeof field === 'object' ? (field.type || '') : '';
  if (type === 'select' || type === 'categorical' || type === 'ordinal') return true;
  return (
    /flowerstage|growthstage|bbch|phenolog|stage$/i.test(String(key).replace(/\s+/g, '')) ||
    /\b(flower\s*stage|growth\s*stage|bbch|phenology\s*stage)\b/i.test(String(label))
  );
}
