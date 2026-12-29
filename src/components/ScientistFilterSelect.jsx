import { formatInvestigatorName } from '../utils/helpers.js';

/**
 * Reusable scientist/owner filter dropdown used across Trials, Formulations, and Dashboard.
 */
export default function ScientistFilterSelect({
  value = 'all',
  onChange,
  ownerOptions = [],
  allLabel = 'All Scientists',
  mineLabel = 'My Data Only',
  othersLabel = 'Shared / Others',
  className = '',
  ariaLabel = 'Filter by Scientist',
}) {
  return (
    <select
      value={value}
      onChange={e => onChange && onChange(e.target.value)}
      aria-label={ariaLabel}
      className={className}
    >
      <option value="all">{allLabel}</option>
      <option value="mine">{mineLabel}</option>
      <option value="others">{othersLabel}</option>
      {ownerOptions.length > 0 && (
        <optgroup label="Scientist">
          {ownerOptions.map(owner => (
            <option key={owner} value={owner}>
              {formatInvestigatorName(owner)}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
