import React, { useState } from 'react'
import type { AhaSegmentData, BullseyeMode, Language, LgeAlgorithm } from '../types/cmr'
import { AHA_SEGMENT_NAMES } from '../i18n/translations'

interface AhaBullseyeProps {
  segments: AhaSegmentData[]
  mode: BullseyeMode
  lang: Language
  lgeAlgo?: LgeAlgorithm
  showTerritories?: boolean
  size?: number
  printLight?: boolean
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  }
}

function ringSectorPath(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number
) {
  const p1 = polarToCartesian(cx, cy, rOuter, startDeg)
  const p2 = polarToCartesian(cx, cy, rOuter, endDeg)
  const p3 = polarToCartesian(cx, cy, rInner, endDeg)
  const p4 = polarToCartesian(cx, cy, rInner, startDeg)
  const largeArc = endDeg - startDeg > 180 ? 1 : 0
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z',
  ].join(' ')
}

/** Standard AHA 17-segment angular layout (0 deg = 12 o'clock / Anterior) */
function getSegmentGeometry(id: number): { rIn: number; rOut: number; start: number; end: number; labelR: number } {
  // Basal ring (1..6): 60 deg each, Seg 1 centered at 0 deg (-30..+30)
  if (id >= 1 && id <= 6) {
    const start = -30 + (id - 1) * 60
    return { rIn: 66, rOut: 95, start, end: start + 60, labelR: 80.5 }
  }
  // Mid ring (7..12): 60 deg each
  if (id >= 7 && id <= 12) {
    const start = -30 + (id - 7) * 60
    return { rIn: 39, rOut: 66, start, end: start + 60, labelR: 52.5 }
  }
  // Apical ring (13..16): 90 deg each, Seg 13 centered at 0 deg (-45..+45)
  if (id >= 13 && id <= 16) {
    const start = -45 + (id - 13) * 90
    return { rIn: 17, rOut: 39, start, end: start + 90, labelR: 28 }
  }
  // Segment 17 = True Apex circle
  return { rIn: 0, rOut: 17, start: 0, end: 360, labelR: 0 }
}

function getValueAndColor(
  seg: AhaSegmentData,
  mode: BullseyeMode,
  lgeAlgo: LgeAlgorithm = 'FWHM'
): { display: string; value: number; unit: string; fill: string; textDark?: boolean } {
  const algoFactor: Record<LgeAlgorithm, number> = {
    FWHM: 1.0,
    '2SD': 1.38,
    '3SD': 1.22,
    '5SD': 0.96,
    '6SD': 0.84,
  }

  switch (mode) {
    case 'thickening': {
      const v = seg.wallThickeningPct
      const fill =
        v >= 45 ? '#0d9488' : v >= 25 ? '#eab308' : v >= 12 ? '#f97316' : '#dc2626'
      return { display: `${Math.round(v)}`, value: v, unit: '%', fill, textDark: v >= 25 && v < 45 }
    }
    case 'thickness': {
      const v = seg.wallThicknessEdMm
      const fill =
        v >= 15 ? '#dc2626' : v >= 12 ? '#f97316' : v <= 5.5 ? '#3b82f6' : '#0f766e'
      return { display: v.toFixed(1), value: v, unit: 'mm', fill }
    }
    case 'lge': {
      const v = Math.min(100, Math.round(seg.lgeTransmuralityPct * algoFactor[lgeAlgo]))
      const fill =
        v === 0
          ? '#1e293b'
          : v <= 25
            ? '#ca8a04'
            : v <= 50
              ? '#ea580c'
              : v <= 75
                ? '#dc2626'
                : '#f8fafc'
      return { display: `${v}`, value: v, unit: '%', fill, textDark: v > 75 }
    }
    case 't1': {
      const v = Math.round(seg.nativeT1Ms)
      const fill =
        v < 880 ? '#2563eb' : v <= 1056 ? '#0d9488' : v <= 1120 ? '#eab308' : '#dc2626'
      return { display: `${v}`, value: v, unit: 'ms', fill, textDark: v > 1056 && v <= 1120 }
    }
    case 'ecv': {
      const v = seg.ecvPct
      const fill = v <= 29 ? '#0d9488' : v <= 34 ? '#eab308' : v <= 42 ? '#f97316' : '#dc2626'
      return { display: v.toFixed(0), value: v, unit: '%', fill, textDark: v > 29 && v <= 34 }
    }
    case 't2': {
      const v = seg.t2Ms
      const fill = v < 44 ? '#2563eb' : v <= 56 ? '#0d9488' : v <= 61 ? '#06b6d4' : '#38bdf8'
      return { display: v.toFixed(0), value: v, unit: 'ms', fill, textDark: v > 56 }
    }
    case 'strain_circ':
    case 'strain_long': {
      const v = mode === 'strain_circ' ? seg.strainCircPct : seg.strainLongPct
      // Clinical strain convention: Deep crimson = strong negative contraction, pink/blue = impaired
      const fill =
        v <= -18 ? '#b91c1c' : v <= -14 ? '#ef4444' : v <= -9 ? '#f59e0b' : '#3b82f6'
      return { display: v.toFixed(0), value: v, unit: '%', fill }
    }
    case 'mpri': {
      const v = seg.mpri
      const fill = v >= 1.7 ? '#0d9488' : v >= 1.3 ? '#eab308' : '#dc2626'
      return { display: v.toFixed(1), value: v, unit: '', fill, textDark: v >= 1.3 && v < 1.7 }
    }
  }
}

