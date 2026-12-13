/** The seven-day alert chart, hand-drawn rather than pulled from a charting library. */

import type {ReactElement} from 'react';

import {ACTIVITY_STRINGS} from '@/constants/strings';
import type {ActivityDay} from '@/utils/alerts';

export function ActivityChart({days}: {days: ActivityDay[]}): ReactElement {
  // Floor of 1 avoids dividing by zero on an empty week.
  const peak = Math.max(1, ...days.map(day => day.count));

  return (
    <div
      className="chart"
      role="img"
      aria-label={ACTIVITY_STRINGS.chartLabel(
        days.length,
        days
          .map(day => `${day.date.toLocaleDateString(undefined, {weekday: 'short'})} ${day.count}`)
          .join(', '),
      )}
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
