import type {
  CmrCase,
  ColorLut,
  DicomSeries,
  LgeAlgorithm,
  ParsedDicomImage,
  Point2D,
  SeriesType,
  SliceContours,
} from '../types/cmr'
import {
  enforceOutsidePolygon,
  normalizeContourOrientation,
  resampleClosedPolygon,
} from './contourEditor'

/** Medical Lookup Table (LUT) RGB mapper for T1/T2/T2* parametric maps (t in 0..1) */
export function sampleColormap(lut: ColorLut, tRaw: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, tRaw))
  if (lut === 'grayscale') {
    const v = Math.round(t * 255)
    return [v, v, v]
  }
  if (lut === 'inferno') {
    // Rich Inferno approximation (black -> deep crimson -> amber -> bright yellow)
    const r = Math.round(255 * Math.min(1, Math.pow(t, 0.55) * 1.25))
    const g = Math.round(255 * Math.max(0, Math.pow(t, 1.85) * 1.1 - 0.06))
    const b = Math.round(255 * Math.max(0, Math.sin(t * Math.PI * 1.15) * 0.55 + Math.pow(t, 4) * 0.65))
    return [r, g, b]
  }
  if (lut === 'viridis') {
    const r = Math.round(255 * Math.max(0, Math.min(1, -0.35 + 1.45 * Math.pow(t, 1.7))))
    const g = Math.round(255 * Math.max(0, Math.min(1, 0.05 + 0.92 * Math.pow(t, 0.85))))
    const b = Math.round(255 * Math.max(0, Math.min(1, 0.34 + 0.45 * Math.sin(t * Math.PI) - 0.32 * t)))
    return [r, g, b]
  }
  // turbo (clinical Siemens/Circle style rainbow-perceptual)
  const r = Math.round(255 * Math.max(0, Math.min(1, Math.sin(Math.max(0, t - 0.32) * Math.PI * 1.18))))
  const g = Math.round(255 * Math.max(0, Math.min(1, Math.sin(t * Math.PI))))
  const b = Math.round(255 * Math.max(0, Math.min(1, Math.sin(Math.min(1, t + 0.28) * Math.PI * 1.05))))
  return [r, g, b]
}

/** Smoothly interpolate contours between ED and ES for any cardiac phase 0..(phaseCount-1) */
export function interpolatePhaseContours(
  ed: SliceContours,
  es: SliceContours,
  phase: number,
  esPhase: number,
  phaseCount: number
): SliceContours {
  let systoleWeight: number // 0 = ED, 1 = ES
  if (phase <= esPhase) {
    const t = phase / Math.max(1, esPhase)
    systoleWeight = 0.5 * (1 - Math.cos(Math.PI * t))
  } else {
    const t = (phase - esPhase) / Math.max(1, phaseCount - 1 - esPhase)
    systoleWeight = Math.max(0, 1 - (0.78 * (1 - Math.exp(-4.2 * t)) + 0.22 * Math.pow(t, 3.2)))
  }

  const lerpList = (aRaw: Point2D[], bRaw: Point2D[]) => {
    if (aRaw.length === 0 && bRaw.length === 0) return []
    if (aRaw.length === 0) return systoleWeight > 0.5 ? bRaw : []
    if (bRaw.length === 0) return systoleWeight < 0.5 ? aRaw : []
    const a = aRaw.length >= 3 ? normalizeContourOrientation(aRaw) : aRaw
    const bNorm = bRaw.length >= 3 ? normalizeContourOrientation(bRaw) : bRaw
    const b = bNorm.length === a.length ? bNorm : resampleClosedPolygon(bNorm, a.length)
    return a.map((pt, i) => {
      const target = b[i] ?? pt
      return {
        x: pt.x + (target.x - pt.x) * systoleWeight,
        y: pt.y + (target.y - pt.y) * systoleWeight,
      }
    })
  }

  const lvEndo = lerpList(ed.lvEndo, es.lvEndo)
  const lvEpi = lerpList(ed.lvEpi, es.lvEpi)
  const rawRv = lerpList(ed.rvEndo, es.rvEndo)
  const rvEndo = rawRv.length >= 3 && lvEpi.length >= 3 ? enforceOutsidePolygon(rawRv, lvEpi, 0.004) : rawRv

  return { lvEndo, lvEpi, rvEndo }
}

export interface DisplayRect {
  x: number
  y: number
  w: number
  h: number
}

/** Compute the exact rendered pixel rectangle of a DICOM image (or full square for synthetic cases) */
export function computeImageDisplayRect(
  img: ParsedDicomImage | undefined,
  canvasW: number,
  canvasH: number
): DisplayRect {
  if (!img) return { x: 0, y: 0, w: canvasW, h: canvasH }
  const physW = img.columns * (img.pixelSpacingMm[1] || 1)
  const physH = img.rows * (img.pixelSpacingMm[0] || 1)
  const scale = Math.min(canvasW / Math.max(1, physW), canvasH / Math.max(1, physH))
  const w = physW * scale
  const h = physH * scale
  return {
    x: (canvasW - w) / 2,
    y: (canvasH - h) / 2,
    w,
    h,
  }
}