export const AhaBullseye: React.FC<AhaBullseyeProps> = ({
  segments,
  mode,
  lang,
  lgeAlgo = 'FWHM',
  showTerritories = false,
  size = 228,
  printLight = false,
}) => {
  const [hovered, setHovered] = useState<AhaSegmentData | null>(null)
  const cx = 110
  const cy = 110

  const hoveredInfo = hovered ? getValueAndColor(hovered, mode, lgeAlgo) : null

  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: size, height: size }}>
        <svg viewBox="-16 -8 252 236" className="w-full h-full">
          {/* Anatomical Orientation Markers */}
          <text
            x={cx}
            y={4}
            textAnchor="middle"
            className="text-[8.5px] font-semibold tracking-wider"
            fill={printLight ? '#475569' : '#94a3b8'}
          >
            ANT
          </text>
          <text
            x={cx}
            y={222}
            textAnchor="middle"
            className="text-[8.5px] font-semibold tracking-wider"
            fill={printLight ? '#475569' : '#94a3b8'}
          >
            INF
          </text>
          <text
            x={-11}
            y={cy + 3}
            textAnchor="start"
            className="text-[8.5px] font-semibold tracking-wider"
            fill={printLight ? '#475569' : '#94a3b8'}
          >
            SEP
          </text>
          <text
            x={231}
            y={cy + 3}
            textAnchor="end"
            className="text-[8.5px] font-semibold tracking-wider"
            fill={printLight ? '#475569' : '#94a3b8'}
          >
            LAT
          </text>

          {segments.map((seg) => {
            const geom = getSegmentGeometry(seg.id)
            const info = getValueAndColor(seg, mode, lgeAlgo)
            const isHov = hovered?.id === seg.id
            const strokeColor = printLight ? '#ffffff' : '#090b0e'

            if (seg.id === 17) {
              return (
                <g
                  key={seg.id}
                  onMouseEnter={() => setHovered(seg)}
                  onMouseLeave={() => setHovered(null)}
                  className="cursor-pointer transition-opacity"
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={geom.rOut}
                    fill={info.fill}
                    stroke={isHov ? '#ffffff' : strokeColor}
                    strokeWidth={isHov ? 2.2 : 1.4}
                  />
                  <text
                    x={cx}
                    y={cy + 3}
                    textAnchor="middle"
                    fill={info.textDark ? '#0f172a' : '#f8fafc'}
                    className="text-[8.5px] font-mono-num font-semibold pointer-events-none"
                  >
                    {info.display}
                  </text>
                </g>
              )
            }

            // Radiological SAX convention: Septal is on LEFT (counter-clockwise from Anterior 0 deg)
            // AHA order: 1 Ant(0), 2 AntSep(-60), 3 InfSep(-120), 4 Inf(180), 5 InfLat(+120), 6 AntLat(+60)
            const mirroredStart =
              seg.id <= 12
                ? -(geom.end)
                : seg.id === 13
                  ? -45
                  : seg.id === 14
                    ? -135
                    : seg.id === 15
                      ? 135
                      : 45
            const mirroredEnd = mirroredStart + (geom.end - geom.start)
            const midAngle = (mirroredStart + mirroredEnd) / 2
            const labelPos = polarToCartesian(cx, cy, geom.labelR, midAngle)

            return (
              <g
                key={seg.id}
                onMouseEnter={() => setHovered(seg)}
                onMouseLeave={() => setHovered(null)}
                className="cursor-pointer"
              >
                <path
                  d={ringSectorPath(cx, cy, geom.rIn, geom.rOut, mirroredStart, mirroredEnd)}
                  fill={info.fill}
                  stroke={isHov ? '#ffffff' : strokeColor}
                  strokeWidth={isHov ? 2.2 : 1.3}
                />
                <text
                  x={labelPos.x}
                  y={labelPos.y + 3}
                  textAnchor="middle"
                  fill={info.textDark ? '#0f172a' : '#f8fafc'}
                  className="text-[8.5px] font-mono-num font-semibold pointer-events-none"
                >
                  {info.display}
                </text>
              </g>
            )
          })}

          {/* Optional Coronary Territory Dividers (LAD / LCx / RCA) */}
          {showTerritories && (
            <g className="pointer-events-none" stroke="#f8fafc" strokeWidth="1.6" strokeDasharray="3 2" opacity={0.85}>
              {/* LAD/LCx border at +30 deg */}
              {(() => {
                const a = polarToCartesian(cx, cy, 39, 30)
                const b = polarToCartesian(cx, cy, 98, 30)
                return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
              })()}
              {/* LAD/RCA border at -90 deg */}
              {(() => {
                const a = polarToCartesian(cx, cy, 39, -90)
                const b = polarToCartesian(cx, cy, 98, -90)
                return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
              })()}
              {/* RCA/LCx border at +150 deg */}
              {(() => {
                const a = polarToCartesian(cx, cy, 39, 150)
                const b = polarToCartesian(cx, cy, 98, 150)
                return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
              })()}
            </g>
          )}
        </svg>
      </div>

      {/* Hover Tooltip Bar */}
      {!printLight && (
        <div className="mt-1.5 h-6 text-[11px] flex items-center justify-center text-slate-300">
          {hovered && hoveredInfo ? (
            <span className="px-2 py-0.5 rounded bg-slate-800/90 border border-slate-700 font-mono-num">
              <span className="text-teal-400 font-semibold">Seg {hovered.id}</span>{' '}
              {AHA_SEGMENT_NAMES[hovered.id][lang]} ({hovered.territory}):{' '}
              <strong className="text-white">
                {hoveredInfo.display}
                {hoveredInfo.unit}
              </strong>
            </span>
          ) : (
            <span className="text-slate-500 text-[10px]">
              {lang === 'id' ? 'Arahkan kursor ke segmen untuk detail' : 'Hover any segment for regional value'}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
