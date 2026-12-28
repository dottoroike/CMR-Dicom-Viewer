import React from 'react'
import { AlertTriangle, Waves } from 'lucide-react'
import type { CmrCase, ComputedFlowMetrics, Language, SeriesType } from '../types/cmr'
import { getTranslations } from '../i18n/translations'
import { FlowCurveChart } from './ClinicalCharts'

interface FlowPanelProps {
  cmrCase: CmrCase
  metrics: ComputedFlowMetrics
  currentPhase: number
  activeSeriesType: SeriesType
  onSelectFlowVessel: (type: 'FLOW_AO' | 'FLOW_MPA') => void
  offsetCorrectionCmS: number
  onOffsetChange: (val: number) => void
  antiAliasingEnabled: boolean
  onToggleAntiAliasing: () => void
  lang: Language
}

function gradeRegurg(rf: number, lang: Language): { label: string; color: string } {
  if (rf < 10) return { label: lang === 'id' ? 'Normal / Trivial' : 'Normal / Trace', color: 'text-emerald-400' }
  if (rf < 20) return { label: lang === 'id' ? 'Ringan' : 'Mild', color: 'text-amber-300' }
  if (rf < 35) return { label: lang === 'id' ? 'Sedang' : 'Moderate', color: 'text-orange-400' }
  return { label: lang === 'id' ? 'BERAT' : 'SEVERE', color: 'text-rose-400' }
}

