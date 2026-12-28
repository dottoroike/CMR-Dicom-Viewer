import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  CmrCase,
  ColorLut,
  DicomSeries,
  Language,
  LgeAlgorithm,
  ModuleId,
  PatientDemographics,
  Point2D,
  SeriesType,
  TissueSubTab,
} from './types/cmr'
import { SYNTHETIC_CMR_CASES } from './engine/syntheticCases'
import {
  computeFlowMetrics,
  computeFunctionMetrics,
  computeTissueMetrics,
} from './engine/referenceRanges'
import { synthesizeClinicalIntelligence } from './engine/clinicalIntelligence'
import {
  extractFilesFromDataTransfer,
  loadDicomFilesToCase,
} from './engine/dicomLoader'
import {
  buildSaxReferenceAxis,
  computeRealAhaSegmentsFromContours,
  extractRealPerfusionCurves,
  segmentRealDicomSaxStack,
  segmentStaticSaxSeries,
} from './engine/cardiacSegmentation'
import { getTranslations } from './i18n/translations'
import { TopBar } from './components/TopBar'
import { SeriesSidebar } from './components/SeriesSidebar'
import { CmrViewport } from './components/CmrViewport'
import { SmartInsightCard } from './components/SmartInsightCard'
import { ViewerSummaryPanel } from './components/ViewerSummaryPanel'
import { FunctionPanel } from './components/FunctionPanel'
import { TissuePanel } from './components/TissuePanel'
import { FlowPanel } from './components/FlowPanel'
import { StrainPanel } from './components/StrainPanel'
import { ReportView } from './components/ReportView'

