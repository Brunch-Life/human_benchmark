import React from 'react';
import type { DomainSummary, PeerProfileSnapshot } from '../types/benchmark';

interface RadarChartProps {
  selfSummaries: DomainSummary[];
  selfLabel?: string;
  peers?: PeerProfileSnapshot[];
  showUncertaintyBand?: boolean;
  size?: number;
}

export const RadarChart: React.FC<RadarChartProps> = ({
  selfSummaries,
  selfLabel = '我的能力边界',
  peers = [],
  showUncertaintyBand = true,
  size = 340,
}) => {
  const n = selfSummaries.length;
  if (n < 3) return null;

  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.34;
  const rings = [0.25, 0.5, 0.75, 1.0];

  const getPoint = (index: number, value: number) => {
    const angle = (Math.PI * 2 * index) / n - Math.PI / 2;
    const r = radius * Math.max(0.03, Math.min(1, value));
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  const toPath = (values: number[]) =>
    values
      .map((v, i) => {
        const pt = getPoint(i, v);
        return `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
      })
      .join(' ') + ' Z';

  const selfMasteryVals = selfSummaries.map((d) => d.mastery);
  const upperBand = selfSummaries.map((d) =>
    Math.min(1, d.mastery + d.uncertainty * 0.16)
  );
  const lowerBand = selfSummaries.map((d) =>
    Math.max(0.04, d.mastery - d.uncertainty * 0.16)
  );

  // Build donut-like uncertainty ring via evenodd fill rule
  const bandPath = `${toPath(upperBand)} ${toPath(lowerBand)}`;

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full max-w-[380px] h-auto select-none"
        role="img"
        aria-label="七大领域能力雷达图"
      >
        {/* Background grid rings */}
        {rings.map((ring) => (
          <polygon
            key={ring}
            points={selfSummaries
              .map((_, i) => {
                const pt = getPoint(i, ring);
                return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
              })
              .join(' ')}
            fill="none"
            stroke="#e2e8f0"
            strokeWidth={ring === 1 ? 1.5 : 1}
            strokeDasharray={ring === 0.5 ? '3 3' : undefined}
          />
        ))}

        {/* Radial spokes */}
        {selfSummaries.map((d, i) => {
          const outer = getPoint(i, 1);
          const labelPt = getPoint(i, 1.24);
          return (
            <g key={d.domainId}>
              <line
                x1={cx}
                y1={cy}
                x2={outer.x}
                y2={outer.y}
                stroke="#cbd5e1"
                strokeWidth={1}
              />
              <text
                x={labelPt.x}
                y={labelPt.y - 4}
                textAnchor="middle"
                dominantBaseline="middle"
                className="fill-slate-700 text-[11px] font-semibold"
              >
                {d.shortName}
              </text>
              <text
                x={labelPt.x}
                y={labelPt.y + 10}
                textAnchor="middle"
                dominantBaseline="middle"
                className="fill-slate-500 text-[10px] font-mono"
              >
                {Math.round(d.mastery * 100)}%
              </text>
            </g>
          );
        })}

        {/* Uncertainty band */}
        {showUncertaintyBand && (
          <path
            d={bandPath}
            fill="#6366f1"
            fillOpacity={0.12}
            fillRule="evenodd"
            stroke="none"
          />
        )}

        {/* Peer overlays */}
        {peers.map((peer) => {
          const vals = selfSummaries.map((selfD) => {
            const matched = peer.domainSummaries.find(
              (p) => p.domainId === selfD.domainId
            );
            return matched ? matched.mastery : 0.5;
          });
          return (
            <g key={peer.profileId}>
              <path
                d={toPath(vals)}
                fill={peer.color}
                fillOpacity={0.12}
                stroke={peer.color}
                strokeWidth={2}
                strokeDasharray="5 3"
              />
              {vals.map((v, i) => {
                const pt = getPoint(i, v);
                return (
                  <circle
                    key={i}
                    cx={pt.x}
                    cy={pt.y}
                    r={3}
                    fill={peer.color}
                  />
                );
              })}
            </g>
          );
        })}

        {/* Self polygon */}
        <path
          d={toPath(selfMasteryVals)}
          fill="#4f46e5"
          fillOpacity={0.22}
          stroke="#4f46e5"
          strokeWidth={2.4}
        />
        {selfMasteryVals.map((v, i) => {
          const pt = getPoint(i, v);
          return (
            <circle
              key={i}
              cx={pt.x}
              cy={pt.y}
              r={4}
              fill="#4f46e5"
              stroke="#ffffff"
              strokeWidth={1.5}
            />
          );
        })}
      </svg>

      {/* Legend */}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
          <span className="h-2.5 w-2.5 rounded-full bg-indigo-600" />
          {selfLabel}
        </span>
        {showUncertaintyBand && (
          <span className="inline-flex items-center gap-1.5 text-slate-500">
            <span className="h-2.5 w-2.5 rounded-sm bg-indigo-400/30 border border-indigo-300" />
            不确定度区间
          </span>
        )}
        {peers.map((p) => (
          <span key={p.profileId} className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: p.color }}
            />
            {p.displayName}
          </span>
        ))}
      </div>
    </div>
  );
};
