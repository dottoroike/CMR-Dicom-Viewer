import React, { useState } from 'react'
import { Gauge } from 'lucide-react'
import type { CmrCase, Language } from '../types/cmr'
import { getTranslations } from '../i18n/translations'
import { computeZScore, getCmrReferenceRanges } from '../engine/referenceRanges'
import { AhaBullseye } from './AhaBullseye'
import { StrainCurveChart } from './ClinicalCharts'

interface StrainPanelProps {
  cmrCase: CmrCase
  currentPhase: number
  lang: Language
}

export const StrainPanel: React.FC<StrainPanelProps> = ({ cmrCase, currentPhase, lang }) => {
  const t = getTranslations(lang)
  const refs = getCmrReferenceRanges(cmrCase.patient)
  const [mode, setMode] = useState<'strain_long' | 'strain_circ'>('strain_long')

  const { glsPct, gcsPct, grsPct, torsionDegCm, timeToPeakSdMs, glsCurve, gcsCurve, grsCurve } =
    cmrCase.strain

  return (
    <div className="flex flex-col gap-3.5">
      {/* 3 Primary Global Strain KPI Cards */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-lg bg-[#141A22] border border-slate-800 p-2.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">GLS</div>
          <div
            className={`text-xl font-bold font-mono-num mt-0.5 ${
              glsPct > refs.gls.high ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {glsPct.toFixed(1)}%
          </div>
          <div className="text-[10px] font-mono-num text-slate-500">
            Z: {computeZScore(glsPct, refs.gls).toFixed(1)}
          </div>
        </div>
        <div className="rounded-lg bg-[#141A22] border border-slate-800 p-2.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">GCS</div>
          <div
            className={`text-xl font-bold font-mono-num mt-0.5 ${
              gcsPct > refs.gcs.high ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {gcsPct.toFixed(1)}%
          </div>
          <div className="text-[10px] font-mono-num text-slate-500">
            Z: {computeZScore(gcsPct, refs.gcs).toFixed(1)}
          </div>
        </div>
        <div className="rounded-lg bg-[#141A22] border border-slate-800 p-2.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">GRS</div>
          <div
            className={`text-xl font-bold font-mono-num mt-0.5 ${
              grsPct < refs.grs.low ? 'text-amber-400' : 'text-teal-300'
            }`}
          >
            +{grsPct.toFixed(1)}%
          </div>
          <div className="text-[10px] font-mono-num text-slate-500">
            Ref &gt; {refs.grs.low}%
          </div>
        </div>
      </div>

      {/* Torsion & Mechanical Dyssynchrony */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-[#11161E] border border-slate-800 p-2.5">
          <div className="text-[10px] text-slate-400">{t.strain.torsion}</div>
          <div className="text-base font-bold font-mono-num text-slate-100 mt-0.5">
            {torsionDegCm.toFixed(2)} <span className="text-[10px] font-normal text-slate-400">°/cm</span>
          </div>
        </div>
        <div className="rounded-lg bg-[#11161E] border border-slate-800 p-2.5">
          <div className="text-[10px] text-slate-400">{t.strain.dyssynchrony}</div>
          <div
            className={`text-base font-bold font-mono-num mt-0.5 ${
              timeToPeakSdMs > 55 ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {timeToPeakSdMs} <span className="text-[10px] font-normal text-slate-400">ms</span>
          </div>
        </div>
      </div>

      {/* Deformation Curve */}
      <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3">
        <div className="text-xs font-semibold text-slate-200 mb-2 flex items-center gap-1.5">
          <Gauge className="w-3.5 h-3.5 text-teal-400" />
          {t.strain.curveTitle}
        </div>
        <StrainCurveChart
          glsCurve={glsCurve}
          gcsCurve={gcsCurve}
          grsCurve={grsCurve}
          currentPhase={currentPhase}
        />
      </div>

      {/* Regional Strain 17-Segment Bullseye */}
      <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-slate-200">{t.strain.bullseyeTitle}</span>
          <div className="flex items-center gap-1 bg-slate-900 rounded p-0.5 border border-slate-800">
            <button
              onClick={() => setMode('strain_long')}
              className={`px-2 py-0.5 text-[10px] rounded cursor-pointer ${
                mode === 'strain_long' ? 'bg-red-500/25 text-red-200' : 'text-slate-400'
              }`}
            >
              GLS
            </button>
            <button
              onClick={() => setMode('strain_circ')}
              className={`px-2 py-0.5 text-[10px] rounded cursor-pointer ${
                mode === 'strain_circ' ? 'bg-amber-500/25 text-amber-200' : 'text-slate-400'
              }`}
            >
              GCS
            </button>
          </div>
        </div>
        <AhaBullseye segments={cmrCase.segments} mode={mode} lang={lang} showTerritories size={212} />
      </div>
    </div>
  )
}
