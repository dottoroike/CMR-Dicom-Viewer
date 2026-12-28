import React from 'react'
import { CheckCircle2, Flame, ShieldAlert } from 'lucide-react'
import type {
  CmrCase,
  ColorLut,
  ComputedTissueMetrics,
  Language,
  LgeAlgorithm,
  SeriesType,
  TissueSubTab,
} from '../types/cmr'
import { getTranslations } from '../i18n/translations'
import { getCmrReferenceRanges } from '../engine/referenceRanges'
import { AhaBullseye } from './AhaBullseye'
import { PerfusionCurveChart, T2StarDecayChart } from './ClinicalCharts'

interface TissuePanelProps {
  cmrCase: CmrCase
  metrics: ComputedTissueMetrics
  subTab: TissueSubTab
  onSubTabChange: (tab: TissueSubTab, targetSeries: SeriesType) => void
  lgeAlgo: LgeAlgorithm
  onLgeAlgoChange: (algo: LgeAlgorithm) => void
  colorLut: ColorLut
  onColorLutChange: (lut: ColorLut) => void
  onUpdateHematocrit: (hct: number) => void
  onUpdateFieldStrength: (fs: 1.5 | 3.0) => void
  lang: Language
}

const SUB_TABS: { id: TissueSubTab; series: SeriesType }[] = [
  { id: 'lge', series: 'LGE' },
  { id: 't1_ecv', series: 'T1_MAP' },
  { id: 't2', series: 'T2_MAP' },
  { id: 't2_star', series: 'T2_STAR' },
  { id: 'perfusion', series: 'PERFUSION' },
]

