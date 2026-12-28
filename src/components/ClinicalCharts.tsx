import React from 'react'

interface VolumeTimeChartProps {
  lvCurve: number[]
  rvCurve: number[]
  currentPhase: number
  edPhase: number
  esPhase: number
}

export const VolumeTimeChart: React.FC<VolumeTimeChartProps> = ({
  lvCurve,
  rvCurve,
  currentPhase,
  edPhase,
  esPhase,
}) => {
  const w = 310
  const h = 118
  const padL = 32
  const padR = 10
  const padT = 12
  const padB = 20

  const allVals = [...lvCurve, ...rvCurve]
  const maxV = Math.max(120, Math.ceil(Math.max(...allVals) / 25) * 25)
  const minV = 0
  const n = Math.max(2, lvCurve.length)

  const xOf = (i: number) => padL + (i / (n - 1)) * (w - padL - padR)
  const yOf = (v: number) => h - padB - ((v - minV) / (maxV - minV)) * (h - padT - padB)

  const toPath = (arr: number[]) =>
    arr.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(' ')

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto block">
      {/* Gridlines */}
      {[0, 0.5, 1].map((frac) => {
        const val = Math.round(maxV * frac)
        const y = yOf(val)
        return (
          <g key={frac}>
            <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#1e293b" strokeWidth="1" />
            <text x={padL - 5} y={y + 3} textAnchor="end" fill="#64748b" className="text-[9px] font-mono-num">
              {val}
            </text>
          </g>
        )
      })}

      {/* ED & ES markers */}
      <line x1={xOf(edPhase)} y1={padT} x2={xOf(edPhase)} y2={h - padB} stroke="#10b981" strokeDasharray="2 2" strokeWidth="1" opacity={0.6} />
      <line x1={xOf(esPhase)} y1={padT} x2={xOf(esPhase)} y2={h - padB} stroke="#f59e0b" strokeDasharray="2 2" strokeWidth="1" opacity={0.6} />
      <text x={xOf(esPhase) + 3} y={padT + 8} fill="#f59e0b" className="text-[8px] font-mono-num">ES</text>

      {/* RV & LV Curves */}
      <path d={toPath(rvCurve)} fill="none" stroke="#f59e0b" strokeWidth="1.6" strokeDasharray="3 2" opacity={0.85} />
      <path d={toPath(lvCurve)} fill="none" stroke="#ef4444" strokeWidth="2.2" />

      {/* Current Phase Playhead */}
      <line
        x1={xOf(currentPhase)}
        y1={padT}
        x2={xOf(currentPhase)}
        y2={h - padB}
        stroke="#14b8a6"
        strokeWidth="1.2"
      />
      <circle cx={xOf(currentPhase)} cy={yOf(lvCurve[currentPhase] ?? 0)} r="3.4" fill="#ef4444" stroke="#fff" strokeWidth="1" />

      {/* Legend */}
      <text x={padL} y={h - 4} fill="#64748b" className="text-[8px] font-mono-num">0% R-R</text>
      <text x={w - padR} y={h - 4} textAnchor="end" fill="#64748b" className="text-[8px] font-mono-num">100% R-R</text>
      <g transform={`translate(${w - 94}, 8)`}>
        <line x1="0" y1="0" x2="10" y2="0" stroke="#ef4444" strokeWidth="2" />
        <text x="14" y="3" fill="#cbd5e1" className="text-[8.5px]">LV</text>
        <line x1="38" y1="0" x2="48" y2="0" stroke="#f59e0b" strokeWidth="1.6" strokeDasharray="3 2" />
        <text x="52" y="3" fill="#cbd5e1" className="text-[8.5px]">RV (mL)</text>
      </g>
    </svg>
  )
}

interface FlowCurveChartProps {
  aoFlow: number[]
  mpaFlow: number[]
  currentPhase: number
}

