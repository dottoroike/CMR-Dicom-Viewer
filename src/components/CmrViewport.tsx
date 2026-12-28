import React, { useEffect, useRef, useState } from 'react'
import {
  Circle,
  Contrast,
  Eye,
  EyeOff,
  Grid2x2,
  Move,
  Palette,
  Pause,
  PenTool,
  Play,
  RotateCcw,
  Ruler,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react'
import type {
  AnnotationItem,
  CmrCase,
  ColorLut,
  DicomSeries,
  Language,
  LgeAlgorithm,
  Point2D,
  ViewportTool,
} from '../types/cmr'
import { getTranslations } from '../i18n/translations'
import {
  interpolatePhaseContours,
  renderCmrFrame,
  strokeClosedContour,
} from '../engine/mriRenderer'

interface CmrViewportProps {
  cmrCase: CmrCase
  activeSeries: DicomSeries
  sliceIndex: number
  onSliceChange: (idx: number) => void
  phase: number
  onPhaseChange: (p: number) => void
  isPlaying: boolean
  onTogglePlay: () => void
  quadMode: boolean
  onToggleQuad: () => void
  colorLut: ColorLut
  lgeAlgo: LgeAlgorithm
  antiAliasingEnabled: boolean
  flowOffsetCmS: number
  lang: Language
  aiScanning: boolean
  onRunAiAutoContour: () => void
  onUpdateContourPoint: (
    sliceIndex: number,
    phaseTarget: 'ed' | 'es',
    contourKey: 'lvEndo' | 'lvEpi' | 'rvEndo',
    pointIdx: number,
    newPt: Point2D
  ) => void
}

const WL_PRESETS = [
  { id: 'cine', label: 'Cine', ww: 1.0, wc: 0.0 },
  { id: 'lge', label: 'LGE High-C', ww: 0.72, wc: 0.08 },
  { id: 'soft', label: 'Soft Tissue', ww: 1.35, wc: -0.05 },
  { id: 'flow', label: 'Flow', ww: 0.9, wc: 0.0 },
]

export const CmrViewport: React.FC<CmrViewportProps> = ({
  cmrCase,
  activeSeries,
  sliceIndex,
  onSliceChange,
  phase,
  onPhaseChange,
  isPlaying,
  onTogglePlay,
  quadMode,
  onToggleQuad,
  colorLut,
  lgeAlgo,
  antiAliasingEnabled,
  flowOffsetCmS,
  lang,
  aiScanning,
  onRunAiAutoContour,
  onUpdateContourPoint,
}) => {
  const t = getTranslations(lang)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const quadRefs = useRef<(HTMLCanvasElement | null)[]>([null, null, null, null])
  const containerRef = useRef<HTMLDivElement | null>(null)

  const [tool, setTool] = useState<ViewportTool>('contour_lv_endo')
  const [windowWidth, setWindowWidth] = useState(1.0)
  const [windowCenter, setWindowCenter] = useState(0.0)
  const [zoom, setZoom] = useState(1.0)
  const [pan, setPan] = useState<Point2D>({ x: 0, y: 0 })
  const [showContours, setShowContours] = useState(true)
  const [showColorOverlay, setShowColorOverlay] = useState(true)
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([])
  const [draftAnnot, setDraftAnnot] = useState<{ p1: Point2D; p2: Point2D } | null>(null)
  const [dragState, setDragState] = useState<{
    mode: 'wl' | 'pan' | 'contour' | 'annot' | null
    startX: number
    startY: number
    initWW: number
    initWC: number
    initPan: Point2D
    contourKey?: 'lvEndo' | 'lvEpi' | 'rvEndo'
    pointIdx?: number
  }>({ mode: null, startX: 0, startY: 0, initWW: 1, initWC: 0, initPan: { x: 0, y: 0 } })

  const isSaxSeries =
    activeSeries.type === 'SAX_CINE' ||
    activeSeries.type === 'LGE' ||
    activeSeries.type === 'T1_MAP' ||
    activeSeries.type === 'T2_MAP' ||
    activeSeries.type === 'T2_STAR' ||
    activeSeries.type === 'PERFUSION'

  // Determine whether editing modifies ED or ES contour based on proximity to ES phase
  const editingTargetPhase: 'ed' | 'es' =
    Math.abs(phase - cmrCase.esPhase) <= 4 ? 'es' : 'ed'

  const clampedSlice = Math.max(0, Math.min(cmrCase.saxContours.length - 1, sliceIndex))
  const currentContours = interpolatePhaseContours(
    cmrCase.saxContours[clampedSlice].ed,
    cmrCase.saxContours[clampedSlice].es,
    activeSeries.type === 'SAX_CINE' || activeSeries.type === 'PERFUSION' ? phase : 0,
    cmrCase.esPhase,
    cmrCase.phaseCount
  )

  // Render Single 1x1 Viewport
  useEffect(() => {
    if (quadMode) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio || 1
    const rect = canvas.getBoundingClientRect()
    const size = Math.max(240, Math.floor(Math.min(rect.width, rect.height)))
    if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
      canvas.width = size * dpr
      canvas.height = size * dpr
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size, size)

    ctx.save()
    ctx.translate(size / 2 + pan.x, size / 2 + pan.y)
    ctx.scale(zoom, zoom)
    ctx.translate(-size / 2, -size / 2)

    renderCmrFrame(ctx, size, size, {
      cmrCase,
      series: activeSeries,
      sliceIndex: clampedSlice,
      phase,
      windowWidth,
      windowCenter,
      colorLut,
      showColorOverlay,
      lgeAlgo,
      antiAliasingEnabled,
      flowOffsetCmS,
    })

    // Draw interactive contours on SAX family
    if (showContours && isSaxSeries) {
      strokeClosedContour(ctx, currentContours.rvEndo, size, size, '#f59e0b', 1.8)
      strokeClosedContour(ctx, currentContours.lvEpi, size, size, '#10b981', 2.0)
      strokeClosedContour(ctx, currentContours.lvEndo, size, size, '#ef4444', 2.0)

      // Draw draggable control nodes for the active contour tool
      const activeKey =
        tool === 'contour_lv_endo'
          ? 'lvEndo'
          : tool === 'contour_lv_epi'
            ? 'lvEpi'
            : tool === 'contour_rv_endo'
              ? 'rvEndo'
              : null

      if (activeKey) {
        const pts = currentContours[activeKey]
        const handleColor =
          activeKey === 'lvEndo' ? '#ef4444' : activeKey === 'lvEpi' ? '#10b981' : '#f59e0b'
        pts.forEach((pt, idx) => {
          const isActiveNode = dragState.mode === 'contour' && dragState.pointIdx === idx
          ctx.beginPath()
          ctx.arc(pt.x * size, pt.y * size, isActiveNode ? 5.5 : 3.5, 0, Math.PI * 2)
          ctx.fillStyle = isActiveNode ? '#ffffff' : handleColor
          ctx.fill()
          ctx.strokeStyle = '#090b0e'
          ctx.lineWidth = 1.2
          ctx.stroke()
        })
      }
    }

    // Draw saved + draft annotations (Ruler mm / Circular ROI)
    const relevantAnnots = annotations.filter(
      (a) => a.seriesId === activeSeries.id && a.sliceIndex === clampedSlice
    )
    const drawAnnot = (type: 'ruler' | 'roi', p1: Point2D, p2: Point2D, label: string) => {
      const x1 = p1.x * size
      const y1 = p1.y * size
      const x2 = p2.x * size
      const y2 = p2.y * size
      ctx.save()
      ctx.strokeStyle = '#38bdf8'
      ctx.fillStyle = '#38bdf8'
      ctx.lineWidth = 1.8
      if (type === 'ruler') {
        ctx.beginPath()
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(x1, y1, 3, 0, Math.PI * 2)
        ctx.arc(x2, y2, 3, 0, Math.PI * 2)
        ctx.fill()
      } else {
        const r = Math.hypot(x2 - x1, y2 - y1)
        ctx.beginPath()
        ctx.arc(x1, y1, r, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(56, 189, 248, 0.14)'
        ctx.fill()
        ctx.stroke()
      }
      ctx.font = '600 11px JetBrains Mono, monospace'
      const tw = ctx.measureText(label).width + 10
      ctx.fillStyle = 'rgba(9, 11, 14, 0.85)'
      ctx.fillRect(x2 + 6, y2 - 14, tw, 18)
      ctx.fillStyle = '#7dd3fc'
      ctx.fillText(label, x2 + 11, y2 - 1)
      ctx.restore()
    }

    relevantAnnots.forEach((a) => drawAnnot(a.type, a.p1, a.p2, a.valueText))
    if (draftAnnot && (tool === 'ruler' || tool === 'roi')) {
      const label = formatAnnotationLabel(tool, draftAnnot.p1, draftAnnot.p2, activeSeries.fovMm)
      drawAnnot(tool, draftAnnot.p1, draftAnnot.p2, label)
    }

    ctx.restore()
  }, [
    quadMode,
    cmrCase,
    activeSeries,
    clampedSlice,
    phase,
    windowWidth,
    windowCenter,
    zoom,
    pan,
    showContours,
    showColorOverlay,
    colorLut,
    lgeAlgo,
    antiAliasingEnabled,
    flowOffsetCmS,
    tool,
    dragState,
    annotations,
    draftAnnot,
    isSaxSeries,
    currentContours,
  ])

  // Render 2x2 Quad Multi-Planar Cine View (SAX + 4CH + 2CH + 3CH synced!)
  useEffect(() => {
    if (!quadMode) return
    const quadSeriesTypes = ['SAX_CINE', 'LAX_4CH', 'LAX_2CH', 'LAX_3CH'] as const
    quadSeriesTypes.forEach((st, idx) => {
      const canvas = quadRefs.current[idx]
      if (!canvas) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const ser = cmrCase.series.find((s) => s.type === st) ?? activeSeries
      const dpr = window.devicePixelRatio || 1
      const rect = canvas.getBoundingClientRect()
      const w = Math.max(150, Math.floor(rect.width))
      const h = Math.max(150, Math.floor(rect.height))
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr
        canvas.height = h * dpr
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      renderCmrFrame(ctx, w, h, {
        cmrCase,
        series: ser,
        sliceIndex: st === 'SAX_CINE' ? clampedSlice : 0,
        phase,
        windowWidth,
        windowCenter,
        colorLut,
        showColorOverlay,
        lgeAlgo,
        antiAliasingEnabled,
        flowOffsetCmS,
      })
      if (st === 'SAX_CINE' && showContours) {
        strokeClosedContour(ctx, currentContours.rvEndo, w, h, '#f59e0b', 1.4)
        strokeClosedContour(ctx, currentContours.lvEpi, w, h, '#10b981', 1.6)
        strokeClosedContour(ctx, currentContours.lvEndo, w, h, '#ef4444', 1.6)
      }
    })
  }, [
    quadMode,
    cmrCase,
    activeSeries,
    clampedSlice,
    phase,
    windowWidth,
    windowCenter,
    colorLut,
    showColorOverlay,
    lgeAlgo,
    antiAliasingEnabled,
    flowOffsetCmS,
    showContours,
    currentContours,
  ])

  const getNormalizedPoint = (e: React.MouseEvent<HTMLCanvasElement>): Point2D => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const size = Math.min(rect.width, rect.height)
    const localX = e.clientX - rect.left
    const localY = e.clientY - rect.top
    // Invert pan & zoom transform
    const imgX = (localX - size / 2 - pan.x) / zoom + size / 2
    const imgY = (localY - size / 2 - pan.y) / zoom + size / 2
    return {
      x: Math.max(0.02, Math.min(0.98, imgX / size)),
      y: Math.max(0.02, Math.min(0.98, imgY / size)),
    }
  }

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (quadMode) return
    const pt = getNormalizedPoint(e)

    if (tool === 'contour_lv_endo' || tool === 'contour_lv_epi' || tool === 'contour_rv_endo') {
      if (!isSaxSeries) return
      const contourKey =
        tool === 'contour_lv_endo' ? 'lvEndo' : tool === 'contour_lv_epi' ? 'lvEpi' : 'rvEndo'
      const pts = currentContours[contourKey]
      let closestIdx = -1
      let closestDist = 0.055
      pts.forEach((p, idx) => {
        const d = Math.hypot(p.x - pt.x, p.y - pt.y)
        if (d < closestDist) {
          closestDist = d
          closestIdx = idx
        }
      })
      if (closestIdx >= 0) {
        if (isPlaying) onTogglePlay()
        setDragState({
          mode: 'contour',
          startX: e.clientX,
          startY: e.clientY,
          initWW: windowWidth,
          initWC: windowCenter,
          initPan: pan,
          contourKey,
          pointIdx: closestIdx,
        })
        return
      }
    }

    if (tool === 'ruler' || tool === 'roi') {
      setDraftAnnot({ p1: pt, p2: pt })
      setDragState({
        mode: 'annot',
        startX: e.clientX,
        startY: e.clientY,
        initWW: windowWidth,
        initWC: windowCenter,
        initPan: pan,
      })
      return
    }

    if (tool === 'pan_zoom') {
      setDragState({
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        initWW: windowWidth,
        initWC: windowCenter,
        initPan: pan,
      })
      return
    }

    setDragState({
      mode: 'wl',
      startX: e.clientX,
      startY: e.clientY,
      initWW: windowWidth,
      initWC: windowCenter,
      initPan: pan,
    })
  }

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!dragState.mode) return

    if (dragState.mode === 'contour' && dragState.contourKey && dragState.pointIdx !== undefined) {
      const pt = getNormalizedPoint(e)
      onUpdateContourPoint(clampedSlice, editingTargetPhase, dragState.contourKey, dragState.pointIdx, pt)
      return
    }

    if (dragState.mode === 'annot' && draftAnnot) {
      const pt = getNormalizedPoint(e)
      setDraftAnnot({ ...draftAnnot, p2: pt })
      return
    }

    if (dragState.mode === 'pan') {
      setPan({
        x: dragState.initPan.x + (e.clientX - dragState.startX),
        y: dragState.initPan.y + (e.clientY - dragState.startY),
      })
      return
    }

    if (dragState.mode === 'wl') {
      const dx = (e.clientX - dragState.startX) / 220
      const dy = (e.clientY - dragState.startY) / 220
      setWindowWidth(Math.max(0.25, Math.min(2.4, dragState.initWW + dx)))
      setWindowCenter(Math.max(-0.45, Math.min(0.45, dragState.initWC + dy)))
    }
  }

  const handleMouseUp = () => {
    if (dragState.mode === 'annot' && draftAnnot && (tool === 'ruler' || tool === 'roi')) {
      const dist = Math.hypot(draftAnnot.p2.x - draftAnnot.p1.x, draftAnnot.p2.y - draftAnnot.p1.y)
      if (dist > 0.015) {
        const valueText = formatAnnotationLabel(tool, draftAnnot.p1, draftAnnot.p2, activeSeries.fovMm)
        setAnnotations((prev) => [
          ...prev,
          {
            id: `ann-${Date.now()}`,
            type: tool,
            seriesId: activeSeries.id,
            sliceIndex: clampedSlice,
            p1: draftAnnot.p1,
            p2: draftAnnot.p2,
            valueText,
          },
        ])
      }
      setDraftAnnot(null)
    }
    setDragState((s) => ({ ...s, mode: null }))
  }

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || tool === 'pan_zoom') {
      e.preventDefault()
      setZoom((z) => Math.max(0.75, Math.min(3.0, z - e.deltaY * 0.0015)))
    } else if (activeSeries.sliceCount > 1) {
      const dir = e.deltaY > 0 ? 1 : -1
      onSliceChange(Math.max(0, Math.min(activeSeries.sliceCount - 1, sliceIndex + dir)))
    }
  }

  const resetView = () => {
    setWindowWidth(1.0)
    setWindowCenter(0.0)
    setZoom(1.0)
    setPan({ x: 0, y: 0 })
  }

  const rrMs = Math.round((60 / Math.max(40, cmrCase.patient.heartRate)) * 1000)
  const triggerTimeMs = Math.round((phase / Math.max(1, cmrCase.phaseCount)) * rrMs)
  const sliceRegionLabel =
    clampedSlice <= 2 ? t.viewport.basal : clampedSlice <= 6 ? t.viewport.mid : t.viewport.apical

  return (
    <div ref={containerRef} className="flex flex-col h-full bg-[#06080B] relative select-none overflow-hidden">
      {/* Slim Floating Workstation Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#0D1117]/95 border-b border-slate-800/80 flex-wrap">
        <div className="flex items-center gap-1 flex-wrap">
          {(
            [
              { id: 'wl', icon: Contrast, label: t.viewport.tools.wl },
              { id: 'pan_zoom', icon: Move, label: t.viewport.tools.pan_zoom },
              { id: 'contour_lv_endo', icon: PenTool, label: t.viewport.tools.contour_lv_endo, dot: '#ef4444' },
              { id: 'contour_lv_epi', icon: PenTool, label: t.viewport.tools.contour_lv_epi, dot: '#10b981' },
              { id: 'contour_rv_endo', icon: PenTool, label: t.viewport.tools.contour_rv_endo, dot: '#f59e0b' },
              { id: 'ruler', icon: Ruler, label: t.viewport.tools.ruler },
              { id: 'roi', icon: Circle, label: t.viewport.tools.roi },
            ] as const
          ).map((item) => {
            const Icon = item.icon
            const active = tool === item.id
            return (
              <button
                key={item.id}
                id={`tool-${item.id}`}
                onClick={() => setTool(item.id)}
                title={item.label}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-500/40'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/80'
                }`}
              >
                {'dot' in item && (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: item.dot }}
                  />
                )}
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">{item.label}</span>
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {/* AI Auto-Contour Button */}
          <button
            id="btn-ai-autocontour"
            onClick={onRunAiAutoContour}
            disabled={aiScanning}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-slate-950 transition-colors cursor-pointer"
          >
            <Sparkles className={`w-3.5 h-3.5 ${aiScanning ? 'animate-spin' : ''}`} />
            <span>{aiScanning ? t.topbar.analyzing : t.topbar.aiAutoContour}</span>
          </button>

          <button
            id="btn-toggle-contours"
            onClick={() => setShowContours((v) => !v)}
            title={t.viewport.showContours}
            className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
              showContours
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {showContours ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span className="hidden 2xl:inline">{t.viewport.showContours}</span>
          </button>

          <button
            id="btn-toggle-colormap"
            onClick={() => setShowColorOverlay((v) => !v)}
            title={t.viewport.showOverlay}
            className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
              showColorOverlay
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
          </button>

          <button
            id="btn-toggle-quad"
            onClick={onToggleQuad}
            title={quadMode ? t.topbar.singleView : t.topbar.quadView}
            className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
              quadMode
                ? 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-500/40'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {quadMode ? <Square className="w-3.5 h-3.5" /> : <Grid2x2 className="w-3.5 h-3.5" />}
            <span className="hidden lg:inline">{quadMode ? t.topbar.singleView : t.topbar.quadView}</span>
          </button>

          {annotations.length > 0 && (
            <button
              onClick={() => setAnnotations([])}
              title={t.viewport.clearAnnot}
              className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={resetView}
            title={t.viewport.resetView}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Canvas Stage */}
      <div
        className="flex-1 relative flex items-center justify-center overflow-hidden p-2"
        onWheel={handleWheel}
      >
        {!quadMode ? (
          <div className="relative w-full h-full flex items-center justify-center max-w-[660px] max-h-[660px] aspect-square">
            <canvas
              ref={canvasRef}
              id="cmr-main-canvas"
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              className={`w-full h-full rounded-lg border border-slate-800/80 shadow-2xl ${
                tool === 'pan_zoom'
                  ? 'cursor-grab active:cursor-grabbing'
                  : tool.startsWith('contour_')
                    ? 'cursor-crosshair'
                    : 'cursor-default'
              }`}
            />

            {/* Animated AI Detection Sweep Line */}
            {aiScanning && (
              <div className="pointer-events-none absolute inset-x-4 h-0.5 bg-teal-400 shadow-[0_0_18px_3px_rgba(20,184,166,0.9)] animate-scan-sweep z-20" />
            )}

            {/* Authentic Radiology DICOM Corner HUD Overlays */}
            <div className="pointer-events-none absolute top-3 left-3 text-[11px] font-mono-num leading-tight text-slate-300/90 drop-shadow">
              <div className="font-semibold text-slate-100">{cmrCase.patient.name}</div>
              <div className="text-slate-400">
                {cmrCase.patient.id} • {cmrCase.patient.age}Y/{cmrCase.patient.sex}
              </div>
              <div className="text-teal-400 mt-0.5">{activeSeries.title}</div>
            </div>

            <div className="pointer-events-none absolute top-3 right-3 text-right text-[11px] font-mono-num leading-tight text-slate-300/90 drop-shadow">
              <div>{cmrCase.patient.scanner}</div>
              <div className="text-slate-400">
                {cmrCase.patient.fieldStrength.toFixed(1)}T • {cmrCase.patient.studyDate}
              </div>
              <div className="text-slate-400">
                FOV {activeSeries.fovMm} mm • ST {activeSeries.sliceThicknessMm} mm
              </div>
            </div>

            <div className="pointer-events-none absolute bottom-3 left-3 text-[11px] font-mono-num leading-tight text-slate-300/90 drop-shadow">
              <div>
                {t.viewport.slice}: {clampedSlice + 1}/{Math.max(1, activeSeries.sliceCount)}{' '}
                {isSaxSeries && activeSeries.sliceCount > 1 ? `(${sliceRegionLabel})` : ''}
              </div>
              <div>
                {t.viewport.phase}: {phase + 1}/{cmrCase.phaseCount} • TT {triggerTimeMs} ms{' '}
                {phase === cmrCase.edPhase ? (
                  <span className="text-emerald-400 font-semibold">[ED]</span>
                ) : phase === cmrCase.esPhase ? (
                  <span className="text-amber-400 font-semibold">[ES]</span>
                ) : null}
              </div>
            </div>

            <div className="pointer-events-none absolute bottom-3 right-3 text-right text-[11px] font-mono-num leading-tight text-slate-400 drop-shadow">
              <div>
                W:{Math.round(windowWidth * 400)} L:{Math.round(200 + windowCenter * 300)}
              </div>
              <div>Zoom: {Math.round(zoom * 100)}% • HR: {cmrCase.patient.heartRate} bpm</div>
            </div>

            {/* W/L quick presets pill in top-center */}
            <div className="absolute top-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-[#090B0E]/80 backdrop-blur px-1.5 py-0.5 rounded-md border border-slate-800/80">
              {WL_PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setWindowWidth(p.ww)
                    setWindowCenter(p.wc)
                  }}
                  className="px-1.5 py-0.5 text-[10px] font-medium text-slate-400 hover:text-teal-300 rounded cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          /* 2x2 Synced Multi-Planar Cine Quad View */
          <div className="grid grid-cols-2 grid-rows-2 gap-2 w-full h-full max-w-[780px] max-h-[680px]">
            {[
              { title: `SAX Cine (${sliceRegionLabel})`, badge: `Slice ${clampedSlice + 1}` },
              { title: '4-Chamber LAX', badge: 'bSSFP' },
              { title: '2-Chamber LAX', badge: 'bSSFP' },
              { title: '3-Chamber LVOT', badge: 'bSSFP' },
            ].map((q, idx) => (
              <div
                key={q.title}
                className="relative rounded-lg overflow-hidden border border-slate-800 bg-[#05070a]"
              >
                <canvas
                  ref={(el) => {
                    quadRefs.current[idx] = el
                  }}
                  className="w-full h-full block"
                />
                <div className="pointer-events-none absolute top-2 left-2.5 text-[10px] font-mono-num text-teal-300 bg-slate-950/75 px-1.5 py-0.5 rounded">
                  {q.title} • {q.badge}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Contour Hint Strip */}
      {isSaxSeries && !quadMode && tool.startsWith('contour_') && (
        <div className="px-3 py-1 bg-teal-950/35 border-t border-teal-500/20 flex items-center justify-between text-[11px] text-teal-200/90">
          <span>{t.viewport.dragContourTip}</span>
          <span className="font-mono-num text-[10px] px-1.5 py-0.5 rounded bg-teal-500/20 text-teal-300 uppercase">
            Target: {editingTargetPhase.toUpperCase()}
          </span>
        </div>
      )}

      {/* Bottom Cine Transport, Slice Navigator & Synchronized ECG Strip */}
      <div className="px-3 py-2 bg-[#0D1117] border-t border-slate-800/80 flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <button
            id="btn-cine-play"
            onClick={onTogglePlay}
            className="w-8 h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-teal-300 flex items-center justify-center shrink-0 cursor-pointer"
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>

          {/* Phase Scrubber with Mini Synchronized ECG Waveform */}
          <div className="flex-1 flex flex-col gap-1">
            <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-400">
              <span>
                R-R {t.viewport.phase} {phase + 1}/{cmrCase.phaseCount} ({triggerTimeMs} ms)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    if (isPlaying) onTogglePlay()
                    onPhaseChange(cmrCase.edPhase)
                  }}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                    phase === cmrCase.edPhase
                      ? 'bg-emerald-500/25 text-emerald-300'
                      : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.viewport.snapEd}
                </button>
                <button
                  onClick={() => {
                    if (isPlaying) onTogglePlay()
                    onPhaseChange(cmrCase.esPhase)
                  }}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                    phase === cmrCase.esPhase
                      ? 'bg-amber-500/25 text-amber-300'
                      : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.viewport.snapEs}
                </button>
              </div>
            </div>
            <div className="relative h-5 flex items-center">
              {/* Background stylized ECG trace */}
              <svg
                viewBox="0 0 240 20"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full opacity-45 pointer-events-none"
              >
                <path
                  d="M0,14 L12,14 L16,12 L20,14 L24,14 L27,16 L31,2 L35,18 L39,14 L52,14 Q62,7 72,14 L240,14"
                  fill="none"
                  stroke="#14b8a6"
                  strokeWidth="1.2"
                />
              </svg>
              <input
                type="range"
                min={0}
                max={cmrCase.phaseCount - 1}
                value={phase}
                onChange={(e) => {
                  if (isPlaying) onTogglePlay()
                  onPhaseChange(Number(e.target.value))
                }}
                className="cmr-slider w-full relative z-10"
              />
            </div>
          </div>

          {/* Slice Stack Slider (Basal -> Apical) */}
          {activeSeries.sliceCount > 1 && (
            <div className="w-40 sm:w-48 flex flex-col gap-1 border-l border-slate-800 pl-3">
              <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-400">
                <span>
                  {t.viewport.slice} {clampedSlice + 1}/{activeSeries.sliceCount}
                </span>
                <span className="text-teal-400">{sliceRegionLabel}</span>
              </div>
              <input
                type="range"
                min={0}
                max={activeSeries.sliceCount - 1}
                value={clampedSlice}
                onChange={(e) => onSliceChange(Number(e.target.value))}
                className="cmr-slider w-full"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function formatAnnotationLabel(
  type: 'ruler' | 'roi',
  p1: Point2D,
  p2: Point2D,
  fovMm: number
): string {
  const distNorm = Math.hypot(p2.x - p1.x, p2.y - p1.y)
  const distMm = distNorm * fovMm
  if (type === 'ruler') {
    return `${distMm.toFixed(1)} mm`
  }
  const areaCm2 = Math.PI * Math.pow(distMm / 10, 2)
  const estSi = Math.round(145 + (p1.x * 80 - p1.y * 40))
  return `A:${areaCm2.toFixed(2)}cm² SI:${estSi}±14`
}
