/** The seven-day alert chart, hand-drawn rather than pulled from a charting library. */

import type {ReactElement} from 'react';

import type {ActivityDay} from '@/services/alert.service';

export function ActivityChart({days}: {days: ActivityDay[]}): ReactElement {
  // Floor of 1 avoids dividing by zero on an empty week.
  const peak = Math.max(1, ...days.map(day => day.count));

  return (
    <div
      className="chart"
      role="img"
      aria-label={`Alerts per day over the last ${days.length} days: ${days
        .map(day => `${day.date.toLocaleDateString(undefined, {weekday: 'short'})} ${day.count}`)
        .join(', ')}`}
    >
      {days.map(day => (
        <div className="chart-col" key={day.date.toISOString()}>
          <span className="chart-value">{day.count}</span>
          <div
            className={day.count === 0 ? 'chart-bar is-empty' : 'chart-bar'}
            style={{height: `${(day.count / peak) * 100}%`}}
          />
          <span className="chart-label">{day.label}</span>
        </div>
      ))}
    </div>
  );
}