export const FlowCurveChart: React.FC<FlowCurveChartProps> = ({ aoFlow, mpaFlow, currentPhase }) => {
  const w = 310
  const h = 134
  const padL = 36
  const padR = 10
  const padT = 14
  const padB = 20

  const all = [...aoFlow, ...mpaFlow, 0]
  const maxY = Math.max(120, Math.ceil(Math.max(...all) / 100) * 100)
  const minY = Math.min(-60, Math.floor(Math.min(...all) / 100) * 100)
  const n = Math.max(2, aoFlow.length)

  const xOf = (i: number) => padL + (i / (n - 1)) * (w - padL - padR)
  const yOf = (v: number) => h - padB - ((v - minY) / (maxY - minY)) * (h - padT - padB)
  const zeroY = yOf(0)

  const toPath = (arr: number[]) =>
    arr.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(' ')

  const aoArea = `${toPath(aoFlow)} L ${xOf(n - 1).toFixed(1)} ${zeroY.toFixed(1)} L ${xOf(0).toFixed(1)} ${zeroY.toFixed(1)} Z`

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto block">
      {[minY, 0, Math.round(maxY / 2), maxY].map((val) => {
        const y = yOf(val)
        return (
          <g key={val}>
            <line
              x1={padL}
              y1={y}
              x2={w - padR}
              y2={y}
              stroke={val === 0 ? '#475569' : '#1e293b'}
              strokeWidth={val === 0 ? '1.3' : '1'}
            />
            <text x={padL - 5} y={y + 3} textAnchor="end" fill="#64748b" className="text-[8.5px] font-mono-num">
              {val}
            </text>
          </g>
        )
      })}

      <path d={aoArea} fill="rgba(20, 184, 166, 0.14)" />
      <path d={toPath(mpaFlow)} fill="none" stroke="#f43f5e" strokeWidth="1.8" strokeDasharray="4 2" />
      <path d={toPath(aoFlow)} fill="none" stroke="#14b8a6" strokeWidth="2.2" />

      <line x1={xOf(currentPhase)} y1={padT} x2={xOf(currentPhase)} y2={h - padB} stroke="#94a3b8" strokeDasharray="2 2" strokeWidth="1" />
      <circle cx={xOf(currentPhase)} cy={yOf(aoFlow[currentPhase] ?? 0)} r="3.2" fill="#14b8a6" stroke="#fff" strokeWidth="1" />

      <text x={padL} y={h - 4} fill="#64748b" className="text-[8px] font-mono-num">0 ms</text>
      <text x={w - padR} y={h - 4} textAnchor="end" fill="#64748b" className="text-[8px] font-mono-num">mL/s</text>
      <g transform={`translate(${w - 108}, 9)`}>
        <line x1="0" y1="0" x2="10" y2="0" stroke="#14b8a6" strokeWidth="2" />
        <text x="14" y="3" fill="#cbd5e1" className="text-[8.5px]">Aorta</text>
        <line x1="48" y1="0" x2="58" y2="0" stroke="#f43f5e" strokeWidth="1.8" strokeDasharray="3 2" />
        <text x="62" y="3" fill="#cbd5e1" className="text-[8.5px]">MPA</text>
      </g>
    </svg>
  )
}

interface T2StarDecayChartProps {
  echoes: { teMs: number; signal: number }[]
  t2StarMs: number
}

export const T2StarDecayChart: React.FC<T2StarDecayChartProps> = ({ echoes, t2StarMs }) => {
  const w = 310
  const h = 118
  const padL = 32
  const padR = 12
  const padT = 12
  const padB = 22

  const xOf = (te: number) => padL + (te / 20) * (w - padL - padR)
  const yOf = (s: number) => h - padB - (s / 100) * (h - padT - padB)

  const makeExp = (tau: number) =>
    Array.from({ length: 30 }, (_, i) => {
      const te = 1 + (i / 29) * 19
      return `${i === 0 ? 'M' : 'L'} ${xOf(te).toFixed(1)} ${yOf(100 * Math.exp(-te / tau)).toFixed(1)}`
    }).join(' ')

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto block">
      {[0, 50, 100].map((v) => (
        <g key={v}>
          <line x1={padL} y1={yOf(v)} x2={w - padR} y2={yOf(v)} stroke="#1e293b" strokeWidth="1" />
          <text x={padL - 5} y={yOf(v) + 3} textAnchor="end" fill="#64748b" className="text-[8.5px] font-mono-num">
            {v}%
          </text>
        </g>
      ))}
      {/* Normal 20ms & Severe 10ms reference thresholds */}
      <path d={makeExp(20)} fill="none" stroke="#10b981" strokeDasharray="3 3" strokeWidth="1.1" opacity={0.55} />
      <path d={makeExp(10)} fill="none" stroke="#ef4444" strokeDasharray="3 3" strokeWidth="1.1" opacity={0.55} />

      {/* Patient fit curve */}
      <path d={makeExp(t2StarMs)} fill="none" stroke={t2StarMs < 10 ? '#ef4444' : t2StarMs < 20 ? '#f59e0b' : '#14b8a6'} strokeWidth="2.2" />

      {echoes.map((e) => (
        <circle key={e.teMs} cx={xOf(e.teMs)} cy={yOf(e.signal)} r="3" fill="#f8fafc" stroke="#0f172a" strokeWidth="1" />
      ))}

      <text x={padL} y={h - 4} fill="#64748b" className="text-[8px] font-mono-num">TE 2 ms</text>
      <text x={w - padR} y={h - 4} textAnchor="end" fill="#64748b" className="text-[8px] font-mono-num">TE 20 ms</text>
      <text x={w - padR} y={padT + 8} textAnchor="end" fill="#10b981" className="text-[8px] font-mono-num">Ref 20ms</text>
      <text x={w - padR} y={padT + 19} textAnchor="end" fill="#ef4444" className="text-[8px] font-mono-num">Crit 10ms</text>
    </svg>
  )
}

interface PerfusionCurveChartProps {
  timeS: number[]
  stressSi: number[]
  restSi: number[]
}

