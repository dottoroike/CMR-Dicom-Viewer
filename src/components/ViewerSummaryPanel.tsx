import React from 'react'
import { ArrowRight, Cpu, FileCheck2, HeartPulse, Layers, Waves } from 'lucide-react'
import type {
  CmrCase,
  ComputedFlowMetrics,
  ComputedFunctionMetrics,
  ComputedTissueMetrics,
  DicomSeries,
  Language,
  ModuleId,
} from '../types/cmr'

interface ViewerSummaryPanelProps {
  cmrCase: CmrCase
  activeSeries: DicomSeries
  fnMetrics: ComputedFunctionMetrics
  tissueMetrics: ComputedTissueMetrics
  flowMetrics: ComputedFlowMetrics
  onJumpModule: (mod: ModuleId) => void
  lang: Language
}

export const ViewerSummaryPanel: React.FC<ViewerSummaryPanelProps> = ({
  cmrCase,
  activeSeries,
  fnMetrics,
  tissueMetrics,
  flowMetrics,
  onJumpModule,
  lang,
}) => {
  const isId = lang === 'id'

  return (
    <div className="flex flex-col gap-3">
      {/* Quick Jump Cards across all CMR Pillars */}
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => onJumpModule('function')}
          className="text-left rounded-lg bg-[#141A22] hover:bg-[#19222D] border border-slate-800 p-3 transition-colors cursor-pointer group"
        >
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
            <span className="flex items-center gap-1">
              <HeartPulse className="w-3.5 h-3.5 text-red-400" />
              LVEF / RVEF
            </span>
            <ArrowRight className="w-3 h-3 opacity-40 group-hover:opacity-100 text-teal-400" />
          </div>
          <div className="text-lg font-bold font-mono-num text-slate-100 mt-1">
            {fnMetrics.lvefPct.toFixed(0)}%{' '}
            <span className="text-xs text-amber-400 font-normal">/ {fnMetrics.rvefPct.toFixed(0)}%</span>
          </div>
          <div className="text-[10px] font-mono-num text-slate-500">
            EDVi {fnMetrics.lvedvi.toFixed(0)} • Massi {fnMetrics.lvMassi.toFixed(0)}
          </div>
        </button>

        <button
          onClick={() => onJumpModule('tissue')}
          className="text-left rounded-lg bg-[#141A22] hover:bg-[#19222D] border border-slate-800 p-3 transition-colors cursor-pointer group"
        >
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
            <span className="flex items-center gap-1">
              <Layers className="w-3.5 h-3.5 text-orange-400" />
              LGE / ECV
            </span>
            <ArrowRight className="w-3 h-3 opacity-40 group-hover:opacity-100 text-teal-400" />
          </div>
          <div className="text-lg font-bold font-mono-num text-slate-100 mt-1">
            {tissueMetrics.lgeScarPct.toFixed(1)}%{' '}
            <span className="text-xs text-teal-300 font-normal">/ {tissueMetrics.ecvPct}%</span>
          </div>
          <div className="text-[10px] font-mono-num text-slate-500">
            T1 {tissueMetrics.nativeT1Ms}ms • T2* {tissueMetrics.t2StarMs.toFixed(1)}ms
          </div>
        </button>

        <button
          onClick={() => onJumpModule('flow')}
          className="text-left rounded-lg bg-[#141A22] hover:bg-[#19222D] border border-slate-800 p-3 transition-colors cursor-pointer group"
        >
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
            <span className="flex items-center gap-1">
              <Waves className="w-3.5 h-3.5 text-teal-400" />
              Flow Qp:Qs
            </span>
            <ArrowRight className="w-3 h-3 opacity-40 group-hover:opacity-100 text-teal-400" />
          </div>
          <div className="text-lg font-bold font-mono-num text-slate-100 mt-1">
            {flowMetrics.qpQsRatio.toFixed(2)}
          </div>
          <div className="text-[10px] font-mono-num text-slate-500">
            Ao RF {flowMetrics.aoRegurgFractionPct}% • {flowMetrics.aoPeakVelCmS} cm/s
          </div>
        </button>

        <button
          onClick={() => onJumpModule('strain')}
          className="text-left rounded-lg bg-[#141A22] hover:bg-[#19222D] border border-slate-800 p-3 transition-colors cursor-pointer group"
        >
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
            <span className="flex items-center gap-1">
              <Cpu className="w-3.5 h-3.5 text-rose-400" />
              Strain GLS
            </span>
            <ArrowRight className="w-3 h-3 opacity-40 group-hover:opacity-100 text-teal-400" />
          </div>
          <div className="text-lg font-bold font-mono-num text-slate-100 mt-1">
            {cmrCase.strain.glsPct.toFixed(1)}%
          </div>
          <div className="text-[10px] font-mono-num text-slate-500">
            GCS {cmrCase.strain.gcsPct.toFixed(1)}% • GRS +{cmrCase.strain.grsPct.toFixed(0)}%
          </div>
        </button>
      </div>

      {/* Active Series & DICOM Header Info */}
      <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3 space-y-2 text-xs">
        <div className="font-semibold text-slate-200 flex items-center justify-between">
          <span>{isId ? 'Metadata Seri Aktif' : 'Active Series Metadata'}</span>
          <span className="text-[10px] font-mono-num text-teal-400">
            {activeSeries.isRealDicom ? 'REAL DICOM' : 'CMR PHANTOM'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-y-1.5 text-[11px]">
          <span className="text-slate-500">{isId ? 'Protokol' : 'Protocol'}</span>
          <span className="text-right font-mono-num text-slate-200 truncate">{activeSeries.protocol}</span>
          <span className="text-slate-500">FOV / Slice</span>
          <span className="text-right font-mono-num text-slate-200">
            {activeSeries.fovMm} mm / {activeSeries.sliceThicknessMm}+{activeSeries.sliceGapMm} mm
          </span>
          <span className="text-slate-500">{isId ? 'Medan Magnet' : 'Field Strength'}</span>
          <span className="text-right font-mono-num text-slate-200">
            {cmrCase.patient.fieldStrength.toFixed(1)} Tesla
          </span>
          <span className="text-slate-500">{isId ? 'Indikasi' : 'Indication'}</span>
          <span className="text-right text-slate-300 leading-snug">
            {isId ? cmrCase.patient.indicationId : cmrCase.patient.indicationEn}
          </span>
        </div>
      </div>

      {/* Quick Action to Open Report */}
      <button
        onClick={() => onJumpModule('report')}
        className="w-full py-2.5 px-3 rounded-lg bg-teal-600/15 hover:bg-teal-600/25 border border-teal-500/35 text-teal-200 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
      >
        <FileCheck2 className="w-4 h-4 text-teal-400" />
        {isId ? 'Buka Laporan SCMR Lengkap & Salin SIMRS' : 'Open Full SCMR Structured Report'}
      </button>

      {/* Keyboard Shortcuts Reference */}
      <div className="rounded-lg bg-[#0B0F15] border border-slate-800/80 p-3 text-[11px] space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          {isId ? 'Pintasan Keyboard Cepat' : 'Workstation Shortcuts'}
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-slate-400">
          <div className="flex items-center justify-between">
            <span>Cine Play/Pause</span>
            <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono-num text-[10px]">Space</kbd>
          </div>
          <div className="flex items-center justify-between">
            <span>Quad 2×2</span>
            <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono-num text-[10px]">Q</kbd>
          </div>
          <div className="flex items-center justify-between">
            <span>{isId ? 'Irisan +/-' : 'Slice +/-'}</span>
            <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono-num text-[10px]">↑ / ↓</kbd>
          </div>
          <div className="flex items-center justify-between">
            <span>{isId ? 'Fase +/-' : 'Phase +/-'}</span>
            <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono-num text-[10px]">← / →</kbd>
          </div>
        </div>
      </div>
    </div>
  )
}