export const FlowPanel: React.FC<FlowPanelProps> = ({
  cmrCase,
  metrics,
  currentPhase,
  activeSeriesType,
  onSelectFlowVessel,
  offsetCorrectionCmS,
  onOffsetChange,
  antiAliasingEnabled,
  onToggleAntiAliasing,
  lang,
}) => {
  const t = getTranslations(lang)
  const aoGrade = gradeRegurg(metrics.aoRegurgFractionPct, lang)
  const hasAnyAliasing = cmrCase.flow.aorta.hasAliasing || cmrCase.flow.mpa.hasAliasing

  return (
    <div className="flex flex-col gap-3.5">
      {/* Vessel Quick Switcher (Syncs Canvas!) */}
      <div className="grid grid-cols-2 gap-1.5 bg-[#0D1117] p-1 rounded-lg border border-slate-800">
        <button
          id="flow-btn-aorta"
          onClick={() => onSelectFlowVessel('FLOW_AO')}
          className={`py-1.5 px-2 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
            activeSeriesType === 'FLOW_AO'
              ? 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-500/40'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-teal-400" />
          {t.flow.aorta}
        </button>
        <button
          id="flow-btn-mpa"
          onClick={() => onSelectFlowVessel('FLOW_MPA')}
          className={`py-1.5 px-2 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
            activeSeriesType === 'FLOW_MPA'
              ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/40'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-rose-400" />
          {t.flow.mpa}
        </button>
      </div>

      {/* Qp:Qs Shunt Hero Banner */}
      <div
        className={`rounded-lg p-3 border flex items-center justify-between ${
          metrics.qpQsRatio >= 1.5
            ? 'bg-rose-950/35 border-rose-500/40'
            : metrics.qpQsRatio >= 1.2
              ? 'bg-amber-950/30 border-amber-500/40'
              : 'bg-[#11161E] border-slate-800'
        }`}
      >
        <div>
          <div className="text-[10px] uppercase tracking-wider text-slate-400">{t.flow.qpQs}</div>
          <div className="text-xs text-slate-300 mt-0.5">
            {metrics.qpQsRatio >= 1.5
              ? t.flow.shuntLR
              : metrics.qpQsRatio >= 1.2
                ? t.flow.shuntMild
                : t.flow.shuntNormal}
          </div>
        </div>
        <div
          className={`text-2xl font-bold font-mono-num ${
            metrics.qpQsRatio >= 1.5
              ? 'text-rose-400'
              : metrics.qpQsRatio >= 1.2
                ? 'text-amber-300'
                : 'text-emerald-400'
          }`}
        >
          {metrics.qpQsRatio.toFixed(2)}
        </div>
      </div>

      {/* Phase Preprocessing: Offset Correction & Anti-Aliasing Unwrap */}
      <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3 flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-300 font-medium">{t.flow.offsetCorrection}</span>
            <span className="font-mono-num text-teal-300">
              {offsetCorrectionCmS > 0 ? `+${offsetCorrectionCmS}` : offsetCorrectionCmS} cm/s
            </span>
          </div>
          <input
            id="slider-flow-offset"
            type="range"
            min={-12}
            max={12}
            step={0.5}
            value={offsetCorrectionCmS}
            onChange={(e) => onOffsetChange(Number(e.target.value))}
            className="cmr-slider w-full"
          />
        </div>

        <div className="flex items-start justify-between gap-2 pt-1 border-t border-slate-800/80">
          <div>
            <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
              {t.flow.antiAliasing}
              {hasAnyAliasing && !antiAliasingEnabled && (
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
              )}
            </div>
            <div className="text-[10.5px] text-slate-500 mt-0.5">{t.flow.antiAliasingDesc}</div>
          </div>
          <button
            id="toggle-antialiasing"
            onClick={onToggleAntiAliasing}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
              antiAliasingEnabled
                ? 'bg-teal-500/25 text-teal-200 ring-1 ring-teal-500/50'
                : 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40'
            }`}
          >
            {antiAliasingEnabled ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      {/* Comparative Hemodynamics Table: Aorta vs MPA */}
      <div className="rounded-lg bg-[#11161E] border border-slate-800 overflow-hidden">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-slate-500 border-b border-slate-800 text-left">
              <th className="py-2 px-3 font-medium">Parameter</th>
              <th className="py-2 px-2.5 font-medium text-right text-teal-400">Aorta (Qs)</th>
              <th className="py-2 px-3 font-medium text-right text-rose-400">MPA (Qp)</th>
            </tr>
          </thead>
          <tbody className="font-mono-num divide-y divide-slate-800/40">
            <tr>
              <td className="py-1.5 px-3 font-sans text-slate-300">{t.flow.forwardVol}</td>
              <td className="py-1.5 px-2.5 text-right text-slate-100">{metrics.aoForwardMl} mL</td>
              <td className="py-1.5 px-3 text-right text-slate-100">{metrics.mpaForwardMl} mL</td>
            </tr>
            <tr>
              <td className="py-1.5 px-3 font-sans text-slate-300">{t.flow.backwardVol}</td>
              <td className="py-1.5 px-2.5 text-right text-slate-100">{metrics.aoBackwardMl} mL</td>
              <td className="py-1.5 px-3 text-right text-slate-100">{metrics.mpaBackwardMl} mL</td>
            </tr>
            <tr>
              <td className="py-1.5 px-3 font-sans text-slate-300">{t.flow.netFlow}</td>
              <td className="py-1.5 px-2.5 text-right font-semibold text-teal-300">{metrics.aoNetMl} mL</td>
              <td className="py-1.5 px-3 text-right font-semibold text-rose-300">{metrics.mpaNetMl} mL</td>
            </tr>
            <tr>
              <td className="py-1.5 px-3 font-sans text-slate-300">{t.flow.regurgFraction}</td>
              <td className={`py-1.5 px-2.5 text-right font-semibold ${aoGrade.color}`}>
                {metrics.aoRegurgFractionPct}% ({aoGrade.label})
              </td>
              <td className="py-1.5 px-3 text-right text-slate-200">{metrics.mpaRegurgFractionPct}%</td>
            </tr>
            <tr>
              <td className="py-1.5 px-3 font-sans text-slate-300">{t.flow.peakVel}</td>
              <td className="py-1.5 px-2.5 text-right text-slate-100">{metrics.aoPeakVelCmS} cm/s</td>
              <td className="py-1.5 px-3 text-right text-slate-100">{metrics.mpaPeakVelCmS} cm/s</td>
            </tr>
            <tr>
              <td className="py-1.5 px-3 font-sans text-slate-300">{t.flow.peakGrad}</td>
              <td className="py-1.5 px-2.5 text-right text-slate-100">{metrics.aoPeakGradientMmHg} mmHg</td>
              <td className="py-1.5 px-3 text-right text-slate-100">{metrics.mpaPeakGradientMmHg} mmHg</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Live Flow Curve */}
      <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3">
        <div className="text-xs font-semibold text-slate-200 mb-2 flex items-center gap-1.5">
          <Waves className="w-3.5 h-3.5 text-teal-400" />
          {t.flow.flowCurveTitle}
        </div>
        <FlowCurveChart
          aoFlow={metrics.aoAdjustedFlowCurve}
          mpaFlow={metrics.mpaAdjustedFlowCurve}
          currentPhase={currentPhase}
        />
      </div>
    </div>
  )
}