/** Draw a smooth closed quadratic spline contour on Canvas mapped to an exact DisplayRect */
export function strokeClosedContour(
  ctx: CanvasRenderingContext2D,
  pts: Point2D[],
  width: number,
  height: number,
  color: string,
  lineWidth = 2,
  fillAlpha = 0,
  rect?: DisplayRect
) {
  if (pts.length < 3) return
  const rx = rect?.x ?? 0
  const ry = rect?.y ?? 0
  const rw = rect?.w ?? width
  const rh = rect?.h ?? height

  ctx.save()
  ctx.beginPath()
  const n = pts.length
  const px = (i: number) => rx + pts[(i + n) % n].x * rw
  const py = (i: number) => ry + pts[(i + n) % n].y * rh

  ctx.moveTo((px(n - 1) + px(0)) / 2, (py(n - 1) + py(0)) / 2)
  for (let i = 0; i < n; i++) {
    const midX = (px(i) + px(i + 1)) / 2
    const midY = (py(i) + py(i + 1)) / 2
    ctx.quadraticCurveTo(px(i), py(i), midX, midY)
  }
  ctx.closePath()
  if (fillAlpha > 0) {
    ctx.fillStyle = color
    ctx.globalAlpha = fillAlpha
    ctx.fill()
    ctx.globalAlpha = 1
  }
  ctx.strokeStyle = color
  ctx.lineWidth = lineWidth
  ctx.stroke()
  ctx.restore()
}

export interface RenderViewportOptions {
  cmrCase: CmrCase
  series: DicomSeries
  sliceIndex: number
  phase: number
  windowWidth: number // 0.2 .. 2.5 multiplier for synthetic, or actual WW for DICOM
  windowCenter: number // -0.5 .. 0.5 offset for synthetic, or actual WC for DICOM
  colorLut: ColorLut
  showColorOverlay: boolean
  lgeAlgo: LgeAlgorithm
  antiAliasingEnabled: boolean
  flowOffsetCmS: number
}

/** Render real parsed DICOM image onto canvas preserving aspect ratio and MONOCHROME1 polarity */
export function renderDicomImageToCanvas(
  ctx: CanvasRenderingContext2D,
  img: ParsedDicomImage,
  canvasW: number,
  canvasH: number,
  wlWidthMul: number,
  wlCenterShift: number,
  colorLut: ColorLut
) {
  const off = document.createElement('canvas')
  off.width = img.columns
  off.height = img.rows
  const octx = off.getContext('2d')
  if (!octx) return

  const imageData = octx.createImageData(img.columns, img.rows)
  const data = imageData.data
  const ww = Math.max(1, img.windowWidth * wlWidthMul)
  const wc = img.windowCenter + wlCenterShift * img.windowWidth
  const low = wc - ww / 2

  for (let i = 0; i < img.pixelData.length; i++) {
    let norm = Math.max(0, Math.min(1, (img.pixelData[i] - low) / ww))
    if (img.invert) norm = 1 - norm
    const [r, g, b] = sampleColormap(colorLut, norm)
    const idx = i * 4
    data[idx] = r
    data[idx + 1] = g
    data[idx + 2] = b
    data[idx + 3] = 255
  }

  octx.putImageData(imageData, 0, 0)
  ctx.fillStyle = '#040608'
  ctx.fillRect(0, 0, canvasW, canvasH)
  ctx.imageSmoothingEnabled = true

  const rect = computeImageDisplayRect(img, canvasW, canvasH)
  ctx.drawImage(off, rect.x, rect.y, rect.w, rect.h)
}

/**
 * High-fidelity procedural Cardiac MRI Canvas renderer for built-in clinical cases.
 * Produces authentic radiological contrast for bSSFP Cine, 4CH/2CH/3CH, LGE PSIR,
 * T1/T2/T2* parametric maps, 2D Phase-Contrast Flow (Mag + Phase), and First-Pass Perfusion.
 */
