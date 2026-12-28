import dicomParser from 'dicom-parser'
import type {
  CmrCase,
  DicomSeries,
  ParsedDicomImage,
  Point2D,
  SeriesType,
  SlicePhaseContours,
} from '../types/cmr'
import { SYNTHETIC_CMR_CASES, makeCircleContour } from './syntheticCases'

/** Classify a DICOM Series Description / Protocol Name into a standard CMR SeriesType */
export function classifyCmrSeries(desc: string): SeriesType {
  const s = desc.toLowerCase()
  if (s.includes('4ch') || s.includes('4-ch') || s.includes('four')) return 'LAX_4CH'
  if (s.includes('2ch') || s.includes('2-ch') || s.includes('two') || s.includes('vla')) return 'LAX_2CH'
  if (s.includes('3ch') || s.includes('3-ch') || s.includes('lvot') || s.includes('three')) return 'LAX_3CH'
  if (s.includes('psir') || s.includes('lge') || s.includes('late') || s.includes('de_') || s.includes('viab')) return 'LGE'
  if (s.includes('t2*') || s.includes('t2star') || s.includes('iron') || s.includes('mge')) return 'T2_STAR'
  if (s.includes('t1') || s.includes('molli') || s.includes('shmolli') || s.includes('ecv')) return 'T1_MAP'
  if (s.includes('t2')) return 'T2_MAP'
  if (s.includes('flow') || s.includes('pc_') || s.includes('venc') || s.includes('phase')) {
    if (s.includes('mpa') || s.includes('pulm') || s.includes('pa')) return 'FLOW_MPA'
    return 'FLOW_AO'
  }
  if (s.includes('perf') || s.includes('stress')) return 'PERFUSION'
  return 'SAX_CINE'
}

function safeString(dataSet: dicomParser.DataSet, tag: string, fallback = ''): string {
  try {
    return dataSet.string(tag)?.trim() || fallback
  } catch {
    return fallback
  }
}

function safeFloat(dataSet: dicomParser.DataSet, tag: string, fallback: number): number {
  try {
    const val = dataSet.floatString(tag)
    return typeof val === 'number' && !Number.isNaN(val) ? val : fallback
  } catch {
    return fallback
  }
}

function safeInt(dataSet: dicomParser.DataSet, tag: string, fallback: number): number {
  try {
    const val = dataSet.intString(tag)
    return typeof val === 'number' && !Number.isNaN(val) ? val : fallback
  } catch {
    return fallback
  }
}

/**
 * Parse a list of browser File objects (.dcm) 100% locally in memory and assemble a playable CmrCase!
 */
