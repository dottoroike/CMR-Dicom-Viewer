import React, { useEffect, useState } from 'react'
import { Check, Copy, Download, Printer, RefreshCw } from 'lucide-react'
import type {
  CmrCase,
  ComputedFlowMetrics,
  ComputedFunctionMetrics,
  ComputedTissueMetrics,
  Language,
  LgeAlgorithm,
} from '../types/cmr'
import { getTranslations } from '../i18n/translations'
import { buildPlainTextScmrReport, type ClinicalInsight } from '../engine/clinicalIntelligence'
import {
  classifyByReference,
  computeZScore,
  getCmrReferenceRanges,
} from '../engine/referenceRanges'
import { AhaBullseye } from './AhaBullseye'

interface ReportViewProps {
  cmrCase: CmrCase
  fnMetrics: ComputedFunctionMetrics
  tissueMetrics: ComputedTissueMetrics
  flowMetrics: ComputedFlowMetrics
  insight: ClinicalInsight
  lgeAlgo: LgeAlgorithm
  lang: Language
}

export const ReportView: React.FC<ReportViewProps> = ({
  cmrCase,
  fnMetrics,
  tissueMetrics,
  flowMetrics,
  insight,
  lgeAlgo,
  lang,
}) => {
  const t = getTranslations(lang)
  const refs = getCmrReferenceRanges(cmrCase.patient)
  const [copied, setCopied] = useState(false)

  const defaultImpressionText = () =>
    [
      ...insight.bullets.map((b) => `• ${b}`),
      '',
      lang === 'id' ? 'Rekomendasi:' : 'Recommendations:',
      ...insight.recommendations.map((r) => `- ${r}`),
    ].join('\n')

  const [impressionText, setImpressionText] = useState<string>(defaultImpressionText)

  // Refresh editable impression when case or language switches
  useEffect(() => {
    setImpressionText(defaultImpressionText())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cmrCase.id, lang, insight.headline, lgeAlgo, fnMetrics.lvefPct.toFixed(1), tissueMetrics.ecvPct.toFixed(1), flowMetrics.qpQsRatio])

  const handleCopyText = async () => {
    const plain = buildPlainTextScmrReport(
      cmrCase,
      fnMetrics,
      tissueMetrics,
      flowMetrics,
      insight,
      impressionText,
      lang,
      lgeAlgo
    )
    try {
      await navigator.clipboard.writeText(plain)
      setCopied(true)
      setTimeout(() => setCopied(false), 2200)
    } catch {
      // Fallback textarea copy
      const ta = document.createElement('textarea')
      ta.value = plain
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
      setCopied(true)
      setTimeout(() => setCopied(false), 2200)
    }
  }

  const handleExportJson = () => {
    const payload = {
      generator: 'KardiaCMR v1.0 (SCMR Structured Export)',
      exportedAt: new Date().toISOString(),
      patient: cmrCase.patient,
      function: fnMetrics,
      tissue: tissueMetrics,
      flow: flowMetrics,
      strain: cmrCase.strain,
      impression: { headline: insight.headline, details: impressionText },
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `KardiaCMR_${cmrCase.patient.id}_${cmrCase.patient.studyDate}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const summaryRows = [
    { name: 'LVEDV / LVEDVi', val: `${fnMetrics.lvedvMl.toFixed(0)} mL`, idx: `${fnMetrics.lvedvi.toFixed(1)} mL/m²`, raw: fnMetrics.lvedvi, ref: refs.lvedvi },
    { name: 'LVESV / LVESVi', val: `${fnMetrics.lvesvMl.toFixed(0)} mL`, idx: `${fnMetrics.lvesvi.toFixed(1)} mL/m²`, raw: fnMetrics.lvesvi, ref: refs.lvesvi },
    { name: 'LVEF', val: `${fnMetrics.lvefPct.toFixed(1)} %`, idx: '—', raw: fnMetrics.lvefPct, ref: refs.lvef },
    { name: 'LV Mass / LVMi', val: `${fnMetrics.lvMassG.toFixed(0)} g`, idx: `${fnMetrics.lvMassi.toFixed(1)} g/m²`, raw: fnMetrics.lvMassi, ref: refs.lvMassi },
    { name: 'RVEDV / RVEDVi', val: `${fnMetrics.rvedvMl.toFixed(0)} mL`, idx: `${fnMetrics.rvedvi.toFixed(1)} mL/m²`, raw: fnMetrics.rvedvi, ref: refs.rvedvi },
    { name: 'RVEF', val: `${fnMetrics.rvefPct.toFixed(1)} %`, idx: '—', raw: fnMetrics.rvefPct, ref: refs.rvef },
    { name: 'LA Volume / LAVi', val: `${fnMetrics.lavMaxMl.toFixed(0)} mL`, idx: `${fnMetrics.lavi.toFixed(1)} mL/m²`, raw: fnMetrics.lavi, ref: refs.lavi },
  ]

  const p = cmrCase.patient

  return (
    <div className="flex-1 overflow-y-auto bg-[#080B0F] p-4 sm:p-6">
      {/* Action Header Bar */}
      <div className="no-print max-w-5xl mx-auto mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-100">{t.report.title}</h2>
          <p className="text-xs text-slate-400">
            {p.name} ({p.id}) • {p.scanner} ({p.fieldStrength.toFixed(1)}T)
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            id="btn-report-refresh"
            onClick={() => setImpressionText(defaultImpressionText())}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#141A23] hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-teal-400" />
            {t.report.regenerateAi}
          </button>
          <button
            id="btn-report-copy"
            onClick={handleCopyText}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-slate-950 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? t.report.copied : t.report.copyText}
          </button>
          <button
            id="btn-report-json"
            onClick={handleExportJson}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#141A23] hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-300" />
            {t.report.exportJson}
          </button>
          <button
            id="btn-report-print"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-slate-100 hover:bg-white text-slate-900 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            {t.report.printPdf}
          </button>
        </div>
      </div>

      {/* Printable Clinical Report Sheet */}
      <article className="print-report max-w-5xl mx-auto rounded-xl bg-[#11161E] border border-slate-800 p-6 sm:p-8 space-y-6">
        {/* Hospital / Institution Banner */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-widest text-teal-400">
              {p.institution}
            </div>
            <h3 className="text-xl font-bold text-slate-100 mt-0.5">
              {lang === 'id' ? 'LAPORAN PEMERIKSAAN CARDIAC MRI' : 'CARDIAC MAGNETIC RESONANCE REPORT'}
            </h3>
            <div className="text-xs text-slate-400 mt-1">
              {lang === 'id' ? p.indicationId : p.indicationEn}
            </div>
          </div>
          <div className="text-right font-mono-num text-xs text-slate-400">
            <div className="font-semibold text-slate-200">{cmrCase.code}</div>
            <div>{p.studyDate}</div>
            <div>
              {p.scanner} ({p.fieldStrength.toFixed(1)}T)
            </div>
          </div>
        </div>

        {/* Patient Demographics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-[#0B0F15] border border-slate-800/80 p-3.5 text-xs">
          <div>
            <div className="text-[10px] uppercase text-slate-500">
              {lang === 'id' ? 'Nama Pasien / No. RM' : 'Patient / MRN'}
            </div>
            <div className="font-semibold text-slate-100 mt-0.5">{p.name}</div>
            <div className="font-mono-num text-slate-400">{p.id}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">
              {t.sidebar.age} / {t.sidebar.sex}
            </div>
            <div className="font-semibold text-slate-100 mt-0.5">
              {p.age} {lang === 'id' ? 'thn' : 'yrs'} / {p.sex === 'M' ? t.sidebar.male : t.sidebar.female}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">
              {lang === 'id' ? 'Antropometri / BSA' : 'Anthropometry / BSA'}
            </div>
            <div className="font-mono-num text-slate-100 mt-0.5">
              {p.heightCm} cm / {p.weightKg} kg
            </div>
            <div className="font-mono-num text-teal-400">BSA {fnMetrics.bsaM2.toFixed(2)} m²</div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">
              {lang === 'id' ? 'Fisiologi / Lab' : 'Physiology / Lab'}
            </div>
            <div className="font-mono-num text-slate-100 mt-0.5">HR {p.heartRate} bpm</div>
            <div className="font-mono-num text-slate-400">Hct {Math.round(p.hematocrit * 100)}%</div>
          </div>
        </div>

        {/* Section 1: Ventricular & Atrial Volumetry Table */}
        <section>
          <h4 className="text-xs font-bold uppercase tracking-wider text-teal-400 mb-2">
            1. {t.function.title}
          </h4>
          <div className="overflow-x-auto rounded-lg border border-slate-800">
            <table className="w-full text-xs">
              <thead className="bg-[#0C1017] text-slate-400">
                <tr className="text-left border-b border-slate-800">
                  <th className="py-2 px-3">{t.function.metric}</th>
                  <th className="py-2 px-3 text-right">{t.function.value}</th>
                  <th className="py-2 px-3 text-right">{t.function.indexed}</th>
                  <th className="py-2 px-3 text-right">{t.function.refRange}</th>
                  <th className="py-2 px-3 text-right">Z-Score</th>
                  <th className="py-2 px-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="font-mono-num divide-y divide-slate-800/60">
                {summaryRows.map((r) => {
                  const status = classifyByReference(r.raw, r.ref)
                  const z = computeZScore(r.raw, r.ref)
                  return (
                    <tr key={r.name}>
                      <td className="py-2 px-3 font-sans font-medium text-slate-200">{r.name}</td>
                      <td className="py-2 px-3 text-right text-slate-100">{r.val}</td>
                      <td className="py-2 px-3 text-right text-teal-300">{r.idx}</td>
                      <td className="py-2 px-3 text-right text-slate-400">
                        {Math.round(r.ref.low)}–{Math.round(r.ref.high)} {r.ref.unit}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-300">
                        {z > 0 ? `+${z.toFixed(1)}` : z.toFixed(1)}
                      </td>
                      <td className="py-2 px-3 text-right font-sans">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            status === 'normal'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : status === 'borderline'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {status === 'normal'
                            ? t.function.statusNormal
                            : status === 'borderline'
                              ? t.function.statusBorderline
                              : t.function.statusAbnormal}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 2: Tissue, Flow, and Strain Quantitative Summary */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-lg bg-[#0C1017] border border-slate-800 p-3.5 space-y-1.5 text-xs">
            <h4 className="font-bold uppercase tracking-wider text-orange-400 text-[11px]">
              2. {t.tissue.title}
            </h4>
            <div className="flex justify-between">
              <span className="text-slate-400">LGE ({lgeAlgo})</span>
              <span className="font-mono-num text-slate-100">
                {tissueMetrics.lgeScarPct.toFixed(1)}% ({tissueMetrics.lgeScarMassG} g)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Native T1 / ECV</span>
              <span className="font-mono-num text-slate-100">
                {tissueMetrics.nativeT1Ms} ms / {tissueMetrics.ecvPct}%
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">T2 / Lake Louise</span>
              <span className="font-mono-num text-slate-100">
                {tissueMetrics.t2Ms} ms ({tissueMetrics.lakeLouiseMet ? 'POS' : 'NEG'})
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">T2* / [Fe]</span>
              <span className="font-mono-num text-slate-100">
                {tissueMetrics.t2StarMs.toFixed(1)} ms ({tissueMetrics.myocardialIronMgG} mg/g)
              </span>
            </div>
          </div>

          <div className="rounded-lg bg-[#0C1017] border border-slate-800 p-3.5 space-y-1.5 text-xs">
            <h4 className="font-bold uppercase tracking-wider text-teal-400 text-[11px]">
              3. {t.flow.title}
            </h4>
            <div className="flex justify-between">
              <span className="text-slate-400">Ao Forward / Net</span>
              <span className="font-mono-num text-slate-100">
                {flowMetrics.aoForwardMl} / {flowMetrics.aoNetMl} mL
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Ao Regurg Fraction</span>
              <span className="font-mono-num text-slate-100">{flowMetrics.aoRegurgFractionPct}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Ao Vmax / ΔP</span>
              <span className="font-mono-num text-slate-100">
                {flowMetrics.aoPeakVelCmS} cm/s ({flowMetrics.aoPeakGradientMmHg} mmHg)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Qp : Qs Shunt</span>
              <span className="font-mono-num font-semibold text-teal-300">{flowMetrics.qpQsRatio}</span>
            </div>
          </div>

          <div className="rounded-lg bg-[#0C1017] border border-slate-800 p-3.5 space-y-1.5 text-xs">
            <h4 className="font-bold uppercase tracking-wider text-rose-400 text-[11px]">
              4. {t.strain.title}
            </h4>
            <div className="flex justify-between">
              <span className="text-slate-400">Global Longitudinal (GLS)</span>
              <span className="font-mono-num text-slate-100">{cmrCase.strain.glsPct.toFixed(1)}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Global Circumf. (GCS)</span>
              <span className="font-mono-num text-slate-100">{cmrCase.strain.gcsPct.toFixed(1)}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Global Radial (GRS)</span>
              <span className="font-mono-num text-slate-100">+{cmrCase.strain.grsPct.toFixed(1)}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Torsion / TTP SD</span>
              <span className="font-mono-num text-slate-100">
                {cmrCase.strain.torsionDegCm} °/cm • {cmrCase.strain.timeToPeakSdMs} ms
              </span>
            </div>
          </div>
        </section>

        {/* Section 3: Embedded 17-Segment AHA Polar Maps */}
        <section>
          <h4 className="text-xs font-bold uppercase tracking-wider text-teal-400 mb-3">
            5. {lang === 'id' ? 'Peta Polar Regional AHA 17-Segmen' : 'Regional AHA 17-Segment Polar Maps'}
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-lg bg-[#0C1017] border border-slate-800 p-4">
            <div className="flex flex-col items-center">
              <div className="text-[11px] font-semibold text-slate-300 mb-1">
                {lang === 'id' ? 'Penebalan Dinding (%)' : 'Wall Thickening (%)'}
              </div>
              <AhaBullseye segments={cmrCase.segments} mode="thickening" lang={lang} size={172} />
            </div>
            <div className="flex flex-col items-center">
              <div className="text-[11px] font-semibold text-slate-300 mb-1">
                {lang === 'id' ? `Transmuralitas LGE (${lgeAlgo})` : `LGE Transmurality (${lgeAlgo})`}
              </div>
              <AhaBullseye segments={cmrCase.segments} mode="lge" lgeAlgo={lgeAlgo} lang={lang} size={172} />
            </div>
            <div className="flex flex-col items-center">
              <div className="text-[11px] font-semibold text-slate-300 mb-1">
                {lang === 'id' ? 'Strain Longitudinal (GLS %)' : 'Longitudinal Strain (GLS %)'}
              </div>
              <AhaBullseye segments={cmrCase.segments} mode="strain_long" lang={lang} size={172} />
            </div>
          </div>
        </section>

        {/* Section 4: Automated Editable Clinical Impression */}
        <section>
          <h4 className="text-xs font-bold uppercase tracking-wider text-teal-400 mb-2">
            6. {t.report.impression}
          </h4>
          <div className="rounded-lg bg-[#0C1017] border border-slate-800 p-3.5 space-y-2">
            <div className="text-sm font-bold text-slate-100">{insight.headline}</div>
            <textarea
              id="report-impression-textarea"
              value={impressionText}
              onChange={(e) => setImpressionText(e.target.value)}
              rows={7}
              className="w-full bg-[#11161E] border border-slate-800 rounded-md p-2.5 text-xs text-slate-200 leading-relaxed outline-none focus:border-teal-500 font-sans"
            />
          </div>
        </section>

        {/* Footer Signature & Clinical Disclaimer */}
        <div className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row items-start sm:items-end justify-between gap-4 text-[11px] text-slate-500">
          <p className="max-w-xl leading-relaxed">{t.report.disclaimer}</p>
          <div className="text-right shrink-0">
            <div className="h-10 border-b border-slate-700 w-48 mb-1" />
            <div className="font-medium text-slate-300">{t.report.signature}</div>
          </div>
        </div>
      </article>
    </div>
  )
}