export function App() {
  const [lang, setLang] = useState<Language>('id')
  const [cases, setCases] = useState<CmrCase[]>(() =>
    JSON.parse(JSON.stringify(SYNTHETIC_CMR_CASES))
  )
  const [activeCaseId, setActiveCaseId] = useState<string>(SYNTHETIC_CMR_CASES[1].id) // Start on rich Anterior STEMI showcase case!
  const [activeModule, setActiveModule] = useState<ModuleId>('function')
  const [activeSeriesId, setActiveSeriesId] = useState<string>('ser-sax')
  const [sliceIndex, setSliceIndex] = useState<number>(4) // Mid-ventricular slice
  const [phase, setPhase] = useState<number>(0)
  const [isPlaying, setIsPlaying] = useState<boolean>(true)
  const [quadMode, setQuadMode] = useState<boolean>(false)

  // Module interactive states
  const [tissueSubTab, setTissueSubTab] = useState<TissueSubTab>('lge')
  const [lgeAlgo, setLgeAlgo] = useState<LgeAlgorithm>('FWHM')
  const [colorLut, setColorLut] = useState<ColorLut>('inferno')
  const [flowOffsetCmS, setFlowOffsetCmS] = useState<number>(0)
  const [antiAliasingEnabled, setAntiAliasingEnabled] = useState<boolean>(true)

  // AI auto-contour feedback, DICOM loader state & toast notifications
  const [aiScanning, setAiScanning] = useState<boolean>(false)
  const [dicomLoading, setDicomLoading] = useState<boolean>(false)
  const [globalDragging, setGlobalDragging] = useState<boolean>(false)
  const [toast, setToast] = useState<string | null>(null)

  const t = getTranslations(lang)

  const activeCase = useMemo(
    () => cases.find((c) => c.id === activeCaseId) ?? cases[0],
    [cases, activeCaseId]
  )

  const activeSeries: DicomSeries = useMemo(
    () => activeCase.series.find((s) => s.id === activeSeriesId) ?? activeCase.series[0],
    [activeCase, activeSeriesId]
  )

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev))
    }, 3400)
  }, [])

  // Live Quantitative Calculations (instant recomputation on any contour/parameter edit!)
  const fnMetrics = useMemo(() => computeFunctionMetrics(activeCase), [activeCase])
  const tissueMetrics = useMemo(
    () => computeTissueMetrics(activeCase, lgeAlgo, fnMetrics.lvMassG),
    [activeCase, lgeAlgo, fnMetrics.lvMassG]
  )
  const flowMetrics = useMemo(
    () => computeFlowMetrics(activeCase, flowOffsetCmS, antiAliasingEnabled),
    [activeCase, flowOffsetCmS, antiAliasingEnabled]
  )
  const clinicalInsight = useMemo(
    () =>
      synthesizeClinicalIntelligence(
        activeCase,
        fnMetrics,
        tissueMetrics,
        flowMetrics,
        lang,
        lgeAlgo
      ),
    [activeCase, fnMetrics, tissueMetrics, flowMetrics, lang, lgeAlgo]
  )

  // Smooth Cine playback timer calibrated to patient heart rate and active series frame count!
  useEffect(() => {
    const pCount = Math.max(1, activeSeries.phaseCount)
    if (!isPlaying || activeModule === 'report' || pCount <= 1) return
    const rrMs = (60 / Math.max(40, activeCase.patient.heartRate)) * 1000
    const frameIntervalMs =
      activeSeries.type === 'PERFUSION'
        ? 110
        : Math.max(24, Math.min(85, rrMs / pCount))
    const timer = window.setInterval(() => {
      setPhase((p) => (p + 1) % pCount)
    }, frameIntervalMs)
    return () => window.clearInterval(timer)
  }, [isPlaying, activeModule, activeCase.patient.heartRate, activeSeries.phaseCount, activeSeries.type])

  // Keyboard shortcuts for radiology reading efficiency
  useEffect(() => {
    const pCount = Math.max(1, activeSeries.phaseCount)
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return

      if (e.code === 'Space') {
        e.preventDefault()
        setIsPlaying((p) => !p)
      } else if (e.key === 'q' || e.key === 'Q') {
        setQuadMode((q) => !q)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSliceIndex((s) => Math.max(0, s - 1))
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSliceIndex((s) => Math.min(Math.max(0, activeSeries.sliceCount - 1), s + 1))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setIsPlaying(false)
        setPhase((p) => (p + 1) % pCount)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setIsPlaying(false)
        setPhase((p) => (p - 1 + pCount) % pCount)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeSeries.sliceCount, activeSeries.phaseCount])

  const selectSeriesByType = useCallback(
    (type: SeriesType) => {
      const found = activeCase.series.find((s) => s.type === type)
      if (found) {
        setActiveSeriesId(found.id)
        setSliceIndex((prev) => Math.min(prev, Math.max(0, found.sliceCount - 1)))
      }
    },
    [activeCase.series]
  )

  // Smart module switching automatically loads the matching MRI acquisition series
  const handleSelectModule = (mod: ModuleId) => {
    setActiveModule(mod)
    if (mod === 'function') {
      selectSeriesByType('SAX_CINE')
    } else if (mod === 'tissue') {
      const map: Record<TissueSubTab, SeriesType> = {
        lge: 'LGE',
        t1_ecv: 'T1_MAP',
        t2: 'T2_MAP',
        t2_star: 'T2_STAR',
        perfusion: 'PERFUSION',
      }
      selectSeriesByType(map[tissueSubTab])
      setQuadMode(false)
    } else if (mod === 'flow') {
      selectSeriesByType('FLOW_AO')
      setQuadMode(false)
    } else if (mod === 'strain') {
      selectSeriesByType('LAX_4CH')
      setQuadMode(false)
    }
  }

  const handleSelectCase = (caseId: string) => {
    setActiveCaseId(caseId)
    const next = cases.find((c) => c.id === caseId)
    if (next) {
      setActiveSeriesId(next.series[0].id)
      setSliceIndex(Math.min(4, Math.max(0, next.series[0].sliceCount - 1)))
      setPhase(0)
      setFlowOffsetCmS(0)
      // Automatically showcase the most dramatic tissue tab for pathology cases
      if (next.pathologyCategory === 'iron') {
        setTissueSubTab('t2_star')
      } else if (next.pathologyCategory === 'myocarditis') {
        setTissueSubTab('t2')
      } else {
        setTissueSubTab('lge')
      }
    }
  }

  const handleUpdatePatient = (patch: Partial<PatientDemographics>) => {
    setCases((prev) =>
      prev.map((c) =>
        c.id === activeCase.id ? { ...c, patient: { ...c.patient, ...patch } } : c
      )
    )
  }

  const handleUpdateContourPoint = (
    sIdx: number,
    phaseTarget: 'ed' | 'es',
    contourKey: 'lvEndo' | 'lvEpi' | 'rvEndo',
    pointIdx: number,
    newPt: Point2D
  ) => {
    setCases((prev) =>
      prev.map((c) => {
        if (c.id !== activeCase.id) return c
        // If active series has its own per-series contours (e.g. Perfusion / LGE / T1 / T2), edit those directly!
        if (activeSeries.contours && activeSeries.contours.length > 0) {
          const nextSeries = c.series.map((ser) => {
            if (ser.id !== activeSeries.id || !ser.contours) return ser
            const nextC = ser.contours.map((sl, idx) => {
              if (idx !== sIdx) return sl
              const nextPts = sl.ed[contourKey].map((pt, pIdx) => (pIdx === pointIdx ? newPt : pt))
              const updated = { ...sl.ed, [contourKey]: nextPts }
              return { ...sl, ed: updated, es: updated }
            })
            return { ...ser, contours: nextC }
          })
          return { ...c, series: nextSeries }
        }

        const nextContours = c.saxContours.map((sl, idx) => {
          if (idx !== sIdx) return sl
          const targetObj = sl[phaseTarget]
          const nextPts = targetObj[contourKey].map((pt, pIdx) =>
            pIdx === pointIdx ? newPt : pt
          )
          return {
            ...sl,
            [phaseTarget]: {
              ...targetObj,
              [contourKey]: nextPts,
            },
          }
        })
        const nextSegments = c.isCustomDicom
          ? computeRealAhaSegmentsFromContours(nextContours, activeSeries.fovMm, c.segments)
          : c.segments
        return { ...c, saxContours: nextContours, segments: nextSegments }
      })
    )
  }

  // Toggle whether a slice is included in Simpson volumetric summation / MDE/T2 overlay (cvi42 basal/apical exclusion)
  const handleToggleSliceIncluded = (sIdx: number) => {
    setCases((prev) =>
      prev.map((c) => {
        if (c.id !== activeCase.id) return c
        if (activeSeries.contours && activeSeries.contours.length > 0) {
          const nextSeries = c.series.map((ser) => {
            if (ser.id !== activeSeries.id || !ser.contours) return ser
            return {
              ...ser,
              contours: ser.contours.map((sl, idx) =>
                idx === sIdx ? { ...sl, included: sl.included === false ? true : false } : sl
              ),
            }
          })
          return { ...c, series: nextSeries }
        }
        const nextContours = c.saxContours.map((sl, idx) =>
          idx === sIdx ? { ...sl, included: sl.included === false ? true : false } : sl
        )
        const nextSegments = c.isCustomDicom
          ? computeRealAhaSegmentsFromContours(nextContours, activeSeries.fovMm, c.segments)
          : c.segments
        return { ...c, saxContours: nextContours, segments: nextSegments }
      })
    )
  }

  // Manual 1-click Basal <-> Apical slice stack order flip (keeps anatomical view anchored)
  const handleFlipSliceOrder = () => {
    const total = Math.max(1, activeSeries.sliceCount)
    setCases((prev) =>
      prev.map((c) => {
        if (c.id !== activeCase.id) return c
        const nextSeries = c.series.map((ser) => {
          if (ser.id !== activeSeries.id) return ser
          const flippedGrid = ser.dicomGrid ? [...ser.dicomGrid].reverse() : ser.dicomGrid
          const flippedContours = ser.contours ? [...ser.contours].reverse() : ser.contours
          return {
            ...ser,
            dicomGrid: flippedGrid,
            dicomImages: flippedGrid ? flippedGrid.flat() : ser.dicomImages,
            contours: flippedContours,
          }
        })
        if (activeSeries.type === 'SAX_CINE') {
          const flippedSax = [...c.saxContours].reverse()
          const nextSegments = c.isCustomDicom
            ? computeRealAhaSegmentsFromContours(flippedSax, activeSeries.fovMm, c.segments)
            : c.segments
          return { ...c, series: nextSeries, saxContours: flippedSax, segments: nextSegments }
        }
        return { ...c, series: nextSeries }
      })
    )
    setSliceIndex((prev) => Math.max(0, Math.min(total - 1, total - 1 - prev)))
    showToast(
      lang === 'id'
        ? 'Urutan irisan dibalik (Basal ↔ Apikal).'
        : 'Slice order flipped (Basal ↔ Apical).'
    )
  }

  // 1-Click LV Seed (cvi42 style!): Click center of LV -> re-segments active series & propagates 3D LV axis across study!
  const handleSeedLvCenter = (sIdx: number, seedPt: Point2D) => {
    setAiScanning(true)
    setTimeout(() => {
      setCases((prev) =>
        prev.map((c) => {
          if (c.id !== activeCase.id) return c
          if (c.isCustomDicom && activeSeries.isRealDicom && activeSeries.dicomImages?.length) {
            if (activeSeries.type !== 'SAX_CINE') {
              const staticContours = segmentStaticSaxSeries(activeSeries, seedPt, sIdx, null)
              const perfCurves =
                activeSeries.type === 'PERFUSION'
                  ? extractRealPerfusionCurves(activeSeries, staticContours)
                  : null
              const nextSeries = c.series.map((s) =>
                s.id === activeSeries.id ? { ...s, contours: staticContours } : s
              )
              return {
                ...c,
                series: nextSeries,
                tissue: perfCurves
                  ? {
                      ...c.tissue,
                      perfusionTimeS: perfCurves.timeS,
                      perfusionRestSi: perfCurves.myoSi,
                      perfusionStressSi: perfCurves.myoSi,
                      perfusionAifSi: perfCurves.aifSi,
                    }
                  : c.tissue,
              }
            }

            const seg = segmentRealDicomSaxStack(activeSeries, seedPt, sIdx)
            const realSegments = computeRealAhaSegmentsFromContours(
              seg.contours,
              activeSeries.fovMm,
              c.segments
            )
            // Propagate updated 3D LV axis to all co-registered SAX MDE/T2/Perfusion series!
            const saxRef = buildSaxReferenceAxis(activeSeries, seg.contours)
            const propagatedSeries = c.series.map((s) => {
              if (
                s.isRealDicom &&
                (s.type === 'LGE' || s.type === 'T1_MAP' || s.type === 'T2_MAP' || s.type === 'T2_STAR' || s.type === 'PERFUSION')
              ) {
                return { ...s, contours: segmentStaticSaxSeries(s, undefined, undefined, saxRef) }
              }
              return s
            })
            return {
              ...c,
              series: propagatedSeries,
              saxContours: seg.contours,
              edPhase: seg.edPhase,
              esPhase: seg.esPhase,
              segments: realSegments,
            }
          }
          return c
        })
      )
      setAiScanning(false)
      showToast(
        lang === 'id'
          ? 'Pusat LV dikunci & dipropagasi 3D ke seluruh seri SAX/MDE/T2/Perfusi!'
          : 'LV center locked & 3D-propagated across SAX/MDE/T2/Perfusion!'
      )
    }, 350)
  }

  // Manual cvi42 sequence re-tagging right from the filmstrip
  const handleReclassifySeries = (seriesId: string, newType: SeriesType) => {
    setCases((prev) =>
      prev.map((c) => {
        if (c.id !== activeCase.id) return c
        const nextSeries = c.series.map((s) => (s.id === seriesId ? { ...s, type: newType } : s))
        const target = nextSeries.find((s) => s.id === seriesId)
        if (newType === 'SAX_CINE' && target?.isRealDicom) {
          const seg = segmentRealDicomSaxStack(target)
          const realSegments = computeRealAhaSegmentsFromContours(seg.contours, target.fovMm, c.segments)
          return {
            ...c,
            series: nextSeries.map((s) => (s.id === seriesId ? { ...s, contours: undefined } : s)),
            saxContours: seg.contours,
            edPhase: seg.edPhase,
            esPhase: seg.esPhase,
            phaseCount: Math.max(1, target.phaseCount),
            segments: realSegments,
          }
        }
        if (
          target?.isRealDicom &&
          (newType === 'PERFUSION' || newType === 'LGE' || newType === 'T1_MAP' || newType === 'T2_MAP' || newType === 'T2_STAR')
        ) {
          const saxSer = nextSeries.find((s) => s.type === 'SAX_CINE')
          const saxRef = saxSer ? buildSaxReferenceAxis(saxSer, c.saxContours) : null
          const staticContours = segmentStaticSaxSeries(target, undefined, undefined, saxRef)
          return {
            ...c,
            series: nextSeries.map((s) => (s.id === seriesId ? { ...s, contours: staticContours } : s)),
          }
        }
        return { ...c, series: nextSeries }
      })
    )
    showToast(
      lang === 'id'
        ? `Sekuens ditandai ulang sebagai ${newType}.`
        : `Sequence reclassified as ${newType}.`
    )
  }

  // AI Auto-Contour button: runs full temporal-motion + dark-ring stack segmentation & 3D propagation!
  const handleRunAiAutoContour = () => {
    if (aiScanning) return
    setAiScanning(true)
    setTimeout(() => {
      setCases((prev) =>
        prev.map((c) => {
          if (c.id !== activeCase.id) return c
          if (c.isCustomDicom && activeSeries.isRealDicom && activeSeries.dicomImages?.length) {
            if (activeSeries.type !== 'SAX_CINE') {
              const saxSer = c.series.find((s) => s.type === 'SAX_CINE')
              const saxRef = saxSer ? buildSaxReferenceAxis(saxSer, c.saxContours) : null
              const staticContours = segmentStaticSaxSeries(activeSeries, undefined, undefined, saxRef)
              return {
                ...c,
                series: c.series.map((s) =>
                  s.id === activeSeries.id ? { ...s, contours: staticContours } : s
                ),
              }
            }
            const seg = segmentRealDicomSaxStack(activeSeries)
            const realSegments = computeRealAhaSegmentsFromContours(
              seg.contours,
              activeSeries.fovMm,
              c.segments
            )
            const saxRef = buildSaxReferenceAxis(activeSeries, seg.contours)
            const propagatedSeries = c.series.map((s) =>
              s.isRealDicom &&
              (s.type === 'LGE' || s.type === 'T1_MAP' || s.type === 'T2_MAP' || s.type === 'T2_STAR' || s.type === 'PERFUSION')
                ? { ...s, contours: segmentStaticSaxSeries(s, undefined, undefined, saxRef) }
                : s
            )
            return {
              ...c,
              series: propagatedSeries,
              saxContours: seg.contours,
              edPhase: seg.edPhase,
              esPhase: seg.esPhase,
              segments: realSegments,
            }
          }
          const canonical = SYNTHETIC_CMR_CASES.find((sc) => sc.id === c.id)
          if (canonical) {
            return { ...c, saxContours: JSON.parse(JSON.stringify(canonical.saxContours)) }
          }
          return c
        })
      )
      setAiScanning(false)
      showToast(t.viewport.aiDoneToast)
    }, 850)
  }

  // Real Client-Side DICOM file / folder / ZIP loader
  const handleUploadDicomFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList)
    if (files.length === 0) return
    setDicomLoading(true)
    try {
      const { cmrCase, parsedCount, skippedCount, unsupportedSyntaxes } = await loadDicomFilesToCase(files)
      const primarySeries = cmrCase.series[0]
      setCases((prev) => [cmrCase, ...prev])
      setActiveCaseId(cmrCase.id)
      setActiveSeriesId(primarySeries.id)
      // Start directly on Mid-ventricular slice (cvi42 convention!)
      setSliceIndex(Math.floor(Math.max(0, primarySeries.sliceCount - 1) / 2))
      setPhase(cmrCase.edPhase)
      setQuadMode(false)
      setIsPlaying(cmrCase.phaseCount > 1)
      setActiveModule(primarySeries.type === 'SAX_CINE' ? 'function' : 'viewer')
      const syntaxWarn =
        unsupportedSyntaxes.length > 0
          ? lang === 'id'
            ? ` (Syntax kompresi belum didukung: ${unsupportedSyntaxes.join(', ')})`
            : ` (Unsupported syntax: ${unsupportedSyntaxes.join(', ')})`
          : ''
      showToast(
        lang === 'id'
          ? `DICOM dimuat lokal: ${parsedCount} frame (${cmrCase.series.length} seri) • ED #${cmrCase.edPhase + 1} / ES #${cmrCase.esPhase + 1}${skippedCount > 0 ? `, ${skippedCount} dilewati` : ''}${syntaxWarn}`
          : `Loaded local DICOM: ${parsedCount} frames (${cmrCase.series.length} series) • ED #${cmrCase.edPhase + 1} / ES #${cmrCase.esPhase + 1}${skippedCount > 0 ? `, ${skippedCount} skipped` : ''}${syntaxWarn}`
      )
    } catch (err) {
      const unsupported = (err as Error & { unsupportedSyntaxes?: string[] })?.unsupportedSyntaxes ?? []
      if (unsupported.length > 0) {
        showToast(
          lang === 'id'
            ? `DICOM terdeteksi, namun Transfer Syntax kompresi belum didukung browser: ${unsupported.join(', ')} (misal JPEG2000). Konversi ke Uncompressed / JPEG Lossless.`
            : `DICOM detected, but compressed Transfer Syntax is not supported in browser: ${unsupported.join(', ')}.`
        )
      } else {
        showToast(
          lang === 'id'
            ? `Tidak ditemukan citra DICOM valid dari ${files.length} file. Coba pilih folder DICOM atau file .zip studi MRI.`
            : `No valid DICOM pixel images found across ${files.length} file(s). Try selecting the DICOM folder or study .zip.`
        )
      }
    } finally {
      setDicomLoading(false)
    }
  }

  const handleGlobalDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setGlobalDragging(false)
    const files = await extractFilesFromDataTransfer(e.dataTransfer)
    if (files.length > 0) {
      handleUploadDicomFiles(files)
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        if (!globalDragging) setGlobalDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setGlobalDragging(false)
      }}
      onDrop={handleGlobalDrop}
      className="h-screen w-screen flex flex-col bg-[#090B0E] text-[#E6EDF3] overflow-hidden relative"
    >
      {globalDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 bg-teal-950/75 backdrop-blur-xs border-2 border-dashed border-teal-400 flex items-center justify-center">
          <div className="bg-[#0D131C] border border-teal-500/50 rounded-xl px-8 py-6 text-center shadow-2xl">
            <div className="text-base font-bold text-teal-200">
              {lang === 'id' ? 'Lepas File / Folder / ZIP DICOM di Sini' : 'Drop DICOM Files / Folder / ZIP Here'}
            </div>
            <div className="text-xs text-slate-400 mt-1">
              {lang === 'id'
                ? 'Mendukung .dcm, file tanpa ekstensi (IM0001), .ima, Multi-Frame, JPEG Lossless, & .zip • 100% Lokal'
                : 'Supports .dcm, extensionless (IM0001), .ima, Multi-Frame, JPEG Lossless & .zip • 100% Local'}
            </div>
          </div>
        </div>
      )}
      {dicomLoading && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center">
          <div className="bg-[#0F151F] border border-teal-500/40 rounded-xl px-6 py-4 flex items-center gap-3 shadow-2xl">
            <div className="w-5 h-5 border-2 border-teal-400 border-t-transparent rounded-full animate-spin" />
            <span className="text-xs font-medium text-slate-100">
              {lang === 'id' ? 'Memindai & menyelaraskan studi CMR secara lokal...' : 'Scanning & segmenting CMR study locally...'}
            </span>
          </div>
        </div>
      )}
      <TopBar
        cases={cases}
        activeCase={activeCase}
        onSelectCase={handleSelectCase}
        activeModule={activeModule}
        onSelectModule={handleSelectModule}
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'id' ? 'en' : 'id'))}
        onUploadDicomFiles={handleUploadDicomFiles}
      />

      {activeModule === 'report' ? (
        <ReportView
          cmrCase={activeCase}
          fnMetrics={fnMetrics}
          tissueMetrics={tissueMetrics}
          flowMetrics={flowMetrics}
          insight={clinicalInsight}
          lgeAlgo={lgeAlgo}
          lang={lang}
        />
      ) : (
        <main className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Compact Series Filmstrip & Biometrics Rail */}
          <SeriesSidebar
            cmrCase={activeCase}
            activeSeriesId={activeSeries.id}
            onSelectSeries={(ser) => {
              setActiveSeriesId(ser.id)
              setSliceIndex(Math.floor(Math.max(0, ser.sliceCount - 1) / 2))
              if (ser.type === 'FLOW_AO' || ser.type === 'FLOW_MPA' || ser.type === 'LOCALIZER') {
                setQuadMode(false)
              }
            }}
            onReclassifySeries={handleReclassifySeries}
            onUpdatePatient={handleUpdatePatient}
            onDropDicomFiles={handleUploadDicomFiles}
            lang={lang}
          />

          {/* Center High-Contrast Interactive Cardiac MRI Viewport */}
          <section className="flex-1 min-w-0 flex flex-col">
            <CmrViewport
              cmrCase={activeCase}
              activeSeries={activeSeries}
              sliceIndex={sliceIndex}
              onSliceChange={setSliceIndex}
              phase={phase}
              onPhaseChange={setPhase}
              isPlaying={isPlaying}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              quadMode={quadMode}
              onToggleQuad={() => setQuadMode((q) => !q)}
              colorLut={colorLut}
              lgeAlgo={lgeAlgo}
              antiAliasingEnabled={antiAliasingEnabled}
              flowOffsetCmS={flowOffsetCmS}
              lang={lang}
              aiScanning={aiScanning}
              onRunAiAutoContour={handleRunAiAutoContour}
              onSeedLvCenter={handleSeedLvCenter}
              onToggleSliceIncluded={handleToggleSliceIncluded}
              onFlipSliceOrder={handleFlipSliceOrder}
              onUpdateContourPoint={handleUpdateContourPoint}
            />
          </section>

          {/* Right Smart Quantification & Clinical Intelligence Drawer */}
          <aside className="no-print w-84 xl:w-96 shrink-0 bg-[#0D1117] border-l border-slate-800/90 flex flex-col overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-slate-800/80 flex items-center justify-between shrink-0">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                {t.modules[activeModule]}
              </h2>
              <span className="text-[10px] font-mono-num text-slate-500">
                {activeCase.code}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
              <SmartInsightCard insight={clinicalInsight} lang={lang} />

              {activeModule === 'viewer' && (
                <ViewerSummaryPanel
                  cmrCase={activeCase}
                  activeSeries={activeSeries}
                  fnMetrics={fnMetrics}
                  tissueMetrics={tissueMetrics}
                  flowMetrics={flowMetrics}
                  onJumpModule={handleSelectModule}
                  lang={lang}
                />
              )}

              {activeModule === 'function' && (
                <FunctionPanel
                  cmrCase={activeCase}
                  metrics={fnMetrics}
                  currentPhase={phase}
                  lang={lang}
                />
              )}

              {activeModule === 'tissue' && (
                <TissuePanel
                  cmrCase={activeCase}
                  metrics={tissueMetrics}
                  subTab={tissueSubTab}
                  onSubTabChange={(tab, serType) => {
                    setTissueSubTab(tab)
                    selectSeriesByType(serType)
                  }}
                  lgeAlgo={lgeAlgo}
                  onLgeAlgoChange={setLgeAlgo}
                  colorLut={colorLut}
                  onColorLutChange={setColorLut}
                  onUpdateHematocrit={(hct) => handleUpdatePatient({ hematocrit: hct })}
                  onUpdateFieldStrength={(fs) => handleUpdatePatient({ fieldStrength: fs })}
                  lang={lang}
                />
              )}

              {activeModule === 'flow' && (
                <FlowPanel
                  cmrCase={activeCase}
                  metrics={flowMetrics}
                  currentPhase={phase}
                  activeSeriesType={activeSeries.type}
                  onSelectFlowVessel={(vesselType) => selectSeriesByType(vesselType)}
                  offsetCorrectionCmS={flowOffsetCmS}
                  onOffsetChange={setFlowOffsetCmS}
                  antiAliasingEnabled={antiAliasingEnabled}
                  onToggleAntiAliasing={() => setAntiAliasingEnabled((v) => !v)}
                  lang={lang}
                />
              )}

              {activeModule === 'strain' && (
                <StrainPanel cmrCase={activeCase} currentPhase={phase} lang={lang} />
              )}
            </div>
          </aside>
        </main>
      )}

      {/* Subtle Toast Feedback */}
      {toast && (
        <div className="no-print fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-[#121923] border border-teal-500/45 text-xs text-teal-100 shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  )
}

export default App