export async function loadDicomFilesToCase(files: File[]): Promise<{ cmrCase: CmrCase; parsedCount: number; skippedCount: number }> {
  interface RawEntry {
    seriesUid: string
    seriesDesc: string
    protocol: string
    image: ParsedDicomImage
    patientName: string
    patientId: string
    patientSex: 'M' | 'F'
    patientAge: number
    studyDate: string
    institution: string
    scanner: string
    fieldStrength: 1.5 | 3.0
    heartRate: number
  }

  const entries: RawEntry[] = []
  let skippedCount = 0

  for (const file of files) {
    try {
      const buffer = await file.arrayBuffer()
      const byteArray = new Uint8Array(buffer)
      const dataSet = dicomParser.parseDicom(byteArray)

      const pixelElement = dataSet.elements.x7fe00010
      if (!pixelElement) {
        skippedCount++
        continue
      }

      const rows = dataSet.uint16('x00280010') ?? 256
      const columns = dataSet.uint16('x00280011') ?? 256
      const bitsAllocated = dataSet.uint16('x00280100') ?? 16
      const pixelRep = dataSet.uint16('x00280103') ?? 0
      const rescaleSlope = safeFloat(dataSet, 'x00281053', 1)
      const rescaleIntercept = safeFloat(dataSet, 'x00281052', 0)

      const numPixels = rows * columns
      const pixelData = new Float32Array(numPixels)
      let minPixel = Infinity
      let maxPixel = -Infinity

      const view = new DataView(buffer, pixelElement.dataOffset, Math.min(pixelElement.length, buffer.byteLength - pixelElement.dataOffset))

      if (bitsAllocated === 16) {
        const count = Math.min(numPixels, Math.floor(view.byteLength / 2))
        for (let i = 0; i < count; i++) {
          const raw = pixelRep === 1 ? view.getInt16(i * 2, true) : view.getUint16(i * 2, true)
          const val = raw * rescaleSlope + rescaleIntercept
          pixelData[i] = val
          if (val < minPixel) minPixel = val
          if (val > maxPixel) maxPixel = val
        }
      } else {
        const count = Math.min(numPixels, view.byteLength)
        for (let i = 0; i < count; i++) {
          const raw = view.getUint8(i)
          const val = raw * rescaleSlope + rescaleIntercept
          pixelData[i] = val
          if (val < minPixel) minPixel = val
          if (val > maxPixel) maxPixel = val
        }
      }

      if (!Number.isFinite(minPixel) || !Number.isFinite(maxPixel) || maxPixel <= minPixel) {
        minPixel = 0
        maxPixel = 1000
      }

      const defaultWW = Math.max(1, maxPixel - minPixel)
      const defaultWC = minPixel + defaultWW / 2
      const windowCenter = safeFloat(dataSet, 'x00281050', defaultWC)
      const windowWidth = Math.max(1, safeFloat(dataSet, 'x00281051', defaultWW))

      const spacingStr = safeString(dataSet, 'x00280030', '1.4\\1.4')
      const spacingParts = spacingStr.split('\\').map(Number)
      const pixelSpacingMm: [number, number] = [
        Number.isFinite(spacingParts[0]) && spacingParts[0] > 0 ? spacingParts[0] : 1.4,
        Number.isFinite(spacingParts[1]) && spacingParts[1] > 0 ? spacingParts[1] : 1.4,
      ]

      const sliceThicknessMm = safeFloat(dataSet, 'x00180050', 8)
      const sliceLocation = safeFloat(dataSet, 'x00201041', entries.length)
      const triggerTime = safeFloat(dataSet, 'x00181060', 0)
      const instanceNumber = safeInt(dataSet, 'x00200013', entries.length + 1)

      const rawAge = safeString(dataSet, 'x00101010', '045Y')
      const parsedAge = parseInt(rawAge.replace(/\D/g, ''), 10) || 45
      const rawSex = safeString(dataSet, 'x00100040', 'M').toUpperCase()
      const fieldVal = safeFloat(dataSet, 'x00180087', 1.5)

      entries.push({
        seriesUid: safeString(dataSet, 'x0020000e', 'series-1'),
        seriesDesc: safeString(dataSet, 'x0008103e', file.name.replace(/\.dcm$/i, '')),
        protocol: safeString(dataSet, 'x00181030', 'DICOM CMR'),
        patientName: safeString(dataSet, 'x00100010', 'DICOM Patient').replace(/\^/g, ' ').trim(),
        patientId: safeString(dataSet, 'x00100020', 'DCM-LOCAL'),
        patientSex: rawSex.startsWith('F') ? 'F' : 'M',
        patientAge: parsedAge,
        studyDate: formatDicomDate(safeString(dataSet, 'x00080020', '20261227')),
        institution: safeString(dataSet, 'x00080080', 'Local DICOM Import'),
        scanner: safeString(dataSet, 'x00081090', 'MRI Scanner'),
        fieldStrength: fieldVal >= 2.5 ? 3.0 : 1.5,
        heartRate: safeInt(dataSet, 'x00181088', 68),
        image: {
          id: `${file.name}-${instanceNumber}`,
          instanceNumber,
          sliceLocation,
          triggerTime,
          rows,
          columns,
          pixelSpacingMm,
          sliceThicknessMm,
          windowCenter,
          windowWidth,
          rescaleSlope,
          rescaleIntercept,
          pixelData,
          minPixel,
          maxPixel,
        },
      })
    } catch {
      skippedCount++
    }
  }

  if (entries.length === 0) {
    throw new Error('NO_VALID_DICOM')
  }

  // Group by SeriesInstanceUID
  const grouped = new Map<string, RawEntry[]>()
  for (const e of entries) {
    const arr = grouped.get(e.seriesUid) ?? []
    arr.push(e)
    grouped.set(e.seriesUid, arr)
  }

  const seriesList: DicomSeries[] = []
  let idx = 0
  for (const [uid, items] of grouped.entries()) {
    items.sort((a, b) => a.image.sliceLocation - b.image.sliceLocation || a.image.triggerTime - b.image.triggerTime || a.image.instanceNumber - b.image.instanceNumber)
    const first = items[0]
    const uniqueLocations = new Set(items.map((x) => Math.round(x.image.sliceLocation * 10)))
    const uniqueTriggers = new Set(items.map((x) => Math.round(x.image.triggerTime)))
    const sliceCount = Math.max(1, uniqueLocations.size)
    const phaseCount = Math.max(1, Math.min(items.length, uniqueTriggers.size > 1 ? uniqueTriggers.size : Math.ceil(items.length / sliceCount)))

    seriesList.push({
      id: `dcm-${idx++}-${uid.slice(-6)}`,
      type: classifyCmrSeries(`${first.seriesDesc} ${first.protocol}`),
      title: first.seriesDesc || `Series ${idx}`,
      protocol: first.protocol,
      sliceCount: items.length,
      phaseCount,
      sliceThicknessMm: first.image.sliceThicknessMm,
      sliceGapMm: 2,
      fovMm: Math.round(first.image.columns * first.image.pixelSpacingMm[0]),
      isRealDicom: true,
      dicomImages: items.map((x) => x.image),
    })
  }

  const first = entries[0]
  const baseTemplate = SYNTHETIC_CMR_CASES[0]
  const saxSlicesCount = Math.min(10, Math.max(1, seriesList[0].sliceCount))
  const saxContours: SlicePhaseContours[] = Array.from({ length: saxSlicesCount }, (_, i) => {
    const img = seriesList[0].dicomImages?.[i]
    if (img) {
      const detected = autoDetectContoursFromDicom(img)
      return { ed: detected.ed, es: detected.es }
    }
    return baseTemplate.saxContours[Math.min(i, baseTemplate.saxContours.length - 1)]
  })

  const cmrCase: CmrCase = {
    ...baseTemplate,
    id: `custom-dicom-${Date.now()}`,
    code: 'LOCAL-DCM',
    labelId: `DICOM Lokal: ${first.patientName} (${entries.length} citra)`,
    labelEn: `Local DICOM: ${first.patientName} (${entries.length} images)`,
    shortTag: 'DICOM',
    pathologyCategory: 'custom_dicom',
    isCustomDicom: true,
    patient: {
      ...baseTemplate.patient,
      id: first.patientId,
      name: first.patientName,
      age: first.patientAge,
      sex: first.patientSex,
      heartRate: first.heartRate,
      fieldStrength: first.fieldStrength,
      studyDate: first.studyDate,
      institution: first.institution,
      scanner: first.scanner,
      indicationId: `Studi DICOM lokal (${seriesList.length} seri, ${entries.length} frame) — 100% diproses di browser`,
      indicationEn: `Local DICOM study (${seriesList.length} series, ${entries.length} frames) — 100% browser processed`,
    },
    series: seriesList,
    saxContours,
  }

  return { cmrCase, parsedCount: entries.length, skippedCount }
}