export const TissuePanel: React.FC<TissuePanelProps> = ({
  cmrCase,
  metrics,
  subTab,
  onSubTabChange,
  lgeAlgo,
  onLgeAlgoChange,
  colorLut,
  onColorLutChange,
  onUpdateHematocrit,
  onUpdateFieldStrength,
  lang,
}) => {
  const t = getTranslations(lang)
  const refs = getCmrReferenceRanges(cmrCase.patient)

  return (
    <div className="flex flex-col gap-3.5">
      {/* Sub-module Pills */}
      <div className="grid grid-cols-5 gap-1 bg-[#0D1117] p-1 rounded-lg border border-slate-800">
        {SUB_TABS.map((item) => (
          <button
            key={item.id}
            id={`tissue-tab-${item.id}`}
            onClick={() => onSubTabChange(item.id, item.series)}
            className={`py-1.5 px-1 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer truncate ${
              subTab === item.id
                ? 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.tissue.tabs[item.id]}
          </button>
        ))}
      </div>

      {/* 1. LGE / SCAR QUANTIFICATION */}
      {subTab === 'lge' && (
        <>
          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5 text-orange-400" />
                {t.tissue.lgeAlgorithm}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {(['FWHM', '2SD', '3SD', '5SD', '6SD'] as LgeAlgorithm[]).map((algo) => (
                <button
                  key={algo}
                  id={`lge-algo-${algo}`}
                  onClick={() => onLgeAlgoChange(algo)}
                  className={`py-1.5 rounded text-[11px] font-mono-num font-semibold transition-colors cursor-pointer ${
                    lgeAlgo === algo
                      ? 'bg-orange-500/25 text-orange-200 ring-1 ring-orange-500/50'
                      : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {algo}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div className="rounded-md bg-[#161C26] p-2.5 border border-slate-800/80">
                <div className="text-[10px] text-slate-400">{t.tissue.scarPct}</div>
                <div
                  className={`text-xl font-bold font-mono-num mt-0.5 ${
                    metrics.lgeScarPct > 15
                      ? 'text-rose-400'
                      : metrics.lgeScarPct > 0
                        ? 'text-orange-400'
                        : 'text-emerald-400'
                  }`}
                >
                  {metrics.lgeScarPct.toFixed(1)}%
                </div>
                <div className="text-[10px] font-mono-num text-slate-500">
                  {t.tissue.scarMass}: {metrics.lgeScarMassG.toFixed(1)} g
                </div>
              </div>
              <div className="rounded-md bg-[#161C26] p-2.5 border border-slate-800/80">
                <div className="text-[10px] text-slate-400">{t.tissue.viableSeg}</div>
                <div className="text-xl font-bold font-mono-num text-teal-300 mt-0.5">
                  {metrics.viableSegmentsCount}
                  <span className="text-xs text-slate-500 font-normal">/17</span>
                </div>
                <div className="text-[10px] font-mono-num text-rose-400">
                  {t.tissue.nonViableSeg}: {metrics.nonViableSegmentsCount}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3">
            <div className="text-xs font-semibold text-slate-200 mb-2">
              {lang === 'id' ? 'Transmuralitas LGE 17-Segmen (%)' : '17-Segment LGE Transmurality (%)'}
            </div>
            <AhaBullseye
              segments={cmrCase.segments}
              mode="lge"
              lgeAlgo={lgeAlgo}
              lang={lang}
              showTerritories
              size={212}
            />
          </div>
        </>
      )}

      {/* 2. T1 & ECV MAPPING */}
      {subTab === 't1_ecv' && (
        <>
          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3 flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-md bg-[#161C26] p-2.5 border border-slate-800/80">
                <div className="text-[10px] text-slate-400">{t.tissue.nativeT1}</div>
                <div
                  className={`text-xl font-bold font-mono-num mt-0.5 ${
                    metrics.nativeT1Ms > refs.nativeT1.high || metrics.nativeT1Ms < refs.nativeT1.low
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {metrics.nativeT1Ms} <span className="text-xs font-normal text-slate-400">ms</span>
                </div>
                <div className="text-[10px] font-mono-num text-slate-500">
                  Ref {refs.nativeT1.low}–{refs.nativeT1.high} ms
                </div>
              </div>
              <div className="rounded-md bg-[#161C26] p-2.5 border border-slate-800/80">
                <div className="text-[10px] text-slate-400">{t.tissue.ecvFormula}</div>
                <div
                  className={`text-xl font-bold font-mono-num mt-0.5 ${
                    metrics.ecvPct > refs.ecv.high ? 'text-rose-400' : 'text-teal-300'
                  }`}
                >
                  {metrics.ecvPct.toFixed(1)}%
                </div>
                <div className="text-[10px] font-mono-num text-slate-500">
                  Ref {refs.ecv.low}–{refs.ecv.high}%
                </div>
              </div>
            </div>

            {/* Interactive Hematocrit Slider (recalculates ECV live!) */}
            <div className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-300">{t.sidebar.hct} (Hct)</span>
                <span className="font-mono-num text-teal-300 font-semibold">
                  {Math.round(cmrCase.patient.hematocrit * 100)}%
                </span>
              </div>
              <input
                id="slider-hematocrit"
                type="range"
                min={22}
                max={60}
                step={1}
                value={Math.round(cmrCase.patient.hematocrit * 100)}
                onChange={(e) => onUpdateHematocrit(Number(e.target.value) / 100)}
                className="cmr-slider w-full"
              />
            </div>

            {/* Field Strength 1.5T / 3.0T & Color LUT */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="text-[10px] text-slate-400 mb-1">{t.sidebar.field}</div>
                <div className="grid grid-cols-2 gap-1">
                  {([1.5, 3.0] as const).map((fs) => (
                    <button
                      key={fs}
                      onClick={() => onUpdateFieldStrength(fs)}
                      className={`py-1 rounded text-[11px] font-mono-num cursor-pointer ${
                        cmrCase.patient.fieldStrength === fs
                          ? 'bg-teal-500/25 text-teal-200 ring-1 ring-teal-500/40'
                          : 'bg-slate-900 text-slate-400'
                      }`}
                    >
                      {fs.toFixed(1)}T
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400 mb-1">{t.tissue.colorMap}</div>
                <select
                  value={colorLut}
                  onChange={(e) => onColorLutChange(e.target.value as ColorLut)}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200 outline-none"
                >
                  <option value="inferno">Inferno</option>
                  <option value="turbo">Turbo (Clinical)</option>
                  <option value="viridis">Viridis</option>
                  <option value="grayscale">Grayscale</option>
                </select>
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3">
            <div className="text-xs font-semibold text-slate-200 mb-2">
              {lang === 'id' ? 'Peta Polar ECV (%) — 17 Segmen' : '17-Segment ECV (%) Polar Map'}
            </div>
            <AhaBullseye segments={cmrCase.segments} mode="ecv" lang={lang} size={208} />
          </div>
        </>
      )}

      {/* 3. T2 EDEMA & LAKE LOUISE 2018 */}
      {subTab === 't2' && (
        <>
          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">T2 Mapping (Edema)</span>
              <span className="text-lg font-bold font-mono-num text-cyan-300">
                {metrics.t2Ms} ms{' '}
                <span className="text-[10px] font-normal text-slate-500">
                  (Ref {refs.t2.low}–{refs.t2.high})
                </span>
              </span>
            </div>

            {/* 2018 Updated Lake Louise Criteria Automated Checker */}
            <div
              className={`rounded-md p-2.5 border ${
                metrics.lakeLouiseMet
                  ? 'bg-rose-950/35 border-rose-500/40'
                  : 'bg-slate-900/70 border-slate-800'
              }`}
            >
              <div className="text-[11px] font-semibold text-slate-200 mb-1.5 flex items-center gap-1.5">
                {metrics.lakeLouiseMet ? (
                  <ShieldAlert className="w-4 h-4 text-rose-400" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                )}
                {t.tissue.lakeLouise}
              </div>
              <div className="space-y-1 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">{t.tissue.llT1Marker}</span>
                  <span
                    className={`font-mono-num font-semibold ${
                      metrics.lakeLouiseT1Positive ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  >
                    {metrics.lakeLouiseT1Positive ? 'POSITIVE' : 'NEG'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">{t.tissue.llT2Marker}</span>
                  <span
                    className={`font-mono-num font-semibold ${
                      metrics.lakeLouiseT2Positive ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  >
                    {metrics.lakeLouiseT2Positive ? 'POSITIVE' : 'NEG'}
                  </span>
                </div>
              </div>
              <div
                className={`mt-2 pt-1.5 border-t border-slate-800/80 text-[11px] font-semibold ${
                  metrics.lakeLouiseMet ? 'text-rose-300' : 'text-slate-400'
                }`}
              >
                {metrics.lakeLouiseMet ? t.tissue.llPositive : t.tissue.llNegative}
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3">
            <div className="text-xs font-semibold text-slate-200 mb-2">
              {lang === 'id' ? 'Peta Polar T2 Edema (ms)' : '17-Segment T2 Edema Map (ms)'}
            </div>
            <AhaBullseye segments={cmrCase.segments} mode="t2" lang={lang} size={208} />
          </div>
        </>
      )}

      {/* 4. T2* IRON OVERLOAD */}
      {subTab === 't2_star' && (
        <>
          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3 flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-md bg-[#161C26] p-2.5 border border-slate-800">
                <div className="text-[10px] text-slate-400">Myocardial T2*</div>
                <div
                  className={`text-xl font-bold font-mono-num mt-0.5 ${
                    metrics.t2StarMs < 10
                      ? 'text-rose-400'
                      : metrics.t2StarMs < 20
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                  }`}
                >
                  {metrics.t2StarMs.toFixed(1)} <span className="text-xs font-normal text-slate-400">ms</span>
                </div>
              </div>
              <div className="rounded-md bg-[#161C26] p-2.5 border border-slate-800">
                <div className="text-[10px] text-slate-400">{t.tissue.ironConc}</div>
                <div className="text-xl font-bold font-mono-num text-slate-100 mt-0.5">
                  {metrics.myocardialIronMgG}{' '}
                  <span className="text-[10px] font-normal text-slate-400">mg/g</span>
                </div>
              </div>
            </div>

            <div
              className={`px-2.5 py-2 rounded-md text-xs font-medium border ${
                metrics.t2StarMs < 10
                  ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                  : metrics.t2StarMs < 20
                    ? 'bg-amber-950/35 border-amber-500/40 text-amber-200'
                    : 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
              }`}
            >
              {metrics.t2StarMs < 10
                ? t.tissue.ironGradeSevere
                : metrics.t2StarMs < 20
                  ? t.tissue.ironGradeModerate
                  : t.tissue.ironGradeNormal}
            </div>
          </div>

          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3">
            <div className="text-xs font-semibold text-slate-200 mb-2">{t.tissue.t2StarCurve}</div>
            <T2StarDecayChart echoes={cmrCase.tissue.t2StarEchoes} t2StarMs={metrics.t2StarMs} />
          </div>
        </>
      )}

      {/* 5. SEMI-QUANTITATIVE PERFUSION */}
      {subTab === 'perfusion' && (
        <>
          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3 flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-slate-200">{t.tissue.globalMpri}</div>
              <div className="text-[10px] text-slate-500">Normal &gt; 1.50 (Stress/Rest Upslope)</div>
            </div>
            <div
              className={`text-2xl font-bold font-mono-num ${
                metrics.globalMpri < 1.5 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {metrics.globalMpri.toFixed(2)}
            </div>
          </div>

          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3">
            <div className="text-xs font-semibold text-slate-200 mb-2">{t.tissue.perfusionCurve}</div>
            <PerfusionCurveChart
              timeS={cmrCase.tissue.perfusionTimeS}
              stressSi={cmrCase.tissue.perfusionStressSi}
              restSi={cmrCase.tissue.perfusionRestSi}
            />
          </div>

          <div className="rounded-lg bg-[#11161E] border border-slate-800 p-3">
            <div className="text-xs font-semibold text-slate-200 mb-2">
              {lang === 'id' ? 'Peta Polar MPRI 17-Segmen' : '17-Segment MPRI Polar Map'}
            </div>
            <AhaBullseye segments={cmrCase.segments} mode="mpri" lang={lang} showTerritories size={204} />
          </div>
        </>
      )}
    </div>
  )
}