export function renderCmrFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: RenderViewportOptions
) {
  const { cmrCase, series, sliceIndex, phase, windowWidth, windowCenter, colorLut, showColorOverlay, lgeAlgo, antiAliasingEnabled } = opts

  // If real DICOM series is loaded, render actual DICOM pixels using accurate 2D [slice][phase] grid!
  if (series.isRealDicom && series.dicomImages && series.dicomImages.length > 0) {
    let targetImg: ParsedDicomImage | undefined
    if (series.dicomGrid && series.dicomGrid.length > 0) {
      const sRow = series.dicomGrid[Math.min(series.dicomGrid.length - 1, Math.max(0, sliceIndex))]
      targetImg = sRow[phase % sRow.length]
    }
    if (!targetImg) {
      const total = series.dicomImages.length
      const imgIdx = Math.min(total - 1, Math.max(0, (sliceIndex * Math.max(1, series.phaseCount) + phase) % total))
      targetImg = series.dicomImages[imgIdx]
    }
    renderDicomImageToCanvas(
      ctx,
      targetImg,
      width,
      height,
      windowWidth,
      windowCenter,
      showColorOverlay && (series.type === 'T1_MAP' || series.type === 'T2_MAP' || series.type === 'T2_STAR') ? colorLut : 'grayscale'
    )
    return
  }

  // Background medical dark canvas
  ctx.fillStyle = '#05070a'
  ctx.fillRect(0, 0, width, height)

  const contrast = Math.max(0.35, Math.min(2.4, 1 / Math.max(0.35, windowWidth)))
  const brightness = Math.max(-0.45, Math.min(0.45, -windowCenter))
  const shade = (gray0to255: number) => {
    const v = Math.max(0, Math.min(255, Math.round((gray0to255 - 128) * contrast + 128 + brightness * 170)))
    return `rgb(${v},${v},${v})`
  }

  // Cardiac contraction factor (0 = ED, 1 = ES)
  const esP = cmrCase.esPhase
  const pCount = cmrCase.phaseCount
  let systole = 0
  if (phase <= esP) {
    systole = 0.5 * (1 - Math.cos((Math.PI * phase) / Math.max(1, esP)))
  } else {
    const t = (phase - esP) / Math.max(1, pCount - 1 - esP)
    systole = Math.max(0, 1 - (0.78 * (1 - Math.exp(-4.2 * t)) + 0.22 * Math.pow(t, 3.2)))
  }

  const type: SeriesType = series.type

  if (type === 'FLOW_AO' || type === 'FLOW_MPA') {
    renderFlow2DScene(ctx, width, height, cmrCase, type, phase, antiAliasingEnabled, shade)
    return
  }

  if (type === 'LAX_4CH' || type === 'LAX_2CH' || type === 'LAX_3CH') {
    renderLaxScene(ctx, width, height, cmrCase, type, systole, shade)
    return
  }

  // Short-Axis family: SAX_CINE, LGE, T1_MAP, T2_MAP, T2_STAR, PERFUSION
  renderSaxFamilyScene(ctx, width, height, {
    cmrCase,
    type,
    sliceIndex,
    phase,
    systole,
    colorLut,
    showColorOverlay,
    lgeAlgo,
    shade,
  })
}

