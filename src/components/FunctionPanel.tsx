import React, { useState } from 'react'
import { Activity, Info } from 'lucide-react'
import type {
  BullseyeMode,
  CmrCase,
  ComputedFunctionMetrics,
  Language,
  ReferenceRange,
} from '../types/cmr'
import { getTranslations } from '../i18n/translations'
import {
  classifyByReference,
  computeZScore,
  getCmrReferenceRanges,
} from '../engine/referenceRanges'
import { AhaBullseye } from './AhaBullseye'
import { VolumeTimeChart } from './ClinicalCharts'

interface FunctionPanelProps {
  cmrCase: CmrCase
  metrics: ComputedFunctionMetrics
  currentPhase: number
  lang: Language
}

const StatusDot: React.FC<{ value: number; refRange: ReferenceRange }> = ({ value, refRange }) => {
  const status = classifyByReference(value, refRange)
  const cls =
    status === 'normal'
      ? 'bg-emerald-400'
      : status === 'borderline'
        ? 'bg-amber-400'
        : 'bg-rose-500'
  return <span className={`inline-block w-2 h-2 rounded-full ${cls}`} />
}

export const FunctionPanel: React.FC<FunctionPanelProps> = ({
  cmrCase,
  metrics,
  currentPhase,
  lang,
}) => {
  const t = getTranslations(lang)
  const refs = getCmrReferenceRanges(cmrCase.patient)
  const [bullseyeMode, setBullseyeMode] = useState<BullseyeMode>('thickening')
  const [showTerritories, setShowTerritories] = useState(true)

  const lvRows = [
    { label: 'LVEDV', val: `${metrics.lvedvMl.toFixed(0)} mL`, idx: `${metrics.lvedvi.toFixed(1)}`, rawIdx: metrics.lvedvi, ref: refs.lvedvi },
    { label: 'LVESV', val: `${metrics.lvesvMl.toFixed(0)} mL`, idx: `${metrics.lvesvi.toFixed(1)}`, rawIdx: metrics.lvesvi, ref: refs.lvesvi },
    { label: 'LVSV', val: `${metrics.lvsvMl.toFixed(0)} mL`, idx: `${metrics.lvsvi.toFixed(1)}`, rawIdx: null, ref: null },
    { label: 'LVEF', val: `${metrics.lvefPct.toFixed(1)}%`, idx: '—', rawIdx: metrics.lvefPct, ref: refs.lvef },
    { label: 'LV Mass', val: `${metrics.lvMassG.toFixed(0)} g`, idx: `${metrics.lvMassi.toFixed(1)}`, rawIdx: metrics.lvMassi, ref: refs.lvMassi },
  ]

  const rvRows = [
    { label: 'RVEDV', val: `${metrics.rvedvMl.toFixed(0)} mL`, idx: `${metrics.rvedvi.toFixed(1)}`, rawIdx: metrics.rvedvi, ref: refs.rvedvi },
    { label: 'RVESV', val: `${metrics.rvesvMl.toFixed(0)} mL`, idx: `${metrics.rvesvi.toFixed(1)}`, rawIdx: metrics.rvesvi, ref: refs.rvesvi },
    { label: 'RVEF', val: `${metrics.rvefPct.toFixed(1)}%`, idx: '—', rawIdx: metrics.rvefPct, ref: refs.rvef },
  ]

  const efStatus = classifyByReference(metrics.lvefPct, refs.lvef)

  return (
    <div className="flex flex-col gap-3.5">
      {/* KPI Hero Row */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-lg bg-[#141A22] border border-slate-800/90 p-2.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">LVEF</div>
          <div
            className={`text-xl font-bold font-mono-num mt-0.5 ${
              efStatus === 'normal'
                ? 'text-emerald-400'
                : efStatus === 'borderline'
                  ? 'text-amber-400'
                  : 'text-rose-400'
            }`}
          >
            {metrics.lvefPct.toFixed(1)}%
          </div>
          <div className="text-[10px] font-mono-num text-slate-500">
            Z: {computeZScore(metrics.lvefPct, refs.lvef).toFixed(1)}
          </div>
        </div>
        <div className="rounded-lg bg-[#141A22] border border-slate-800/90 p-2.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">RVEF</div>
          <div className="text-xl font-bold font-mono-num text-amber-300 mt-0.5">
            {metrics.rvefPct.toFixed(1)}%
          </div>
          <div className="text-[10px] font-mono-num text-slate-500">
            Z: {computeZScore(metrics.rvefPct, refs.rvef).toFixed(1)}
          </div>
        </div>
        <div className="rounded-lg bg-[#141A22] border border-slate-800/90 p-2.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">CO / CI</div>
          <div className="text-xl font-bold font-mono-num text-teal-300 mt-0.5">
            {metrics.cardiacOutputLMin.toFixed(1)}
            <span className="text-[11px] font-normal text-slate-400"> L/m</span>
          </div>
          <div className="text-[10px] font-mono-num text-slate-500">
            CI {metrics.cardiacIndex.toFixed(2)} L/m/m²
          </div>
        </div>
      </div>

      {/* Live Contour Edit Hint */}
      <div className="flex items-start gap-2 rounded-md bg-slate-900/80 border border-slate-800 px-2.5 py-2 text-[11px] text-slate-400">
        <Info className="w-3.5 h-3.5 text-teal-400 shrink-0 mt-0.5" />
        <span>{t.function.recalcNote}</span>
      </div>

      {/* LV Volumetric Table */}
      <div className="rounded-lg bg-[#11161E] border border-slate-800/90 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-800/80 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-red-500" />
            {t.function.lvTitle}
          </span>
          <span className="text-[10px] font-mono-num text-slate-500">
            BSA {metrics.bsaM2.toFixed(2)} m²
          </span>
        </div>
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-slate-500 border-b border-slate-800/60 text-left">
              <th className="py-1.5 px-3 font-medium">{t.function.metric}</th>
              <th className="py-1.5 px-2 font-medium text-right">{t.function.value}</th>
              <th className="py-1.5 px-2 font-medium text-right">{t.function.indexed}</th>
              <th className="py-1.5 px-2 font-medium text-right">{t.function.refRange}</th>
              <th className="py-1.5 px-2.5 font-medium text-right">Z</th>
            </tr>
          </thead>
          <tbody className="font-mono-num divide-y divide-slate-800/40">
            {lvRows.map((row) => {
              const z = row.ref && row.rawIdx !== null ? computeZScore(row.rawIdx, row.ref) : null
              return (
                <tr key={row.label} className="hover:bg-slate-800/30">
                  <td className="py-1.5 px-3 font-sans font-medium text-slate-300 flex items-center gap-1.5">
                    {row.ref && row.rawIdx !== null ? (
                      <StatusDot value={row.rawIdx} refRange={row.ref} />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-slate-600 inline-block" />
                    )}
                    {row.label}
                  </td>
                  <td className="py-1.5 px-2 text-right text-slate-100">{row.val}</td>
                  <td className="py-1.5 px-2 text-right text-teal-300">{row.idx}</td>
                  <td className="py-1.5 px-2 text-right text-slate-500">
                    {row.ref ? `${Math.round(row.ref.low)}–${Math.round(row.ref.high)}` : '—'}
                  </td>
                  <td
                    className={`py-1.5 px-2.5 text-right ${
                      z !== null && Math.abs(z) > 2
                        ? 'text-rose-400 font-semibold'
                        : 'text-slate-400'
                    }`}
                  >
                    {z !== null ? (z > 0 ? `+${z.toFixed(1)}` : z.toFixed(1)) : '—'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* RV & Atria Compact Table */}
      <div className="rounded-lg bg-[#11161E] border border-slate-800/90 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-800/80 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            {t.function.rvTitle} & Atria
          </span>
          <span className="text-[10px] font-mono-num text-slate-500">
            LAVi {metrics.lavi.toFixed(0)} • RAVi {metrics.ravi.toFixed(0)} mL/m²
          </span>
        </div>
        <table className="w-full text-[11px]">
          <tbody className="font-mono-num divide-y divide-slate-800/40">
            {rvRows.map((row) => {
              const z = computeZScore(row.rawIdx, row.ref)
              return (
                <tr key={row.label} className="hover:bg-slate-800/30">
                  <td className="py-1.5 px-3 font-sans font-medium text-slate-300 flex items-center gap-1.5">
                    <StatusDot value={row.rawIdx} refRange={row.ref} />
                    {row.label}
                  </td>
                  <td className="py-1.5 px-2 text-right text-slate-100">{row.val}</td>
                  <td className="py-1.5 px-2 text-right text-amber-300">{row.idx}</td>
                  <td className="py-1.5 px-2 text-right text-slate-500">
                    {Math.round(row.ref.low)}–{Math.round(row.ref.high)}
                  </td>
                  <td
                    className={`py-1.5 px-2.5 text-right ${
                      Math.abs(z) > 2 ? 'text-rose-400 font-semibold' : 'text-slate-400'
                    }`}
                  >
                    {z > 0 ? `+${z.toFixed(1)}` : z.toFixed(1)}
                  </td>
                </tr>
              )
            })}
            <tr className="hover:bg-slate-800/30">
              <td className="py-1.5 px-3 font-sans font-medium text-slate-300 flex items-center gap-1.5">
                <StatusDot value={metrics.lavi} refRange={refs.lavi} />
                LA Vol / EF
              </td>
              <td className="py-1.5 px-2 text-right text-slate-100">{metrics.lavMaxMl.toFixed(0)} mL</td>
              <td className="py-1.5 px-2 text-right text-sky-300">{metrics.lavi.toFixed(1)}</td>
              <td className="py-1.5 px-2 text-right text-slate-500">EF {metrics.laefPct.toFixed(0)}%</td>
              <td className="py-1.5 px-2.5 text-right text-slate-400">
                {computeZScore(metrics.lavi, refs.lavi).toFixed(1)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Volume-Time Curve */}
      <div className="rounded-lg bg-[#11161E] border border-slate-800/90 p-3">
        <div className="text-xs font-semibold text-slate-200 mb-2 flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5 text-teal-400" />
          {t.function.volumeCurve}
        </div>
        <VolumeTimeChart
          lvCurve={metrics.lvVolumeCurveMl}
          rvCurve={metrics.rvVolumeCurveMl}
          currentPhase={currentPhase}
          edPhase={cmrCase.edPhase}
          esPhase={cmrCase.esPhase}
        />
      </div>

      {/* 17-Segment AHA Bullseye */}
      <div className="rounded-lg bg-[#11161E] border border-slate-800/90 p-3">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-xs font-semibold text-slate-200">{t.function.bullseyeTitle}</span>
          <div className="flex items-center gap-1 bg-slate-900 rounded p-0.5 border border-slate-800">
            <button
              onClick={() => setBullseyeMode('thickening')}
              className={`px-2 py-0.5 text-[10px] rounded cursor-pointer ${
                bullseyeMode === 'thickening' ? 'bg-teal-500/25 text-teal-200' : 'text-slate-400'
              }`}
            >
              Thickening %
            </button>
            <button
              onClick={() => setBullseyeMode('thickness')}
              className={`px-2 py-0.5 text-[10px] rounded cursor-pointer ${
                bullseyeMode === 'thickness' ? 'bg-teal-500/25 text-teal-200' : 'text-slate-400'
              }`}
            >
              ED mm
            </button>
          </div>
        </div>
        <AhaBullseye
          segments={cmrCase.segments}
          mode={bullseyeMode}
          lang={lang}
          showTerritories={showTerritories}
          size={212}
        />
        <label className="mt-2 flex items-center justify-center gap-2 text-[11px] text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            checked={showTerritories}
            onChange={(e) => setShowTerritories(e.target.checked)}
            className="accent-teal-500"
          />
          {t.function.showTerritories}
        </label>
      </div>
    </div>
  )
}
