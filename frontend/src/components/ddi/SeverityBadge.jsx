import React from 'react';
import { OctagonAlert, TriangleAlert, Info, CircleHelp } from 'lucide-react';

export const SEVERITIES = ['major', 'moderate', 'minor', 'unknown'];
const styles = {
  major: { label: 'Major', Icon: OctagonAlert },
  moderate: { label: 'Moderate', Icon: TriangleAlert },
  minor: { label: 'Minor', Icon: Info },
  unknown: { label: 'Unknown', Icon: CircleHelp }
};

export default function SeverityBadge({ severity }) {
  const { label, Icon } = styles[severity] || styles.unknown;
  return <span className={`ddi-badge ddi-badge-${styles[severity] ? severity : 'unknown'}`}>
    <Icon size={15} aria-hidden="true" /><span>{label}</span>
  </span>;
}