function drawThoracicBackground(ctx: CanvasRenderingContext2D, w: number, h: number, shade: (g: number) => string) {
  // Subtle thoracic body silhouette
  const bodyGrad = ctx.createRadialGradient(w * 0.5, h * 0.52, w * 0.14, w * 0.5, h * 0.52, w * 0.48)
  bodyGrad.addColorStop(0, shade(42))
  bodyGrad.addColorStop(0.68, shade(32))
  bodyGrad.addColorStop(0.86, shade(68)) // subcutaneous chest fat
  bodyGrad.addColorStop(0.95, shade(14))
  bodyGrad.addColorStop(1, shade(6))
  ctx.fillStyle = bodyGrad
  ctx.beginPath()
  ctx.ellipse(w * 0.5, h * 0.52, w * 0.45, h * 0.39, 0, 0, Math.PI * 2)
  ctx.fill()

  // Dark air-filled bilateral lungs
  ctx.fillStyle = shade(10)
  ctx.beginPath()
  ctx.ellipse(w * 0.26, h * 0.55, w * 0.15, h * 0.24, 0.18, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.ellipse(w * 0.76, h * 0.54, w * 0.14, h * 0.25, -0.18, 0, Math.PI * 2)
  ctx.fill()

  // Posterior thoracic spine & spinal canal
  ctx.fillStyle = shade(54)
  ctx.beginPath()
  ctx.ellipse(w * 0.52, h * 0.81, w * 0.055, h * 0.048, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = shade(118)
  ctx.beginPath()
  ctx.arc(w * 0.52, h * 0.84, w * 0.017, 0, Math.PI * 2)
  ctx.fill()

  // Descending thoracic aorta (bright circular vessel anterior-left of spine)
  ctx.fillStyle = shade(185)
  ctx.beginPath()
  ctx.arc(w * 0.59, h * 0.72, w * 0.025, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = shade(50)
  ctx.lineWidth = 2
  ctx.stroke()
}

function renderSaxFamilyScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  args: {
    cmrCase: CmrCase
    type: SeriesType
    sliceIndex: number
    phase: number
    systole: number
    colorLut: ColorLut
    showColorOverlay: boolean
    lgeAlgo: LgeAlgorithm
    shade: (g: number) => string
  }
) {
  const { cmrCase, type, sliceIndex, phase, systole, colorLut, showColorOverlay, lgeAlgo, shade } = args
  drawThoracicBackground(ctx, w, h, shade)

  const clampedSlice = Math.max(0, Math.min(cmrCase.saxContours.length - 1, sliceIndex))
  const slicePair = cmrCase.saxContours[clampedSlice]
  const currentContours = interpolatePhaseContours(
    slicePair.ed,
    slicePair.es,
    type === 'SAX_CINE' || type === 'PERFUSION' ? phase : 0,
    cmrCase.esPhase,
    cmrCase.phaseCount
  )

  // Compute centroid & average radii of LV contours for rich shading & overlays
  const avgPt = (pts: Point2D[]) => ({
    x: (pts.reduce((a, p) => a + p.x, 0) / Math.max(1, pts.length)) * w,
    y: (pts.reduce((a, p) => a + p.y, 0) / Math.max(1, pts.length)) * h,
  })
  const lvCenter = avgPt(currentContours.lvEndo)
  const avgEndoR =
    currentContours.lvEndo.reduce((acc, p) => acc + Math.hypot(p.x * w - lvCenter.x, p.y * h - lvCenter.y), 0) /
    Math.max(1, currentContours.lvEndo.length)
  const avgEpiR =
    currentContours.lvEpi.reduce((acc, p) => acc + Math.hypot(p.x * w - lvCenter.x, p.y * h - lvCenter.y), 0) /
    Math.max(1, currentContours.lvEpi.length)

  // Pericardial bright fat halo
  ctx.save()
  ctx.beginPath()
  currentContours.lvEpi.forEach((p, idx) => {
    const dx = p.x * w - lvCenter.x
    const dy = p.y * h - lvCenter.y
    const x = lvCenter.x + dx * 1.13
    const y = lvCenter.y + dy * 1.13
    if (idx === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.closePath()
  ctx.fillStyle = shade(type === 'LGE' ? 46 : 82)
  ctx.fill()
  ctx.restore()

  // RV Blood Pool (crescent)
  const rvBloodTone =
    type === 'LGE'
      ? 145
      : type === 'PERFUSION'
        ? phase < 4
          ? 28
          : phase < 10
            ? 235
            : 120
        : type === 'T2_STAR'
          ? 150
          : 205
  strokeClosedContour(ctx, currentContours.rvEndo, w, h, shade(rvBloodTone), 3, 1)

  // Subtle RV trabeculations
  ctx.save()
  ctx.globalAlpha = 0.25
  ctx.strokeStyle = shade(48)
  ctx.lineWidth = 2
  const rvCenter = avgPt(currentContours.rvEndo)
  ctx.beginPath()
  ctx.arc(rvCenter.x - w * 0.012, rvCenter.y + h * 0.02, w * 0.022, 0.2, 2.5)
  ctx.stroke()
  ctx.restore()

  // LV Myocardium base fill (using Epi polygon)
  const ironDark = cmrCase.anatomy.ironDarkening
  let myoGray = 84
  if (type === 'LGE') myoGray = 22 // Nulled normal myocardium in PSIR LGE!
  else if (type === 'T2_STAR') myoGray = Math.round(92 * (1 - ironDark * 0.78))
  else if (type === 'PERFUSION') {
    const perfWave = phase < 7 ? 32 : phase < 14 ? 32 + (phase - 7) * 14 : 118
    myoGray = perfWave
  } else {
    myoGray = Math.round(82 * (1 - ironDark * 0.45))
  }

  strokeClosedContour(ctx, currentContours.lvEpi, w, h, shade(myoGray), 2, 1)

  // Clip to myocardial ring (inside Epi, outside Endo) for LGE / Parametric Maps / Perfusion defects!
  ctx.save()
  ctx.beginPath()
  currentContours.lvEpi.forEach((p, idx) => {
    if (idx === 0) ctx.moveTo(p.x * w, p.y * h)
    else ctx.lineTo(p.x * w, p.y * h)
  })
  ctx.closePath()
  // Cut out endo using evenodd
  currentContours.lvEndo.forEach((p, idx) => {
    if (idx === 0) ctx.moveTo(p.x * w, p.y * h)
    else ctx.lineTo(p.x * w, p.y * h)
  })
  ctx.closePath()
  ctx.clip('evenodd')

  // Parametric Map Color Ring (T1 / T2 / T2*)
  if ((type === 'T1_MAP' || type === 'T2_MAP' || type === 'T2_STAR') && showColorOverlay) {
    const ringSegs = 60
    for (let i = 0; i < ringSegs; i++) {
      const a0 = (i / ringSegs) * Math.PI * 2
      const a1 = ((i + 1.2) / ringSegs) * Math.PI * 2
      const deg = (i / ringSegs) * 360

      let normVal = 0.48
      if (type === 'T1_MAP') {
        const baseT1 = cmrCase.tissue.nativeT1MyoMs
        let localT1 = baseT1
        if (cmrCase.anatomy.lgeAnglesDeg && isAngleInArc(deg, cmrCase.anatomy.lgeAnglesDeg)) {
          localT1 += 135
        }
        normVal = (localT1 - 650) / 700
      } else if (type === 'T2_MAP') {
        let localT2 = cmrCase.tissue.t2MyoMs
        if (cmrCase.anatomy.edemaAnglesDeg && isAngleInArc(deg, cmrCase.anatomy.edemaAnglesDeg)) {
          localT2 += 9
        }
        normVal = (localT2 - 35) / 42
      } else if (type === 'T2_STAR') {
        normVal = (cmrCase.tissue.t2StarMs - 4) / 36
      }

      const [r, g, b] = sampleColormap(colorLut, normVal)
      ctx.fillStyle = `rgba(${r},${g},${b},0.88)`
      ctx.beginPath()
      ctx.moveTo(lvCenter.x, lvCenter.y)
      ctx.arc(lvCenter.x, lvCenter.y, avgEpiR * 1.45, a0, a1)
      ctx.closePath()
      ctx.fill()
    }
  }

  // LGE Hyperenhancement (Bright white scar in PSIR + optional orange threshold overlay)
  if (type === 'LGE' && cmrCase.anatomy.lgeAnglesDeg) {
    const [degStart, degEnd] = cmrCase.anatomy.lgeAnglesDeg
    const algoSpread: Record<LgeAlgorithm, number> = {
      FWHM: 1.0,
      '2SD': 1.22,
      '3SD': 1.12,
      '5SD': 0.96,
      '6SD': 0.85,
    }
    const spread = algoSpread[lgeAlgo]
    const rad0 = (degStart * Math.PI) / 180
    const rad1 = (degEnd < degStart ? (degEnd + 360) * Math.PI : degEnd * Math.PI) / 180

    let innerR = avgEndoR
    let outerR = avgEpiR * 1.12
    if (cmrCase.anatomy.lgeLayer === 'subendo') {
      outerR = avgEndoR + (avgEpiR - avgEndoR) * (0.55 * spread)
    } else if (cmrCase.anatomy.lgeLayer === 'midwall') {
      innerR = avgEndoR + (avgEpiR - avgEndoR) * 0.25
      outerR = avgEndoR + (avgEpiR - avgEndoR) * Math.min(0.92, 0.72 * spread)
    } else if (cmrCase.anatomy.lgeLayer === 'subepi') {
      innerR = avgEndoR + (avgEpiR - avgEndoR) * Math.max(0.28, 0.45 / spread)
      outerR = avgEpiR * 1.18
    }

    // Native bright PSIR scar intensity
    ctx.beginPath()
    ctx.arc(lvCenter.x, lvCenter.y, outerR, rad0, rad1)
    ctx.arc(lvCenter.x, lvCenter.y, innerR, rad1, rad0, true)
    ctx.closePath()
    ctx.fillStyle = shade(232)
    ctx.fill()

    // Quantified LGE threshold mask overlay
    if (showColorOverlay) {
      ctx.fillStyle = 'rgba(249, 115, 22, 0.68)'
      ctx.fill()
    }
  }

  // Perfusion Ischemic Hypoperfusion Defect (dark subendocardial arc during contrast arrival)
  if (type === 'PERFUSION' && cmrCase.anatomy.lgeAnglesDeg && phase >= 8 && phase <= 20) {
    const [degStart, degEnd] = cmrCase.anatomy.lgeAnglesDeg
    const rad0 = (degStart * Math.PI) / 180
    const rad1 = (degEnd < degStart ? (degEnd + 360) * Math.PI : degEnd * Math.PI) / 180
    ctx.beginPath()
    ctx.arc(lvCenter.x, lvCenter.y, avgEndoR + (avgEpiR - avgEndoR) * 0.65, rad0, rad1)
    ctx.arc(lvCenter.x, lvCenter.y, avgEndoR * 0.95, rad1, rad0, true)
    ctx.closePath()
    ctx.fillStyle = shade(18)
    ctx.fill()
  }

  ctx.restore()

  // LV Blood Pool (bright SSFP or contrast bolus)
  const lvBloodTone =
    type === 'LGE'
      ? 156
      : type === 'PERFUSION'
        ? phase < 6
          ? 24
          : phase < 13
            ? 245
            : 145
        : type === 'T1_MAP' || type === 'T2_MAP'
          ? 168
          : 222
  strokeClosedContour(ctx, currentContours.lvEndo, w, h, shade(lvBloodTone), 1.5, 1)

  // Papillary muscles inside LV blood pool (anterolateral & posteromedial)
  const papScale = 1 - systole * 0.25
  ctx.fillStyle = shade(type === 'LGE' ? 26 : 86)
  ctx.beginPath()
  ctx.ellipse(
    lvCenter.x + avgEndoR * 0.42,
    lvCenter.y - avgEndoR * 0.34,
    avgEndoR * 0.2 * papScale,
    avgEndoR * 0.14 * papScale,
    0.5,
    0,
    Math.PI * 2
  )
  ctx.fill()
  ctx.beginPath()
  ctx.ellipse(
    lvCenter.x + avgEndoR * 0.32,
    lvCenter.y + avgEndoR * 0.42,
    avgEndoR * 0.22 * papScale,
    avgEndoR * 0.15 * papScale,
    -0.5,
    0,
    Math.PI * 2
  )
  ctx.fill()

  // Draw calibrated colorbar for T1 / T2 / T2* maps
  if ((type === 'T1_MAP' || type === 'T2_MAP' || type === 'T2_STAR') && showColorOverlay) {
    drawColorbarLegend(ctx, w, h, colorLut, type)
  }

  // Subtle MRI Rician grain overlay for authentic medical display texture
  drawSubtleMriGrain(ctx, w, h, clampedSlice * 17 + phase)
}

function renderLaxScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cmrCase: CmrCase,
  type: 'LAX_4CH' | 'LAX_2CH' | 'LAX_3CH',
  systole: number,
  shade: (g: number) => string
) {
  drawThoracicBackground(ctx, w, h, shade)

  const cx = w * 0.5
  const cy = h * 0.5
  const lvScale = cmrCase.anatomy.lvRadiusScaleEd
  const contract = systole * (1 - cmrCase.anatomy.lvRadiusScaleEs / Math.max(0.5, lvScale)) * 0.65
  const septThick = cmrCase.anatomy.septalThicknessScale

  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(type === 'LAX_4CH' ? -0.58 : type === 'LAX_2CH' ? -0.42 : -0.5)

  // Outer cardiac silhouette (Myocardium)
  const lvLen = h * 0.23 * lvScale * (1 - contract * 0.24)
  const lvRad = w * 0.085 * lvScale * (1 - contract * 0.36)
  const wallT = w * 0.022 * Math.max(0.8, (septThick + 1) / 2)

  // Left Ventricle Epi
  ctx.fillStyle = shade(78)
  ctx.beginPath()
  ctx.ellipse(w * 0.055, -h * 0.07, lvRad + wallT, lvLen + wallT, 0, 0, Math.PI * 2)
  ctx.fill()

  // Left Ventricle Blood Pool
  ctx.fillStyle = shade(222)
  ctx.beginPath()
  ctx.ellipse(w * 0.055, -h * 0.06, lvRad, lvLen * 0.92, 0, 0, Math.PI * 2)
  ctx.fill()

  // Left Atrium (fills during systole!)
  const laScale = 1 + systole * 0.14
  ctx.fillStyle = shade(210)
  ctx.beginPath()
  ctx.ellipse(w * 0.05, h * 0.17, w * 0.075 * laScale, h * 0.072 * laScale, 0, 0, Math.PI * 2)
  ctx.fill()

  // Mitral valve leaflets (open in diastole, closed in systole)
  ctx.strokeStyle = shade(40)
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(w * 0.055 - lvRad * 0.78, h * 0.11)
  ctx.lineTo(w * 0.055 - lvRad * (0.1 + (1 - systole) * 0.35), h * (0.11 - (1 - systole) * 0.06))
  ctx.moveTo(w * 0.055 + lvRad * 0.78, h * 0.11)
  ctx.lineTo(w * 0.055 + lvRad * (0.1 + (1 - systole) * 0.35), h * (0.11 - (1 - systole) * 0.06))
  ctx.stroke()

  if (type === 'LAX_4CH') {
    const rvScale = cmrCase.anatomy.rvScaleEd
    const rvW = w * 0.075 * rvScale * (1 - systole * 0.25)
    // Right Ventricle
    ctx.fillStyle = shade(72)
    ctx.beginPath()
    ctx.ellipse(-w * 0.085, -h * 0.06, rvW + w * 0.012, lvLen * 0.92, 0.1, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = shade(208)
    ctx.beginPath()
    ctx.ellipse(-w * 0.088, -h * 0.055, rvW, lvLen * 0.84, 0.1, 0, Math.PI * 2)
    ctx.fill()

    // Thickened interventricular septum highlight if HCM
    if (septThick > 1.4) {
      ctx.fillStyle = shade(84)
      ctx.beginPath()
      ctx.ellipse(-w * 0.01, -h * 0.05, w * 0.032, lvLen * 0.82, 0, 0, Math.PI * 2)
      ctx.fill()
    }

    // Right Atrium
    ctx.fillStyle = shade(200)
    ctx.beginPath()
    ctx.ellipse(-w * 0.082, h * 0.165, w * 0.068 * rvScale * laScale, h * 0.07 * laScale, 0, 0, Math.PI * 2)
    ctx.fill()

    // Interatrial Septum — draw ASD gap if present
    ctx.strokeStyle = shade(66)
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(-w * 0.018, h * 0.11)
    if (cmrCase.anatomy.asdDefect) {
      ctx.lineTo(-w * 0.018, h * 0.145)
      ctx.moveTo(-w * 0.018, h * 0.195)
      ctx.lineTo(-w * 0.018, h * 0.23)
    } else {
      ctx.lineTo(-w * 0.018, h * 0.23)
    }
    ctx.stroke()
  }

  if (type === 'LAX_3CH') {
    // Ascending Aorta / LVOT outflow tract
    ctx.fillStyle = shade(216)
    ctx.beginPath()
    ctx.moveTo(-w * 0.01, h * 0.04)
    ctx.quadraticCurveTo(-w * 0.06, h * 0.14, -w * 0.12, h * 0.27)
    ctx.lineTo(-w * 0.03, h * 0.3)
    ctx.quadraticCurveTo(w * 0.01, h * 0.16, w * 0.04, h * 0.06)
    ctx.closePath()
    ctx.fill()

    // Diastolic Aortic Regurgitant Soft Dephasing Jet inside LVOT (bSSFP signal void)
    if (cmrCase.anatomy.aorticRegurgJet && systole < 0.35) {
      const jetGrad = ctx.createLinearGradient(-w * 0.015, h * 0.08, w * 0.055, -h * 0.06)
      jetGrad.addColorStop(0, 'rgba(15, 23, 42, 0.78)')
      jetGrad.addColorStop(0.6, 'rgba(15, 23, 42, 0.42)')
      jetGrad.addColorStop(1, 'rgba(15, 23, 42, 0)')
      ctx.fillStyle = jetGrad
      ctx.beginPath()
      ctx.moveTo(-w * 0.015, h * 0.08)
      ctx.quadraticCurveTo(w * 0.035, 0, w * 0.062, -h * 0.055)
      ctx.lineTo(w * 0.025, -h * 0.065)
      ctx.quadraticCurveTo(w * 0.005, -h * 0.01, -w * 0.015, h * 0.08)
      ctx.closePath()
      ctx.fill()
    }
  }

  ctx.restore()
  drawSubtleMriGrain(ctx, w, h, Math.round(systole * 30))
}

function renderFlow2DScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cmrCase: CmrCase,
  type: 'FLOW_AO' | 'FLOW_MPA',
  phase: number,
  antiAliasingEnabled: boolean,
  shade: (g: number) => string
) {
  const halfW = w / 2
  const vessel = type === 'FLOW_AO' ? cmrCase.flow.aorta : cmrCase.flow.mpa
  const vel = vessel.velocityCurveCmS[phase % vessel.velocityCurveCmS.length] ?? 0
  const normVel = Math.max(-1, Math.min(1, vel / vessel.vencCmS))
  const isAliased = vessel.hasAliasing && !antiAliasingEnabled && Math.abs(vel) > vessel.vencCmS

  // LEFT HALF: Magnitude Image
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, halfW - 1, h)
  ctx.clip()
  ctx.fillStyle = shade(18)
  ctx.fillRect(0, 0, halfW, h)

  // Great vessels in axial magnitude view
  const magCx = halfW * 0.5
  const magCy = h * 0.5
  const rVessel = Math.min(halfW, h) * 0.17

  // Soft anatomical mediastinal background
  const medGrad = ctx.createRadialGradient(magCx, magCy, rVessel * 0.6, magCx, magCy, halfW * 0.55)
  medGrad.addColorStop(0, shade(70))
  medGrad.addColorStop(0.65, shade(36))
  medGrad.addColorStop(1, shade(10))
  ctx.fillStyle = medGrad
  ctx.fillRect(0, 0, halfW, h)

  // Target Vessel Lumen (brighter during peak flow inflow enhancement)
  ctx.fillStyle = shade(155 + Math.abs(normVel) * 75)
  ctx.beginPath()
  ctx.arc(magCx, magCy, rVessel, 0, Math.PI * 2)
  ctx.fill()

  // Vessel Contour
  ctx.strokeStyle = type === 'FLOW_AO' ? '#14b8a6' : '#f43f5e'
  ctx.lineWidth = 2.2
  ctx.stroke()

  // Clean pill below top DICOM HUD
  ctx.fillStyle = 'rgba(9, 11, 14, 0.78)'
  ctx.fillRect(12, 66, 84, 19)
  ctx.fillStyle = '#cbd5e1'
  ctx.font = '600 10px JetBrains Mono, monospace'
  ctx.fillText('MAGNITUDE', 19, 79)
  ctx.restore()

  // RIGHT HALF: Phase Velocity Map (Mid-gray = 0 cm/s, Bright White = +VENC, Dark Black = -VENC)
  ctx.save()
  ctx.beginPath()
  ctx.rect(halfW + 1, 0, halfW, h)
  ctx.clip()

  // Neutral static tissue = mid-gray (128)
  ctx.fillStyle = '#7c828d'
  ctx.fillRect(halfW, 0, halfW, h)

  const phCx = halfW + halfW * 0.5
  const phCy = h * 0.5
  ctx.fillStyle = '#80848c'
  ctx.beginPath()
  ctx.arc(phCx, phCy, halfW * 0.44, 0, Math.PI * 2)
  ctx.fill()

  // Vessel Phase Velocity profile (parabolic laminar profile)
  const vesselTone = Math.round(128 + normVel * 124)
  const vGrad = ctx.createRadialGradient(phCx, phCy, rVessel * 0.1, phCx, phCy, rVessel)
  if (isAliased) {
    // Classic VENC aliasing wrap-around: center wraps to opposite dark polarity!
    vGrad.addColorStop(0, 'rgb(18, 22, 28)')
    vGrad.addColorStop(0.45, 'rgb(30, 35, 42)')
    vGrad.addColorStop(0.55, 'rgb(245, 248, 255)')
    vGrad.addColorStop(1, 'rgb(155, 160, 168)')
  } else {
    vGrad.addColorStop(0, `rgb(${vesselTone},${vesselTone},${vesselTone})`)
    vGrad.addColorStop(0.75, `rgb(${Math.round((vesselTone + 128) / 2)},${Math.round((vesselTone + 128) / 2)},${Math.round((vesselTone + 128) / 2)})`)
    vGrad.addColorStop(1, 'rgb(128,128,128)')
  }
  ctx.fillStyle = vGrad
  ctx.beginPath()
  ctx.arc(phCx, phCy, rVessel, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = type === 'FLOW_AO' ? '#14b8a6' : '#f43f5e'
  ctx.lineWidth = 2.2
  ctx.stroke()

  // Aliasing alert tag centered under vessel on phase image
  if (isAliased) {
    ctx.fillStyle = 'rgba(220, 38, 38, 0.92)'
    ctx.fillRect(phCx - 78, phCy + rVessel + 16, 156, 20)
    ctx.fillStyle = '#ffffff'
    ctx.font = '600 9.5px JetBrains Mono, monospace'
    ctx.fillText('VENC ALIASING DETECTED', phCx - 70, phCy + rVessel + 30)
  }

  // Clean pill below top DICOM HUD
  ctx.fillStyle = 'rgba(9, 11, 14, 0.82)'
  ctx.fillRect(halfW + 12, 66, 148, 19)
  ctx.fillStyle = '#e2e8f0'
  ctx.font = '600 10px JetBrains Mono, monospace'
  ctx.fillText(`PHASE • VENC ${vessel.vencCmS} cm/s`, halfW + 19, 79)
  ctx.restore()

  // Center splitter
  ctx.strokeStyle = 'rgba(148,163,184,0.35)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(halfW, 0)
  ctx.lineTo(halfW, h)
  ctx.stroke()
}

function drawColorbarLegend(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  lut: ColorLut,
  type: SeriesType
) {
  const barW = 10
  const barH = Math.min(140, h * 0.34)
  const x = w - 26
  const y = h * 0.5 - barH / 2

  for (let i = 0; i < barH; i++) {
    const t = 1 - i / barH
    const [r, g, b] = sampleColormap(lut, t)
    ctx.fillStyle = `rgb(${r},${g},${b})`
    ctx.fillRect(x, y + i, barW, 1.5)
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.4)'
  ctx.lineWidth = 1
  ctx.strokeRect(x, y, barW, barH)

  ctx.fillStyle = '#cbd5e1'
  ctx.font = '500 9px JetBrains Mono, monospace'
  ctx.textAlign = 'right'
  const topLabel = type === 'T1_MAP' ? '1350 ms' : type === 'T2_MAP' ? '75 ms' : '40 ms'
  const botLabel = type === 'T1_MAP' ? '650 ms' : type === 'T2_MAP' ? '35 ms' : '4 ms'
  ctx.fillText(topLabel, x - 4, y + 6)
  ctx.fillText(botLabel, x - 4, y + barH)
  ctx.textAlign = 'left'
}

function drawSubtleMriGrain(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number) {
  ctx.save()
  ctx.fillStyle = 'rgba(255,255,255,0.025)'
  let s = (seed + 13) * 9301 + 49297
  for (let i = 0; i < 240; i++) {
    s = (s * 9301 + 49297) % 233280
    const rx = (s / 233280) * w
    s = (s * 9301 + 49297) % 233280
    const ry = (s / 233280) * h
    ctx.fillRect(rx, ry, 1.5, 1.5)
  }
  ctx.restore()
}

function isAngleInArc(deg: number, arc: [number, number]): boolean {
  const [start, end] = arc
  if (start <= end) return deg >= start && deg <= end
  return deg >= start || deg <= end
}