export const PerfusionCurveChart: React.FC<PerfusionCurveChartProps> = ({ timeS, stressSi, restSi }) => {
  const w = 310
  const h = 116
  const padL = 32
  const padR = 12
  const padT = 12
  const padB = 20

  const maxY = Math.max(240, ...stressSi, ...restSi)
  const maxX = Math.max(30, ...timeS)
  const xOf = (t: number) => padL + (t / maxX) * (w - padL - padR)
  const yOf = (v: number) => h - padB - (v / maxY) * (h - padT - padB)

  const path = (arr: number[]) =>
    arr.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(timeS[i] ?? i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(' ')

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto block">
      {[0, 120, 240].map((v) => (
        <g key={v}>
          <line x1={padL} y1={yOf(v)} x2={w - padR} y2={yOf(v)} stroke="#1e293b" strokeWidth="1" />
          <text x={padL - 5} y={yOf(v) + 3} textAnchor="end" fill="#64748b" className="text-[8.5px] font-mono-num">
            {v}
          </text>
        </g>
      ))}
      <path d={path(restSi)} fill="none" stroke="#38bdf8" strokeWidth="1.8" strokeDasharray="3 2" />
      <path d={path(stressSi)} fill="none" stroke="#f97316" strokeWidth="2.2" />
      <g transform={`translate(${w - 110}, 9)`}>
        <line x1="0" y1="0" x2="10" y2="0" stroke="#f97316" strokeWidth="2" />
        <text x="14" y="3" fill="#cbd5e1" className="text-[8.5px]">Stress</text>
        <line x1="52" y1="0" x2="62" y2="0" stroke="#38bdf8" strokeWidth="1.8" strokeDasharray="3 2" />
        <text x="66" y="3" fill="#cbd5e1" className="text-[8.5px]">Rest</text>
      </g>
      <text x={padL} y={h - 4} fill="#64748b" className="text-[8px] font-mono-num">0 s</text>
      <text x={w - padR} y={h - 4} textAnchor="end" fill="#64748b" className="text-[8px] font-mono-num">{Math.round(maxX)} s</text>
    </svg>
  )
}

interface StrainCurveChartProps {
  glsCurve: number[]
  gcsCurve: number[]
  grsCurve: number[]
  currentPhase: number
}

export const StrainCurveChart: React.FC<StrainCurveChartProps> = ({
  glsCurve,
  gcsCurve,
  grsCurve,
  currentPhase,
}) => {
  const w = 310
  const h = 132
  const padL = 34
  const padR = 10
  const padT = 14
  const padB = 20

  const maxY = 55
  const minY = -30
  const n = Math.max(2, glsCurve.length)
  const xOf = (i: number) => padL + (i / (n - 1)) * (w - padL - padR)
  const yOf = (v: number) => h - padB - ((v - minY) / (maxY - minY)) * (h - padT - padB)

  const path = (arr: number[]) =>
    arr.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(' ')

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto block">
      {[-25, 0, 25, 50].map((v) => (
        <g key={v}>
          <line
            x1={padL}
            y1={yOf(v)}
            x2={w - padR}
            y2={yOf(v)}
            stroke={v === 0 ? '#475569' : '#1e293b'}
            strokeWidth={v === 0 ? '1.3' : '1'}
          />
          <text x={padL - 5} y={yOf(v) + 3} textAnchor="end" fill="#64748b" className="text-[8.5px] font-mono-num">
            {v}%
          </text>
        </g>
      ))}
      <path d={path(grsCurve)} fill="none" stroke="#10b981" strokeWidth="1.9" />
      <path d={path(gcsCurve)} fill="none" stroke="#f59e0b" strokeWidth="1.9" />
      <path d={path(glsCurve)} fill="none" stroke="#ef4444" strokeWidth="2.1" />

      <line x1={xOf(currentPhase)} y1={padT} x2={xOf(currentPhase)} y2={h - padB} stroke="#14b8a6" strokeWidth="1.1" strokeDasharray="2 2" />

      <g transform={`translate(${w - 134}, 9)`}>
        <line x1="0" y1="0" x2="8" y2="0" stroke="#10b981" strokeWidth="2" />
        <text x="11" y="3" fill="#cbd5e1" className="text-[8px]">GRS</text>
        <line x1="40" y1="0" x2="48" y2="0" stroke="#f59e0b" strokeWidth="2" />
        <text x="51" y="3" fill="#cbd5e1" className="text-[8px]">GCS</text>
        <line x1="80" y1="0" x2="88" y2="0" stroke="#ef4444" strokeWidth="2" />
        <text x="91" y="3" fill="#cbd5e1" className="text-[8px]">GLS</text>
      </g>
      <text x={padL} y={h - 4} fill="#64748b" className="text-[8px] font-mono-num">ED</text>
      <text x={w - padR} y={h - 4} textAnchor="end" fill="#64748b" className="text-[8px] font-mono-num">ED (100%)</text>
    </svg>
  )
}
