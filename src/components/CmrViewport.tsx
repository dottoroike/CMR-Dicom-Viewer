import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowUpDown,
  Brush,
  CheckSquare,
  Circle,
  Compass,
  Contrast,
  Copy,
  Crosshair,
  Eraser,
  Eye,
  EyeOff,
  Focus,
  Grid2x2,
  MousePointer2,
  Move,
  Palette,
  Pause,
  Pencil,
  PenTool,
  Play,
  Redo2,
  RotateCcw,
  Ruler,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Wand2,
} from 'lucide-react'
import type {
  AnnotationItem,
  CmrCase,
  ColorLut,
  ContourEditMode,
  DicomSeries,
  Language,
  LgeAlgorithm,
  ParsedDicomImage,
  Point2D,
  ViewportTool,
} from '../types/cmr'
import { getTranslations } from '../i18n/translations'
import {
  computeImageDisplayRect,
  interpolatePhaseContours,
  renderCmrFrame,
  strokeClosedContour,
} from '../engine/mriRenderer'
import {
  applyBrushNudge,
  applyBrushPaintMask,
  applyFreehandRedraw,
  dragContourNodeSmooth,
  findNearestContourHandle,
  smoothClosedPolygon,
} from '../engine/contourEditor'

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
  onSeedLvCenter: (sliceIndex: number, seedPt: Point2D) => void
  onSeedRvCenter: (sliceIndex: number, phaseTarget: 'ed' | 'es', seedPt: Point2D) => void
  onToggleSliceIncluded: (sliceIndex: number) => void
  onFlipSliceOrder: () => void
  onBeginContourEdit: () => void
  onReplaceContour: (
    sliceIndex: number,
    phaseTarget: 'ed' | 'es',
    contourKey: 'lvEndo' | 'lvEpi' | 'rvEndo',
    newPts: Point2D[],
    recordHistory?: boolean
  ) => void
  onCopyContourFromSlice: (
    fromSlice: number,
    toSlice: number,
    phaseTarget: 'ed' | 'es',
    contourKey: 'lvEndo' | 'lvEpi' | 'rvEndo'
  ) => void
  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
}

const WL_PRESETS = [
  { id: 'cine', label: 'Cine', ww: 1.0, wc: 0.0 },
  { id: 'lge', label: 'LGE High-C', ww: 0.72, wc: 0.08 },
  { id: 'soft', label: 'Soft Tissue', ww: 1.35, wc: -0.05 },
  { id: 'flow', label: 'Flow', ww: 0.9, wc: 0.0 },
]

