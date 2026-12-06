import { useState } from 'react';
import type { TrafficHistoryPoint } from '../lib/ispTypes';

interface TrafficSparkChartProps {
  points: TrafficHistoryPoint[];
  height?: number;
  title?: string;
}

export function TrafficSparkChart({
  points,
  height = 220,
  title = 'Grafik Uplink Rx / Tx Real-Time (Mbps)',
}: TrafficSparkChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 680;
  const padL = 44;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const safePoints = points.length > 1 ? points : [{ timeLabel: '--:--', rxMbps: 0, txMbps: 0 }, { timeLabel: '--:--', rxMbps: 0, txMbps: 0 }];
  const maxVal = Math.max(
    10,
    ...safePoints.map((p) => Math.max(p.rxMbps, p.txMbps))
  );
  const yCeiling = Math.ceil((maxVal * 1.15) / 10) * 10;

  const toX = (idx: number) =>
    padL + (idx / Math.max(1, safePoints.length - 1)) * innerW;
  const toY = (val: number) =>
    padT + innerH - (Math.min(yCeiling, Math.max(0, val)) / yCeiling) * innerH;

  const rxPath = safePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.rxMbps).toFixed(1)}`)
    .join(' ');
  const txPath = safePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.txMbps).toFixed(1)}`)
    .join(' ');

  const rxArea = `${rxPath} L ${toX(safePoints.length - 1).toFixed(1)} ${(padT + innerH).toFixed(1)} L ${toX(0).toFixed(1)} ${(padT + innerH).toFixed(1)} Z`;

  const activePoint = hoverIdx !== null ? safePoints[hoverIdx] : safePoints[safePoints.length - 1];

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <span className="text-sm font-medium text-slate-200">{title}</span>
        <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
          <span className="text-cyan-400">
            Rx Download: {activePoint?.rxMbps.toFixed(2)} Mbps
          </span>
          <span className="text-indigo-400">
            Tx Upload: {activePoint?.txMbps.toFixed(2)} Mbps
          </span>
        </div>
      </div>

      <div className="relative w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto block select-none"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id="nocRxGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padT + innerH * (1 - ratio);
            const val = Math.round(yCeiling * ratio);
            return (
              <g key={ratio}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="#1E293B"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-500 text-[10px] font-mono"
                >
                  {val}
                </text>
              </g>
            );
          })}

          <path d={rxArea} fill="url(#nocRxGrad)" />
          <path
            d={rxPath}
            fill="none"
            stroke="#06B6D4"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d={txPath}
            fill="none"
            stroke="#818CF8"
            strokeWidth="1.75"
            strokeDasharray="4 3"
            strokeLinejoin="round"
          />

          {safePoints.map((p, idx) => {
            const x = toX(idx);
            const showLabel =
              idx === 0 ||
              idx === safePoints.length - 1 ||
              idx % Math.max(1, Math.floor(safePoints.length / 5)) === 0;
            return (
              <g key={`${p.timeLabel}-${idx}`}>
                {showLabel && (
                  <text
                    x={x}
                    y={height - 6}
                    textAnchor="middle"
                    className="fill-slate-500 text-[10px] font-mono"
                  >
                    {p.timeLabel}
                  </text>
                )}
                <rect
                  x={x - innerW / (safePoints.length * 2)}
                  y={padT}
                  width={innerW / safePoints.length}
                  height={innerH}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(idx)}
                />
              </g>
            );
          })}

          {hoverIdx !== null && safePoints[hoverIdx] && (
            <g>
              <line
                x1={toX(hoverIdx)}
                y1={padT}
                x2={toX(hoverIdx)}
                y2={padT + innerH}
                stroke="#334155"
                strokeWidth="1"
              />
              <circle
                cx={toX(hoverIdx)}
                cy={toY(safePoints[hoverIdx].rxMbps)}
                r="4"
                fill="#06B6D4"
                stroke="#070B12"
                strokeWidth="2"
              />
              <circle
                cx={toX(hoverIdx)}
                cy={toY(safePoints[hoverIdx].txMbps)}
                r="3.5"
                fill="#818CF8"
                stroke="#070B12"
                strokeWidth="2"
              />
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}