function formatDicomDate(d: string): string {
  if (/^\d{8}$/.test(d)) {
    return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`
  }
  return d || '2026-12-27'
}

/**
 * Lightweight client-side radial intensity gradient auto-contouring on real DICOM pixel buffers.
 * Finds bright blood pool centroid near image center, tracks endo boundary (steepest drop),
 * and estimates epicardial wall boundary + adjacent RV crescent.
 */
export function autoDetectContoursFromDicom(img: ParsedDicomImage): SlicePhaseContours {
  const { rows, columns, pixelData, minPixel, maxPixel } = img
  const range = Math.max(1, maxPixel - minPixel)

  // Search central 35% ROI for brightest blood-pool weighted centroid
  const x0 = Math.floor(columns * 0.34)
  const x1 = Math.floor(columns * 0.66)
  const y0 = Math.floor(rows * 0.34)
  const y1 = Math.floor(rows * 0.66)

  let sumW = 0
  let sumX = 0
  let sumY = 0
  const threshold = minPixel + range * 0.52

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const val = pixelData[y * columns + x]
      if (val > threshold) {
        const w = val - threshold
        sumW += w
        sumX += x * w
        sumY += y * w
      }
    }
  }

  const cx = sumW > 0 ? sumX / sumW / columns : 0.52
  const cy = sumW > 0 ? sumY / sumW / rows : 0.52

  // Cast 16 radial rays from centroid to find steepest negative gradient (blood -> myocardium)
  const lvEndoEd: Point2D[] = []
  const lvEpiEd: Point2D[] = []
  const lvEndoEs: Point2D[] = []
  const lvEpiEs: Point2D[] = []

  const rayCount = 16
  for (let i = 0; i < rayCount; i++) {
    const theta = (i / rayCount) * Math.PI * 2
    const cos = Math.cos(theta)
    const sin = Math.sin(theta)

    let bestR = 0.085
    let bestDrop = -Infinity
    for (let step = 4; step <= 26; step++) {
      const rNorm = step * 0.0065
      const px1 = Math.round((cx + cos * rNorm) * columns)
      const py1 = Math.round((cy + sin * rNorm) * rows)
      const px2 = Math.round((cx + cos * (rNorm + 0.012)) * columns)
      const py2 = Math.round((cy + sin * (rNorm + 0.012)) * rows)
      if (px1 < 1 || px2 < 1 || py1 < 1 || py2 < 1 || px1 >= columns - 1 || px2 >= columns - 1 || py1 >= rows - 1 || py2 >= rows - 1) {
        break
      }
      const drop = pixelData[py1 * columns + px1] - pixelData[py2 * columns + px2]
      if (drop > bestDrop) {
        bestDrop = drop
        bestR = Math.max(0.055, Math.min(0.135, rNorm))
      }
    }

    const wallR = bestR + 0.028
    lvEndoEd.push({ x: Number((cx + cos * bestR).toFixed(4)), y: Number((cy + sin * bestR).toFixed(4)) })
    lvEpiEd.push({ x: Number((cx + cos * wallR).toFixed(4)), y: Number((cy + sin * wallR).toFixed(4)) })
    lvEndoEs.push({ x: Number((cx + cos * bestR * 0.64).toFixed(4)), y: Number((cy + sin * bestR * 0.64).toFixed(4)) })
    lvEpiEs.push({ x: Number((cx + cos * (bestR * 0.64 + 0.036)).toFixed(4)), y: Number((cy + sin * (bestR * 0.64 + 0.036)).toFixed(4)) })
  }

  return {
    ed: {
      lvEndo: lvEndoEd,
      lvEpi: lvEpiEd,
      rvEndo: makeCircleContour(cx - 0.15, cy - 0.02, 0.08, 0.115, 16, { crescent: true }),
    },
    es: {
      lvEndo: lvEndoEs,
      lvEpi: lvEpiEs,
      rvEndo: makeCircleContour(cx - 0.14, cy - 0.02, 0.058, 0.088, 16, { crescent: true }),
    },
  }
}