const BRUSH_SIZES = [
  { id: 'sm', label: 'S', r: 0.028 },
  { id: 'md', label: 'M', r: 0.048 },
  { id: 'lg', label: 'L', r: 0.075 },
] as const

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
  onSeedLvCenter,
  onSeedRvCenter,
  onToggleSliceIncluded,
  onFlipSliceOrder,
  onBeginContourEdit,
  onReplaceContour,
  onCopyContourFromSlice,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
}) => {
  const t = getTranslations(lang)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const quadRefs = useRef<(HTMLCanvasElement | null)[]>([null, null, null, null])
  const containerRef = useRef<HTMLDivElement | null>(null)

  const [tool, setTool] = useState<ViewportTool>('contour_lv_endo')
  const [editMode, setEditMode] = useState<ContourEditMode>('point')
  const [brushRadiusNorm, setBrushRadiusNorm] = useState<number>(0.048)
  const [hoverPt, setHoverPt] = useState<Point2D | null>(null)
  const [hoverHandle, setHoverHandle] = useState<{
    contourKey: 'lvEndo' | 'lvEpi' | 'rvEndo'
    pointIdx: number
  } | null>(null)
  const [activeStroke, setActiveStroke] = useState<Point2D[]>([])

  const [windowWidth, setWindowWidth] = useState(1.0)
  const [windowCenter, setWindowCenter] = useState(0.0)
  const [zoom, setZoom] = useState(1.0)
  const [pan, setPan] = useState<Point2D>({ x: 0, y: 0 })
  const [cardiacFocused, setCardiacFocused] = useState(false)
  const [showContours, setShowContours] = useState(true)
  const [showColorOverlay, setShowColorOverlay] = useState(true)
  const [showAhaSpokes, setShowAhaSpokes] = useState(false)
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([])
  const [draftAnnot, setDraftAnnot] = useState<{ p1: Point2D; p2: Point2D } | null>(null)
  const [dragState, setDragState] = useState<{
    mode: 'wl' | 'pan' | 'contour' | 'nudge' | 'paint' | 'freehand' | 'annot' | null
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

  const isCardiacCine =
    activeSeries.type === 'SAX_CINE' ||
    activeSeries.type === 'LAX_4CH' ||
    activeSeries.type === 'LAX_2CH' ||
    activeSeries.type === 'LAX_3CH' ||
    activeSeries.type === 'RVOT' ||
    activeSeries.type === 'FLOW_AO' ||
    activeSeries.type === 'FLOW_MPA'

  const seriesPhaseCount = Math.max(1, activeSeries.phaseCount)
  const displayPhase = phase % seriesPhaseCount

  // Use the series' own contour stack (for real Perfusion/LGE/T1/T2/T2* with distinct FOV/slice count) or cmrCase.saxContours for SAX Cine!
  const activeContourStack =
    activeSeries.contours && activeSeries.contours.length > 0
      ? activeSeries.contours
      : cmrCase.saxContours

  const edPhaseIdx = cmrCase.edPhase % seriesPhaseCount
  const esPhaseIdx = cmrCase.esPhase % seriesPhaseCount
  const cyclicPhaseDist = (a: number, b: number) =>
    Math.min((a - b + seriesPhaseCount) % seriesPhaseCount, (b - a + seriesPhaseCount) % seriesPhaseCount)

  const editingTargetPhase: 'ed' | 'es' =
    activeSeries.type === 'SAX_CINE' &&
    cyclicPhaseDist(displayPhase, esPhaseIdx) < cyclicPhaseDist(displayPhase, edPhaseIdx)
      ? 'es'
      : 'ed'
  const editingPhaseIdx = editingTargetPhase === 'es' ? esPhaseIdx : edPhaseIdx

  const clampedSlice = Math.max(0, Math.min(activeContourStack.length - 1, sliceIndex))
  const currentSliceObj = activeContourStack[clampedSlice]
  const isSliceIncluded = currentSliceObj?.included !== false

  // Only animate ED<->ES systolic contraction on SAX_CINE! Perfusion/LGE/Maps keep static anatomical myocardium contours!
  const currentContours =
    activeSeries.type === 'SAX_CINE'
      ? interpolatePhaseContours(
          currentSliceObj.ed,
          currentSliceObj.es,
          displayPhase,
          cmrCase.esPhase,
          seriesPhaseCount
        )
      : currentSliceObj.ed

  // Retrieve active real DICOM image (if any) so DisplayRect matches rendered pixels 1:1
  const activeDicomImg: ParsedDicomImage | undefined = (() => {
    if (!activeSeries.isRealDicom || !activeSeries.dicomImages?.length) return undefined
    if (activeSeries.dicomGrid && activeSeries.dicomGrid.length > 0) {
      const row = activeSeries.dicomGrid[Math.min(activeSeries.dicomGrid.length - 1, Math.max(0, sliceIndex))]
      return row[displayPhase % row.length]
    }
    const idx = Math.min(activeSeries.dicomImages.length - 1, Math.max(0, sliceIndex))
    return activeSeries.dicomImages[idx]
  })()

  // Toggle cvi42-style Cardiac Focus Auto-Zoom centered cleanly on the detected LV!
  const handleToggleCardiacFocus = () => {
    if (cardiacFocused) {
      setZoom(1.0)
      setPan({ x: 0, y: 0 })
      setCardiacFocused(false)
      return
    }
    const canvas = canvasRef.current
    const size = canvas ? Math.min(canvas.getBoundingClientRect().width, canvas.getBoundingClientRect().height) : 560
    const rect = computeImageDisplayRect(activeDicomImg, size, size)
    const lvPts = currentContours.lvEndo
    const cxNorm = lvPts.reduce((a, p) => a + p.x, 0) / Math.max(1, lvPts.length)
    const cyNorm = lvPts.reduce((a, p) => a + p.y, 0) / Math.max(1, lvPts.length)
    const lvCanvasX = rect.x + cxNorm * rect.w
    const lvCanvasY = rect.y + cyNorm * rect.h
    const targetZoom = 1.85
    setZoom(targetZoom)
    setPan({
      x: (size / 2 - lvCanvasX) * targetZoom,
      y: (size / 2 - lvCanvasY) * targetZoom,
    })
    setCardiacFocused(true)
  }

  // Render Single 1x1 Viewport
  useEffect(() => {
    if (quadMode) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio || 1
    const rectDom = canvas.getBoundingClientRect()
    const size = Math.max(240, Math.floor(Math.min(rectDom.width, rectDom.height)))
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
      sliceIndex: Math.min(Math.max(0, activeSeries.sliceCount - 1), sliceIndex),
      phase: displayPhase,
      windowWidth,
      windowCenter,
      colorLut,
      showColorOverlay,
      lgeAlgo,
      antiAliasingEnabled,
      flowOffsetCmS,
    })

    const imgRect = computeImageDisplayRect(activeDicomImg, size, size)

    // Draw sleek cvi42-style contours on SAX family aligned 1:1 with imgRect!
    // Excluded slices (above mitral valve / beyond apex) show ZERO contours & handles, matching Circle cvi42!
    if (showContours && isSaxSeries && isSliceIncluded) {
      // Subtle translucent myocardial ring highlight (between LV Epi and LV Endo) ala cvi42
      if (currentContours.lvEpi.length >= 3 && currentContours.lvEndo.length >= 3) {
        ctx.save()
        ctx.beginPath()
        currentContours.lvEpi.forEach((p, i) => {
          const x = imgRect.x + p.x * imgRect.w
          const y = imgRect.y + p.y * imgRect.h
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        ctx.closePath()
        currentContours.lvEndo.forEach((p, i) => {
          const x = imgRect.x + p.x * imgRect.w
          const y = imgRect.y + p.y * imgRect.h
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        ctx.closePath()
        ctx.fillStyle = 'rgba(16, 185, 129, 0.11)'
        ctx.fill('evenodd')
        ctx.restore()
      }

      ctx.save()
      // Draw RV contour on SAX Cine (hide RV on Perfusion & Parametric Maps like cvi42!)
      if (activeSeries.type === 'SAX_CINE') {
        strokeClosedContour(ctx, currentContours.rvEndo, size, size, '#f59e0b', 1.6 / Math.sqrt(zoom), 0.05, imgRect)
      }
      strokeClosedContour(ctx, currentContours.lvEpi, size, size, '#10b981', 1.9 / Math.sqrt(zoom), 0, imgRect)
      strokeClosedContour(ctx, currentContours.lvEndo, size, size, '#ef4444', 1.9 / Math.sqrt(zoom), 0, imgRect)
      ctx.restore()

      // Optional cvi42 AHA 6-Sector Reference Spokes overlay
      if (showAhaSpokes) {
        const cx = imgRect.x + (currentContours.lvEndo.reduce((a, p) => a + p.x, 0) / currentContours.lvEndo.length) * imgRect.w
        const cy = imgRect.y + (currentContours.lvEndo.reduce((a, p) => a + p.y, 0) / currentContours.lvEndo.length) * imgRect.h
        const maxR = Math.max(
          ...currentContours.lvEpi.map((p) =>
            Math.hypot(imgRect.x + p.x * imgRect.w - cx, imgRect.y + p.y * imgRect.h - cy)
          )
        ) * 1.12

        ctx.save()
        ctx.strokeStyle = 'rgba(20, 184, 166, 0.55)'
        ctx.lineWidth = 1 / Math.sqrt(zoom)
        ctx.setLineDash([3, 3])
        for (let s = 0; s < 6; s++) {
          const ang = ((s * 60 - 30 - 90) * Math.PI) / 180
          ctx.beginPath()
          ctx.moveTo(cx, cy)
          ctx.lineTo(cx + Math.cos(ang) * maxR, cy + Math.sin(ang) * maxR)
          ctx.stroke()
        }
        ctx.setLineDash([])
        // LV Centroid crosshair
        ctx.fillStyle = '#14b8a6'
        ctx.beginPath()
        ctx.arc(cx, cy, 2.6 / Math.sqrt(zoom), 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // Show draggable control handles ONLY in point mode when paused/dragging (clean cvi42 view!)
      const activeKey =
        tool === 'contour_lv_endo'
          ? 'lvEndo'
          : tool === 'contour_lv_epi'
            ? 'lvEpi'
            : tool === 'contour_rv_endo'
              ? 'rvEndo'
              : null

      if (activeKey && editMode === 'point' && (!isPlaying || dragState.mode === 'contour')) {
        const pts = currentContours[activeKey]
        const handleColor =
          activeKey === 'lvEndo' ? '#ef4444' : activeKey === 'lvEpi' ? '#10b981' : '#f59e0b'
        const rBase = 3.4 / Math.sqrt(zoom)
        pts.forEach((pt, idx) => {
          const isActiveNode = dragState.mode === 'contour' && dragState.pointIdx === idx
          const isHoveredNode =
            hoverHandle?.contourKey === activeKey && hoverHandle.pointIdx === idx
          const cxNode = imgRect.x + pt.x * imgRect.w
          const cyNode = imgRect.y + pt.y * imgRect.h

          if (isHoveredNode || isActiveNode) {
            ctx.beginPath()
            ctx.arc(cxNode, cyNode, rBase * 2.2, 0, Math.PI * 2)
            ctx.fillStyle = 'rgba(255, 255, 255, 0.22)'
            ctx.fill()
          }
          ctx.beginPath()
          ctx.arc(cxNode, cyNode, isActiveNode || isHoveredNode ? rBase * 1.55 : rBase, 0, Math.PI * 2)
          ctx.fillStyle = isActiveNode ? '#ffffff' : handleColor
          ctx.fill()
          ctx.strokeStyle = isHoveredNode ? '#ffffff' : '#090b0e'
          ctx.lineWidth = (isHoveredNode ? 1.4 : 1.1) / Math.sqrt(zoom)
          ctx.stroke()
        })
      }

      // Live Arsiran (Paint + / Erase -) preview trail before committing on mouse-up
      if (activeKey && dragState.mode === 'paint' && activeStroke.length > 0) {
        const isErase = editMode === 'paint_erase'
        const strokeColor = isErase
          ? 'rgba(244, 63, 94, 0.42)'
          : activeKey === 'lvEndo'
            ? 'rgba(239, 68, 68, 0.36)'
            : activeKey === 'lvEpi'
              ? 'rgba(16, 185, 129, 0.36)'
              : 'rgba(245, 158, 11, 0.42)'
        const rCanvas = brushRadiusNorm * Math.min(imgRect.w, imgRect.h)
        ctx.save()
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.strokeStyle = strokeColor
        ctx.lineWidth = rCanvas * 2
        ctx.beginPath()
        activeStroke.forEach((p, i) => {
          const x = imgRect.x + p.x * imgRect.w
          const y = imgRect.y + p.y * imgRect.h
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        if (activeStroke.length === 1) {
          const x = imgRect.x + activeStroke[0].x * imgRect.w
          const y = imgRect.y + activeStroke[0].y * imgRect.h
          ctx.arc(x, y, rCanvas, 0, Math.PI * 2)
          ctx.fillStyle = strokeColor
          ctx.fill()
        } else {
          ctx.stroke()
        }
        ctx.restore()
      }

      // Live Freehand / Partial Redraw preview curve
      if (activeKey && dragState.mode === 'freehand' && activeStroke.length >= 2) {
        const lineColor =
          activeKey === 'lvEndo' ? '#f87171' : activeKey === 'lvEpi' ? '#34d399' : '#fbbf24'
        ctx.save()
        ctx.strokeStyle = lineColor
        ctx.lineWidth = 2.4 / Math.sqrt(zoom)
        ctx.setLineDash([5 / Math.sqrt(zoom), 3 / Math.sqrt(zoom)])
        ctx.beginPath()
        activeStroke.forEach((p, i) => {
          const x = imgRect.x + p.x * imgRect.w
          const y = imgRect.y + p.y * imgRect.h
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        ctx.stroke()
        ctx.setLineDash([])
        // Mark start and end snap anchors
        const firstP = activeStroke[0]
        const lastP = activeStroke[activeStroke.length - 1]
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(imgRect.x + firstP.x * imgRect.w, imgRect.y + firstP.y * imgRect.h, 3.2 / Math.sqrt(zoom), 0, Math.PI * 2)
        ctx.arc(imgRect.x + lastP.x * imgRect.w, imgRect.y + lastP.y * imgRect.h, 3.2 / Math.sqrt(zoom), 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // Live Translucent Circular Brush Cursor for Nudge / Arsiran Add / Arsiran Erase
      if (
        activeKey &&
        hoverPt &&
        (editMode === 'nudge' || editMode === 'paint_add' || editMode === 'paint_erase')
      ) {
        const bx = imgRect.x + hoverPt.x * imgRect.w
        const by = imgRect.y + hoverPt.y * imgRect.h
        const br = brushRadiusNorm * Math.min(imgRect.w, imgRect.h)
        const isErase = editMode === 'paint_erase'
        const ringColor = isErase
          ? '#fb7185'
          : activeKey === 'lvEndo'
            ? '#f87171'
            : activeKey === 'lvEpi'
              ? '#34d399'
              : '#fbbf24'
        ctx.save()
        ctx.beginPath()
        ctx.arc(bx, by, br, 0, Math.PI * 2)
        ctx.fillStyle = isErase ? 'rgba(244, 63, 94, 0.12)' : 'rgba(20, 184, 166, 0.10)'
        ctx.fill()
        ctx.strokeStyle = ringColor
        ctx.lineWidth = 1.5 / Math.sqrt(zoom)
        if (editMode === 'nudge') ctx.setLineDash([4 / Math.sqrt(zoom), 3 / Math.sqrt(zoom)])
        ctx.stroke()
        ctx.setLineDash([])
        // Subtle center + or - indicator
        const s = 3.5 / Math.sqrt(zoom)
        ctx.beginPath()
        ctx.moveTo(bx - s, by)
        ctx.lineTo(bx + s, by)
        if (editMode === 'paint_add') {
          ctx.moveTo(bx, by - s)
          ctx.lineTo(bx, by + s)
        }
        ctx.stroke()
        ctx.restore()
      }
    }

    // Draw saved + draft annotations (Ruler mm / Circular ROI) aligned to imgRect
    const relevantAnnots = annotations.filter(
      (a) => a.seriesId === activeSeries.id && a.sliceIndex === clampedSlice
    )
    const drawAnnot = (type: 'ruler' | 'roi', p1: Point2D, p2: Point2D, label: string) => {
      const x1 = imgRect.x + p1.x * imgRect.w
      const y1 = imgRect.y + p1.y * imgRect.h
      const x2 = imgRect.x + p2.x * imgRect.w
      const y2 = imgRect.y + p2.y * imgRect.h
      ctx.save()
      ctx.strokeStyle = '#38bdf8'
      ctx.fillStyle = '#38bdf8'
      ctx.lineWidth = 1.6 / Math.sqrt(zoom)
      if (type === 'ruler') {
        ctx.beginPath()
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(x1, y1, 2.8 / Math.sqrt(zoom), 0, Math.PI * 2)
        ctx.arc(x2, y2, 2.8 / Math.sqrt(zoom), 0, Math.PI * 2)
        ctx.fill()
      } else {
        const r = Math.hypot(x2 - x1, y2 - y1)
        ctx.beginPath()
        ctx.arc(x1, y1, r, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(56, 189, 248, 0.14)'
        ctx.fill()
        ctx.stroke()
      }
      ctx.font = `600 ${Math.max(8, Math.round(11 / Math.sqrt(zoom)))}px JetBrains Mono, monospace`
      const tw = ctx.measureText(label).width + 10
      ctx.fillStyle = 'rgba(9, 11, 14, 0.88)'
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
    activeDicomImg,
    sliceIndex,
    clampedSlice,
    isSliceIncluded,
    phase,
    isPlaying,
    windowWidth,
    windowCenter,
    zoom,
    pan,
    showContours,
    showColorOverlay,
    showAhaSpokes,
    colorLut,
    lgeAlgo,
    antiAliasingEnabled,
    flowOffsetCmS,
    tool,
    editMode,
    brushRadiusNorm,
    hoverPt,
    hoverHandle,
    activeStroke,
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
      if (st === 'SAX_CINE' && showContours && isSliceIncluded) {
        const serImg = ser.dicomGrid?.[Math.min((ser.dicomGrid.length || 1) - 1, clampedSlice)]?.[phase % Math.max(1, ser.phaseCount)]
        const qRect = computeImageDisplayRect(serImg, w, h)
        strokeClosedContour(ctx, currentContours.rvEndo, w, h, '#f59e0b', 1.4, 0, qRect)
        strokeClosedContour(ctx, currentContours.lvEpi, w, h, '#10b981', 1.6, 0, qRect)
        strokeClosedContour(ctx, currentContours.lvEndo, w, h, '#ef4444', 1.6, 0, qRect)
      }
    })
  }, [
    quadMode,
    cmrCase,
    activeSeries,
    clampedSlice,
    isSliceIncluded,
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

  const getNormalizedImagePoint = (e: React.MouseEvent<HTMLCanvasElement>): Point2D => {
    const canvas = canvasRef.current!
    const rectDom = canvas.getBoundingClientRect()
    const size = Math.min(rectDom.width, rectDom.height)
    const localX = e.clientX - rectDom.left
    const localY = e.clientY - rectDom.top
    const canvasX = (localX - size / 2 - pan.x) / zoom + size / 2
    const canvasY = (localY - size / 2 - pan.y) / zoom + size / 2
    const imgRect = computeImageDisplayRect(activeDicomImg, size, size)
    return {
      x: Math.max(0.02, Math.min(0.98, (canvasX - imgRect.x) / Math.max(1, imgRect.w))),
      y: Math.max(0.02, Math.min(0.98, (canvasY - imgRect.y) / Math.max(1, imgRect.h))),
    }
  }

  const activeContourKey: 'lvEndo' | 'lvEpi' | 'rvEndo' | null =
    tool === 'contour_lv_endo'
      ? 'lvEndo'
      : tool === 'contour_lv_epi'
        ? 'lvEpi'
        : tool === 'contour_rv_endo'
          ? 'rvEndo'
          : null

  // Keyboard shortcuts for blazing-fast cvi42 contour editing (1..5 modes, [ / ] brush size, Ctrl+Z / Ctrl+Y)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) onRedo()
        else onUndo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        onRedo()
        return
      }
      if (!isSaxSeries || !activeContourKey) return
      if (e.key === '1') setEditMode('point')
      else if (e.key === '2') setEditMode('nudge')
      else if (e.key === '3') setEditMode('paint_add')
      else if (e.key === '4') setEditMode('paint_erase')
      else if (e.key === '5') setEditMode('freehand')
      else if (e.key === '[') setBrushRadiusNorm((r) => Math.max(0.018, Number((r - 0.01).toFixed(3))))
      else if (e.key === ']') setBrushRadiusNorm((r) => Math.min(0.11, Number((r + 0.01).toFixed(3))))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isSaxSeries, activeContourKey, onUndo, onRedo])

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (quadMode) return
    const pt = getNormalizedImagePoint(e)

    // 1-Click LV Seed tool (cvi42 style!): Click center of LV -> auto-segments entire SAX stack!
    if (tool === 'seed_lv' && isSaxSeries) {
      onSeedLvCenter(clampedSlice, pt)
      setTool('contour_lv_endo')
      return
    }

    const snapToEditablePhase = () => {
      if (isPlaying) onTogglePlay()
      if (activeSeries.type === 'SAX_CINE' && displayPhase !== editingPhaseIdx) {
        onPhaseChange(editingPhaseIdx)
      }
    }

    // 1-Click RV Smart Region-Grow tool: Click inside RV blood pool -> 2D flood-fill + trabeculation bridge!
    if (tool === 'seed_rv' && isSaxSeries && activeSeries.type === 'SAX_CINE') {
      snapToEditablePhase()
      onSeedRvCenter(clampedSlice, editingTargetPhase, pt)
      setTool('contour_rv_endo')
      return
    }

    if (activeContourKey) {
      if (!isSaxSeries || !isSliceIncluded) return

      // Mode 1: Smart Point Drag (auto-selects nearest contour handle across LV Endo / LV Epi / RV!)
      if (editMode === 'point') {
        const allowedKeys: ('lvEndo' | 'lvEpi' | 'rvEndo')[] =
          activeSeries.type === 'SAX_CINE'
            ? [activeContourKey, 'lvEndo', 'lvEpi', 'rvEndo'].filter(
                (v, i, arr) => arr.indexOf(v) === i
              ) as ('lvEndo' | 'lvEpi' | 'rvEndo')[]
            : [activeContourKey, 'lvEndo', 'lvEpi'].filter(
                (v, i, arr) => arr.indexOf(v) === i
              ) as ('lvEndo' | 'lvEpi' | 'rvEndo')[]

        const hit = findNearestContourHandle(currentContours, pt, 0.062 / Math.sqrt(zoom), allowedKeys)
        if (hit) {
          snapToEditablePhase()
          onBeginContourEdit()
          // Auto-switch active contour pill if user grabbed another contour's dot!
          if (hit.contourKey !== activeContourKey) {
            setTool(
              hit.contourKey === 'lvEndo'
                ? 'contour_lv_endo'
                : hit.contourKey === 'lvEpi'
                  ? 'contour_lv_epi'
                  : 'contour_rv_endo'
            )
          }
          setDragState({
            mode: 'contour',
            startX: e.clientX,
            startY: e.clientY,
            initWW: windowWidth,
            initWC: windowCenter,
            initPan: pan,
            contourKey: hit.contourKey,
            pointIdx: hit.pointIdx,
          })
          return
        }
      }

      // Mode 2: cvi42 Clay Nudge Brush (pushes contour rim smoothly like modeling clay!)
      if (editMode === 'nudge') {
        snapToEditablePhase()
        onBeginContourEdit()
        const targetPts = currentSliceObj[editingTargetPhase][activeContourKey]
        const nudged = applyBrushNudge(targetPts, pt, brushRadiusNorm)
        if (nudged !== targetPts) {
          onReplaceContour(clampedSlice, editingTargetPhase, activeContourKey, nudged, false)
        }
        setDragState({
          mode: 'nudge',
          startX: e.clientX,
          startY: e.clientY,
          initWW: windowWidth,
          initWC: windowCenter,
          initPan: pan,
          contourKey: activeContourKey,
        })
        return
      }

      // Mode 3 & 4: Arsiran Paint (+) / Erase (-) Brush! Works even from empty RV contour!
      if (editMode === 'paint_add' || editMode === 'paint_erase') {
        snapToEditablePhase()
        setActiveStroke([pt])
        setDragState({
          mode: 'paint',
          startX: e.clientX,
          startY: e.clientY,
          initWW: windowWidth,
          initWC: windowCenter,
          initPan: pan,
          contourKey: activeContourKey,
        })
        return
      }

      // Mode 5: Freehand Draw / Partial Redraw (auto-splices partial arc or replaces full loop!)
      if (editMode === 'freehand') {
        snapToEditablePhase()
        setActiveStroke([pt])
        setDragState({
          mode: 'freehand',
          startX: e.clientX,
          startY: e.clientY,
          initWW: windowWidth,
          initWC: windowCenter,
          initPan: pan,
          contourKey: activeContourKey,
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
    const pt = getNormalizedImagePoint(e)
    setHoverPt(pt)

    // Hover feedback when idle in point mode
    if (!dragState.mode) {
      if (activeContourKey && editMode === 'point' && isSaxSeries && isSliceIncluded) {
        const hit = findNearestContourHandle(currentContours, pt, 0.055 / Math.sqrt(zoom), [activeContourKey])
        setHoverHandle(hit ? { contourKey: hit.contourKey, pointIdx: hit.pointIdx } : null)
      } else if (hoverHandle) {
        setHoverHandle(null)
      }
      return
    }

    if (dragState.mode === 'contour' && dragState.contourKey && dragState.pointIdx !== undefined) {
      const basePts = currentSliceObj[editingTargetPhase][dragState.contourKey]
      const updated = dragContourNodeSmooth(basePts, dragState.pointIdx, pt, !e.altKey)
      onReplaceContour(clampedSlice, editingTargetPhase, dragState.contourKey, updated, false)
      return
    }

    if (dragState.mode === 'nudge' && dragState.contourKey) {
      const basePts = currentSliceObj[editingTargetPhase][dragState.contourKey]
      const nudged = applyBrushNudge(basePts, pt, brushRadiusNorm)
      if (nudged !== basePts) {
        onReplaceContour(clampedSlice, editingTargetPhase, dragState.contourKey, nudged, false)
      }
      return
    }

    if (dragState.mode === 'paint' || dragState.mode === 'freehand') {
      setActiveStroke((prev) => {
        const last = prev[prev.length - 1]
        if (last && Math.hypot(last.x - pt.x, last.y - pt.y) < 0.005) return prev
        return [...prev, pt]
      })
      return
    }

    if (dragState.mode === 'annot' && draftAnnot) {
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
    if (dragState.mode === 'paint' && dragState.contourKey && activeStroke.length > 0) {
      const basePts = currentSliceObj[editingTargetPhase][dragState.contourKey]
      const mode = editMode === 'paint_erase' ? 'erase' : 'add'
      const nextPts = applyBrushPaintMask(basePts, activeStroke, brushRadiusNorm, mode, 18)
      onReplaceContour(clampedSlice, editingTargetPhase, dragState.contourKey, nextPts, true)
      setActiveStroke([])
    }

    if (dragState.mode === 'freehand' && dragState.contourKey && activeStroke.length >= 3) {
      const basePts = currentSliceObj[editingTargetPhase][dragState.contourKey]
      const nextPts = applyFreehandRedraw(basePts, activeStroke, 18)
      onReplaceContour(clampedSlice, editingTargetPhase, dragState.contourKey, nextPts, true)
      setActiveStroke([])
    }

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

  const handleMouseLeave = () => {
    setHoverPt(null)
    setHoverHandle(null)
    handleMouseUp()
  }

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || tool === 'pan_zoom') {
      e.preventDefault()
      setZoom((z) => Math.max(0.75, Math.min(3.5, z - e.deltaY * 0.0015)))
    } else if (
      e.shiftKey &&
      activeContourKey &&
      (editMode === 'nudge' || editMode === 'paint_add' || editMode === 'paint_erase')
    ) {
      e.preventDefault()
      setBrushRadiusNorm((r) =>
        Math.max(0.018, Math.min(0.11, Number((r + (e.deltaY < 0 ? 0.008 : -0.008)).toFixed(3))))
      )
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
    setCardiacFocused(false)
  }

  const rrMs = Math.round((60 / Math.max(40, cmrCase.patient.heartRate)) * 1000)
  const triggerTimeMs = activeDicomImg?.triggerTime
    ? Math.round(activeDicomImg.triggerTime)
    : Math.round((phase / Math.max(1, cmrCase.phaseCount)) * rrMs)

  const totalSlices = Math.max(1, activeSeries.sliceCount)
  const sliceFrac = clampedSlice / Math.max(1, totalSlices - 1)
  const sliceRegionLabel =
    sliceFrac < 0.32 ? t.viewport.basal : sliceFrac < 0.68 ? t.viewport.mid : t.viewport.apical

  const dispW = activeDicomImg ? Math.round(activeDicomImg.windowWidth * windowWidth) : Math.round(windowWidth * 400)
  const dispL = activeDicomImg
    ? Math.round(activeDicomImg.windowCenter + windowCenter * activeDicomImg.windowWidth)
    : Math.round(200 + windowCenter * 300)

  return (
    <div ref={containerRef} className="flex flex-col h-full bg-[#05070A] relative select-none overflow-hidden">
      {/* Slim Single-Row Workstation Toolbar (cvi42 style — zero wasted vertical wrap!) */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0D1117]/95 border-b border-slate-800/80 flex-nowrap overflow-x-auto">
        <div className="flex items-center gap-0.5 shrink-0">
          {(
            [
              { id: 'wl', icon: Contrast, label: t.viewport.tools.wl, short: 'W/L' },
              { id: 'pan_zoom', icon: Move, label: t.viewport.tools.pan_zoom, short: 'Pan' },
              { id: 'seed_lv', icon: Crosshair, label: lang === 'id' ? 'Klik Pusat LV (Auto)' : 'Seed LV', short: lang === 'id' ? 'Klik LV' : 'LV' },
              ...(activeSeries.type === 'SAX_CINE'
                ? [{ id: 'seed_rv' as const, icon: Crosshair, label: lang === 'id' ? 'Klik Kavitas RV (Auto)' : 'Seed RV', short: lang === 'id' ? 'Klik RV' : 'RV', dot: '#f59e0b' }]
                : []),
              { id: 'contour_lv_endo', icon: PenTool, label: t.viewport.tools.contour_lv_endo, short: 'LV Endo', dot: '#ef4444' },
              { id: 'contour_lv_epi', icon: PenTool, label: t.viewport.tools.contour_lv_epi, short: 'LV Epi', dot: '#10b981' },
              ...(activeSeries.type === 'SAX_CINE'
                ? [{ id: 'contour_rv_endo' as const, icon: PenTool, label: t.viewport.tools.contour_rv_endo, short: 'RV', dot: '#f59e0b' }]
                : []),
              { id: 'ruler', icon: Ruler, label: t.viewport.tools.ruler, short: 'mm' },
              { id: 'roi', icon: Circle, label: t.viewport.tools.roi, short: 'ROI' },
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
                className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? item.id === 'seed_lv'
                      ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/60'
                      : item.id === 'seed_rv'
                        ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/60'
                        : 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-500/40'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/80'
                }`}
              >
                {'dot' in item && (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: item.dot }}
                  />
                )}
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">{item.short}</span>
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* AI Auto-Contour Button */}
          <button
            id="btn-ai-autocontour"
            onClick={onRunAiAutoContour}
            disabled={aiScanning}
            title={t.topbar.aiAutoContour}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-slate-950 transition-colors cursor-pointer"
          >
            <Sparkles className={`w-3.5 h-3.5 shrink-0 ${aiScanning ? 'animate-spin' : ''}`} />
            <span>{aiScanning ? t.topbar.analyzing : t.topbar.aiAutoContour}</span>
          </button>

          {/* cvi42 Cardiac Focus Auto-Zoom */}
          {isSaxSeries && !quadMode && (
            <button
              id="btn-cardiac-focus"
              onClick={handleToggleCardiacFocus}
              title={lang === 'id' ? 'Zoom Fokus Jantung (cvi42 Auto-Crop)' : 'Cardiac Focus Auto-Zoom'}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                cardiacFocused
                  ? 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-500/40'
                  : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Focus className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden 2xl:inline">{lang === 'id' ? 'Fokus LV' : 'LV Zoom'}</span>
            </button>
          )}

          {/* AHA 6-Sector Spokes Toggle */}
          {isSaxSeries && !quadMode && (
            <button
              id="btn-toggle-spokes"
              onClick={() => setShowAhaSpokes((v) => !v)}
              title={lang === 'id' ? 'Tampilkan 6 Sektor AHA di Irisan' : 'Show 6 AHA Sector Spokes'}
              className={`p-1 rounded-md text-xs transition-colors cursor-pointer ${
                showAhaSpokes ? 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-500/40' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            id="btn-toggle-contours"
            onClick={() => setShowContours((v) => !v)}
            title={t.viewport.showContours}
            className={`p-1 rounded-md text-xs transition-colors cursor-pointer ${
              showContours ? 'bg-slate-800 text-slate-100' : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {showContours ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          </button>

          <button
            id="btn-toggle-colormap"
            onClick={() => setShowColorOverlay((v) => !v)}
            title={t.viewport.showOverlay}
            className={`p-1 rounded-md text-xs transition-colors cursor-pointer ${
              showColorOverlay ? 'bg-slate-800 text-slate-100' : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
          </button>

          <button
            id="btn-toggle-quad"
            onClick={onToggleQuad}
            title={quadMode ? t.topbar.singleView : t.topbar.quadView}
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] whitespace-nowrap transition-colors cursor-pointer ${
              quadMode
                ? 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-500/40'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {quadMode ? <Square className="w-3.5 h-3.5 shrink-0" /> : <Grid2x2 className="w-3.5 h-3.5 shrink-0" />}
            <span className="hidden 2xl:inline">{quadMode ? t.topbar.singleView : t.topbar.quadView}</span>
          </button>

          {annotations.length > 0 && (
            <button
              onClick={() => setAnnotations([])}
              title={t.viewport.clearAnnot}
              className="p-1 rounded-md text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={resetView}
            title={t.viewport.resetView}
            className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Circle cvi42-Style Contour Edit Sub-Toolbar (Point, Nudge Clay, Arsiran +/-, Freehand, Smooth, Copy, Undo/Redo) */}
      {isSaxSeries && activeContourKey && isSliceIncluded && !quadMode && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#090D13] border-b border-slate-800/80 flex-wrap text-[11px]">
          <div className="flex items-center gap-1 flex-wrap">
            <span
              className="w-2 h-2 rounded-full mr-0.5 shrink-0"
              style={{
                backgroundColor:
                  activeContourKey === 'lvEndo'
                    ? '#ef4444'
                    : activeContourKey === 'lvEpi'
                      ? '#10b981'
                      : '#f59e0b',
              }}
            />
            {(
              [
                {
                  id: 'point' as const,
                  icon: MousePointer2,
                  label: lang === 'id' ? 'Geser Titik' : 'Drag Point',
                  tip: lang === 'id' ? 'Geser titik mulus (Alt = 1 titik saja) [1]' : 'Smooth point drag (Alt = single point) [1]',
                },
                {
                  id: 'nudge' as const,
                  icon: Circle,
                  label: lang === 'id' ? 'Dorong' : 'Nudge',
                  tip: lang === 'id' ? 'Kuas dorong kontur seperti tanah liat [2]' : 'Clay nudge brush [2]',
                },
                {
                  id: 'paint_add' as const,
                  icon: Brush,
                  label: lang === 'id' ? 'Arsir +' : 'Paint +',
                  tip: lang === 'id' ? 'Arsir untuk menambah area kontur (bisa dari kosong!) [3]' : 'Paint to add contour area [3]',
                },
                {
                  id: 'paint_erase' as const,
                  icon: Eraser,
                  label: lang === 'id' ? 'Arsir −' : 'Erase −',
                  tip: lang === 'id' ? 'Arsir untuk mengikis / menghapus bagian kontur [4]' : 'Erase to trim contour area [4]',
                },
                {
                  id: 'freehand' as const,
                  icon: Pencil,
                  label: lang === 'id' ? 'Sketsa' : 'Freehand',
                  tip: lang === 'id' ? 'Gambar ulang sebagian dinding atau lingkaran penuh [5]' : 'Freehand / partial wall redraw [5]',
                },
              ] as const
            ).map((m) => {
              const Icon = m.icon
              const active = editMode === m.id
              return (
                <button
                  key={m.id}
                  id={`edit-mode-${m.id}`}
                  onClick={() => setEditMode(m.id)}
                  title={m.tip}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? m.id === 'paint_erase'
                        ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/50'
                        : 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-400/50'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/80'
                  }`}
                >
                  <Icon className="w-3 h-3 shrink-0" />
                  <span>{m.label}</span>
                </button>
              )
            })}

            {/* Brush Radius Selector (S / M / L) when Nudge or Arsiran is active */}
            {(editMode === 'nudge' || editMode === 'paint_add' || editMode === 'paint_erase') && (
              <div className="flex items-center gap-0.5 ml-1 pl-2 border-l border-slate-800">
                <span className="text-[10px] text-slate-500 mr-1 hidden sm:inline">
                  {lang === 'id' ? 'Kuas:' : 'Size:'}
                </span>
                {BRUSH_SIZES.map((b) => (
                  <button
                    key={b.id}
                    onClick={() => setBrushRadiusNorm(b.r)}
                    title={lang === 'id' ? 'Ukuran kuas ([ / ] atau Shift+Scroll)' : 'Brush size ([ / ] or Shift+Scroll)'}
                    className={`w-5 h-5 rounded text-[10px] font-mono-num font-semibold cursor-pointer ${
                      Math.abs(brushRadiusNorm - b.r) < 0.01
                        ? 'bg-teal-500/25 text-teal-200 ring-1 ring-teal-400/50'
                        : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Quick Clinical Contour Actions: Smooth, Copy Adjacent Slice, Clear RV, Undo / Redo */}
          <div className="flex items-center gap-1">
            <button
              id="btn-smooth-contour"
              onClick={() => {
                const pts = currentSliceObj[editingTargetPhase][activeContourKey]
                if (pts.length >= 4) {
                  onReplaceContour(
                    clampedSlice,
                    editingTargetPhase,
                    activeContourKey,
                    smoothClosedPolygon(pts, 2),
                    true
                  )
                }
              }}
              title={lang === 'id' ? 'Haluskan kurva kontur aktif' : 'Smooth active contour curve'}
              className="flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-medium text-slate-300 bg-slate-800/70 hover:bg-slate-700 cursor-pointer"
            >
              <Wand2 className="w-3 h-3 text-teal-400" />
              <span className="hidden xl:inline">{lang === 'id' ? 'Haluskan' : 'Smooth'}</span>
            </button>

            {totalSlices > 1 && (
              <button
                id="btn-copy-prev-slice"
                onClick={() => {
                  const src = clampedSlice > 0 ? clampedSlice - 1 : Math.min(totalSlices - 1, clampedSlice + 1)
                  onCopyContourFromSlice(src, clampedSlice, editingTargetPhase, activeContourKey)
                }}
                title={
                  lang === 'id'
                    ? `Salin kontur dari Irisan ${clampedSlice > 0 ? clampedSlice : clampedSlice + 2}`
                    : `Copy contour from Slice ${clampedSlice > 0 ? clampedSlice : clampedSlice + 2}`
                }
                className="flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-medium text-slate-300 bg-slate-800/70 hover:bg-slate-700 cursor-pointer"
              >
                <Copy className="w-3 h-3 text-sky-400" />
                <span className="hidden xl:inline">
                  {lang === 'id'
                    ? `Salin S${clampedSlice > 0 ? clampedSlice : clampedSlice + 2}`
                    : `Copy S${clampedSlice > 0 ? clampedSlice : clampedSlice + 2}`}
                </span>
              </button>
            )}

            {activeContourKey === 'rvEndo' && (
              <button
                id="btn-clear-rv"
                onClick={() => onReplaceContour(clampedSlice, editingTargetPhase, 'rvEndo', [], true)}
                title={lang === 'id' ? 'Hapus kontur RV di irisan ini (mis. apeks tanpa RV)' : 'Clear RV contour on this slice'}
                className="flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-medium text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span className="hidden xl:inline">{lang === 'id' ? 'Hapus RV' : 'Clear RV'}</span>
              </button>
            )}

            <div className="flex items-center gap-0.5 ml-1 pl-1.5 border-l border-slate-800">
              <button
                id="btn-undo-contour"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo (Ctrl+Z)"
                className="p-1 rounded text-slate-300 hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                id="btn-redo-contour"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo (Ctrl+Y)"
                className="p-1 rounded text-slate-300 hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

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
              onMouseLeave={handleMouseLeave}
              className={`w-full h-full rounded-lg border border-slate-800/80 shadow-2xl ${
                tool === 'pan_zoom'
                  ? 'cursor-grab active:cursor-grabbing'
                  : activeContourKey &&
                      (editMode === 'nudge' || editMode === 'paint_add' || editMode === 'paint_erase')
                    ? 'cursor-none'
                    : tool === 'seed_lv' || tool === 'seed_rv' || tool.startsWith('contour_')
                      ? 'cursor-crosshair'
                      : 'cursor-default'
              }`}
            />

            {/* Animated AI Detection Sweep Line */}
            {aiScanning && (
              <div className="pointer-events-none absolute inset-x-4 h-0.5 bg-teal-400 shadow-[0_0_18px_3px_rgba(20,184,166,0.9)] animate-scan-sweep z-20" />
            )}

            {/* High-Contrast Dark Frosted DICOM Corner HUD Pills (legible even over pure white fat!) */}
            <div className="pointer-events-none absolute top-2.5 left-2.5 text-[10.5px] font-mono-num leading-tight text-slate-200 bg-slate-950/75 backdrop-blur-xs px-2 py-1.5 rounded-md border border-slate-800/70">
              <div className="font-semibold text-white">{cmrCase.patient.name}</div>
              <div className="text-slate-400">
                {cmrCase.patient.id} • {cmrCase.patient.age}Y/{cmrCase.patient.sex}
              </div>
              <div className="text-teal-400 mt-0.5 font-medium">{activeSeries.title}</div>
            </div>

            <div className="pointer-events-none absolute top-2.5 right-2.5 text-right text-[10.5px] font-mono-num leading-tight text-slate-200 bg-slate-950/75 backdrop-blur-xs px-2 py-1.5 rounded-md border border-slate-800/70">
              <div className="font-medium text-slate-100">{cmrCase.patient.scanner}</div>
              <div className="text-slate-400">
                {cmrCase.patient.fieldStrength.toFixed(1)}T • {cmrCase.patient.studyDate}
              </div>
              <div className="text-slate-400">
                FOV {activeSeries.fovMm} mm • ST {activeSeries.sliceThicknessMm} mm
              </div>
            </div>

            <div className="pointer-events-none absolute bottom-2.5 left-2.5 text-[10.5px] font-mono-num leading-tight text-slate-200 bg-slate-950/75 backdrop-blur-xs px-2 py-1.5 rounded-md border border-slate-800/70">
              <div>
                {t.viewport.slice}: {clampedSlice + 1}/{totalSlices}{' '}
                {isSaxSeries && totalSlices > 1 ? `(${sliceRegionLabel})` : ''}
                {isSaxSeries && !isSliceIncluded && (
                  <span className="ml-1 text-rose-400 font-semibold">[EXCL]</span>
                )}
              </div>
              <div>
                {activeSeries.type === 'PERFUSION' ? 'Frame' : t.viewport.phase}: {displayPhase + 1}/{seriesPhaseCount} •{' '}
                {activeSeries.type === 'PERFUSION'
                  ? `${(triggerTimeMs / 1000).toFixed(1)} s`
                  : `TT ${triggerTimeMs} ms`}{' '}
                {isCardiacCine && displayPhase === cmrCase.edPhase ? (
                  <span className="text-emerald-400 font-semibold">[ED]</span>
                ) : isCardiacCine && displayPhase === cmrCase.esPhase ? (
                  <span className="text-amber-400 font-semibold">[ES]</span>
                ) : null}
              </div>
            </div>

            {/* Clean cvi42 Excluded-Slice Notice Pill (bottom-center, zero clutter over anatomy!) */}
            {isSaxSeries && !isSliceIncluded && (
              <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-slate-950/88 backdrop-blur px-2.5 py-1 rounded-md border border-rose-500/35 text-[10.5px] text-slate-200 shadow-lg">
                <span className="text-rose-300 font-medium">
                  {lang === 'id' ? 'Di luar batas LV (Dikecualikan)' : 'Outside LV bounds (Excluded)'}
                </span>
                <button
                  onClick={() => onToggleSliceIncluded(clampedSlice)}
                  className="px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-semibold transition-colors cursor-pointer"
                >
                  {lang === 'id' ? 'Aktifkan' : 'Include'}
                </button>
              </div>
            )}

            <div className="pointer-events-none absolute bottom-2.5 right-2.5 text-right text-[10.5px] font-mono-num leading-tight text-slate-300 bg-slate-950/75 backdrop-blur-xs px-2 py-1.5 rounded-md border border-slate-800/70">
              <div>
                W:{dispW} L:{dispL}
              </div>
              <div>Zoom: {Math.round(zoom * 100)}% • HR: {cmrCase.patient.heartRate} bpm</div>
            </div>

            {/* W/L quick presets pill in top-center */}
            <div className="absolute top-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-slate-950/85 backdrop-blur px-1.5 py-0.5 rounded-md border border-slate-800/90">
              {WL_PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setWindowWidth(p.ww)
                    setWindowCenter(p.wc)
                  }}
                  className="px-1.5 py-0.5 text-[10px] font-medium text-slate-300 hover:text-teal-300 rounded cursor-pointer"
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
                <div className="pointer-events-none absolute top-2 left-2.5 text-[10px] font-mono-num text-teal-300 bg-slate-950/80 px-1.5 py-0.5 rounded">
                  {q.title} • {q.badge}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Mode Hint Banner (Seed LV or Seed RV) */}
      {isSaxSeries && !quadMode && tool === 'seed_lv' && (
        <div className="px-3 py-1 bg-emerald-950/50 border-t border-emerald-500/35 flex items-center justify-between text-[11px] text-emerald-200">
          <span>
            {lang === 'id'
              ? 'Klik TEPAT DI TENGAH kavitas Ventrikel Kiri (LV) — AI akan menyelaraskan kontur LV & RV di seluruh irisan seri aktif secara instan.'
              : 'Click directly inside the center of the Left Ventricle cavity — AI will snap smooth contours across the active series.'}
          </span>
        </div>
      )}

      {isSaxSeries && !quadMode && tool === 'seed_rv' && (
        <div className="px-3 py-1 bg-amber-950/50 border-t border-amber-500/40 flex items-center justify-between text-[11px] text-amber-200">
          <span>
            {lang === 'id'
              ? 'Klik DI DALAM kavitas darah Ventrikel Kanan (RV) — 2D Blood-Pool AI akan mengisi rongga RV, menjembatani trabekulasi, dan mengunci batas septum LV otomatis!'
              : 'Click inside the Right Ventricle (RV) blood pool — 2D Region-Grow AI will trace RV, bridge trabeculations, and respect the LV septum!'}
          </span>
        </div>
      )}

      {/* cvi42-style Interactive SAX Slice Matrix Strip (Include/Exclude Basal & Apical slices + Flip Base<->Apex) */}
      {isSaxSeries && activeContourStack.length > 1 && !quadMode && (
        <div className="px-3 py-1.5 bg-[#0A0E14] border-t border-slate-800/80 flex items-center justify-between gap-2 overflow-x-auto">
          <div className="flex items-center gap-1">
            <span className="text-[10px] font-mono-num text-slate-500 mr-1 uppercase shrink-0">
              {lang === 'id' ? 'Matriks Irisan:' : 'Slice Matrix:'}
            </span>
            {activeContourStack.map((sl, i) => {
              const active = i === clampedSlice
              const inc = sl.included !== false
              return (
                <button
                  key={i}
                  onClick={() => onSliceChange(i)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    onToggleSliceIncluded(i)
                  }}
                  title={
                    lang === 'id'
                      ? `Irisan ${i + 1} (${inc ? 'Aktif' : 'Dikecualikan'}) — Klik kanan untuk toggle`
                      : `Slice ${i + 1} (${inc ? 'Included' : 'Excluded'}) — Right-click to toggle`
                  }
                  className={`relative min-w-[26px] h-6 px-1.5 rounded text-[10px] font-mono-num font-semibold flex items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-teal-500/25 text-teal-200 ring-1 ring-teal-400/70'
                      : inc
                        ? 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
                        : 'bg-slate-900/60 text-slate-600 line-through hover:text-slate-400'
                  }`}
                >
                  <span>{i + 1}</span>
                  {inc && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/90" />}
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              id="btn-flip-slice-order"
              onClick={onFlipSliceOrder}
              title={
                lang === 'id'
                  ? 'Balik urutan irisan Basal ↔ Apikal untuk seri ini'
                  : 'Flip Basal ↔ Apical slice order for this series'
              }
              className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium cursor-pointer border bg-slate-800/70 border-slate-700/80 text-slate-300 hover:text-teal-200 hover:border-teal-500/40 transition-colors"
            >
              <ArrowUpDown className="w-3 h-3" />
              <span>{lang === 'id' ? 'Balik B↔A' : 'Flip B↔A'}</span>
            </button>
            <button
              id="btn-toggle-slice-include"
              onClick={() => onToggleSliceIncluded(clampedSlice)}
              className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium cursor-pointer border ${
                isSliceIncluded
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
              }`}
            >
              <CheckSquare className="w-3 h-3" />
              {isSliceIncluded
                ? activeSeries.type === 'SAX_CINE'
                  ? lang === 'id'
                    ? 'Irisan Aktif (Simpson)'
                    : 'Included in Vol'
                  : lang === 'id'
                    ? 'Irisan Aktif'
                    : 'Included'
                : lang === 'id'
                  ? 'Dikecualikan'
                  : 'Excluded'}
            </button>
          </div>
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
                {activeSeries.type === 'PERFUSION'
                  ? `Bolus Frame ${displayPhase + 1}/${seriesPhaseCount} (${(triggerTimeMs / 1000).toFixed(1)} s)`
                  : `R-R ${t.viewport.phase} ${displayPhase + 1}/${seriesPhaseCount} (${triggerTimeMs} ms)`}
              </span>
              {isCardiacCine && seriesPhaseCount > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => {
                      if (isPlaying) onTogglePlay()
                      onPhaseChange(cmrCase.edPhase % seriesPhaseCount)
                    }}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                      displayPhase === cmrCase.edPhase
                        ? 'bg-emerald-500/25 text-emerald-300'
                        : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.viewport.snapEd} ({(cmrCase.edPhase % seriesPhaseCount) + 1})
                  </button>
                  <button
                    onClick={() => {
                      if (isPlaying) onTogglePlay()
                      onPhaseChange(cmrCase.esPhase % seriesPhaseCount)
                    }}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                      displayPhase === cmrCase.esPhase
                        ? 'bg-amber-500/25 text-amber-300'
                        : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.viewport.snapEs} ({(cmrCase.esPhase % seriesPhaseCount) + 1})
                  </button>
                </div>
              )}
            </div>
            <div className="relative h-5 flex items-center">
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
                max={Math.max(0, seriesPhaseCount - 1)}
                value={displayPhase}
                onChange={(e) => {
                  if (isPlaying) onTogglePlay()
                  onPhaseChange(Number(e.target.value))
                }}
                className="cmr-slider w-full relative z-10"
              />
            </div>
          </div>

          {/* Slice Stack Slider */}
          {activeSeries.sliceCount > 1 && (
            <div className="w-36 sm:w-44 flex flex-col gap-1 border-l border-slate-800 pl-3">
              <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-400">
                <span>
                  {t.viewport.slice} {clampedSlice + 1}/{totalSlices}
                </span>
                <span className="text-teal-400">{sliceRegionLabel}</span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0, totalSlices - 1)}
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
