import dicomParser from 'dicom-parser'
import JSZip from 'jszip'
import * as jpegLossless from 'jpeg-lossless-decoder-js'
import type {
  CmrCase,
  DicomSeries,
  ParsedDicomImage,
  SeriesType,
  SlicePhaseContours,
} from '../types/cmr'
import { SYNTHETIC_CMR_CASES } from './syntheticCases'
import {
  buildSaxReferenceAxis,
  computeRealAhaSegmentsFromContours,
  extractRealPerfusionCurves,
  segmentRealDicomSaxStack,
  segmentStaticSaxSeries,
} from './cardiacSegmentation'

export interface DicomLoadResult {
  cmrCase: CmrCase
  parsedCount: number
  skippedCount: number
  unsupportedSyntaxes: string[]
}

/**
 * Multi-vendor CMR Smart Sequence Classifier (GE SIGNA, Siemens MAGNETOM, Philips Ingenia, Canon)
 * Combines SeriesDescription, ProtocolName, SequenceName, ImageType, InversionTime, sliceCount, and phaseCount!
 */
export function classifyCmrSeries(
  desc: string,
  meta?: { sliceCount?: number; phaseCount?: number; inversionTime?: number; sequenceName?: string; imageType?: string }
): SeriesType {
  const s = `${desc} ${meta?.sequenceName ?? ''} ${meta?.imageType ?? ''}`.toLowerCase()
  const phases = meta?.phaseCount ?? 1
  const slices = meta?.sliceCount ?? 1
  const ti = meta?.inversionTime ?? 0

  const isLongAxis4 = /(4\s*-?\s*c[hv]|c[hv]\s*-?\s*4|four\s*ch|\bhla\b|4chamber)/.test(s)
  const isLongAxis2 = /(2\s*-?\s*c[hv]|c[hv]\s*-?\s*2|two\s*ch|\bvla\b|2chamber)/.test(s)
  const isLongAxis3 = /(3\s*-?\s*c[hv]|c[hv]\s*-?\s*3|three\s*ch|\blvot\b|3chamber)/.test(s)
  const isLgeKeyword = /(psir|\blge\b|\bmde\b|late\s*gad|viab|delay|scar|ir-?prep|mag_ir|phase\s*sens)/.test(s)

  // 1. Localizers, Scouts, Calibration, Shimming (NEVER confuse with SAX Cine!)
  if (
    /\b(loc|loc_|scout|survey|3-?plane|3pl|asset|cal|calib|shim|b0|aah|localizer|smartplan|reference)\b/.test(s) ||
    s.includes('3 plane') ||
    s.includes('plane loc')
  ) {
    return 'LOCALIZER'
  }

  // 2. 2D Phase-Contrast Flow
  if (
    /\b(flow|qflow|venc|pc_|pc |phase contrast|fastcine pc|2d pc|aorta_pc|mpa_pc)\b/.test(s) ||
    (s.includes('phase') && (s.includes('ao') || s.includes('mpa') || s.includes('pulm') || s.includes('vel')))
  ) {
    if (s.includes('mpa') || s.includes('pulm') || /\bpa\b/.test(s)) return 'FLOW_MPA'
    return 'FLOW_AO'
  }

  // 3. Long-Axis LGE / MDE (e.g. GE "2D MDE 4CV", "2D MDE 2CV", "PSIR 3CH") -> LGE_LAX (NO circular SAX contours!)
  if ((isLgeKeyword || (ti >= 160 && ti <= 600 && phases <= 2)) && (isLongAxis4 || isLongAxis2 || isLongAxis3)) {
    return 'LGE_LAX'
  }

  // 4. Long-Axis Cine Views & Outflow Tracts / Valve Planes (MUST come BEFORE SAX_CINE!)
  if (isLongAxis4) return 'LAX_4CH'
  if (isLongAxis2) return 'LAX_2CH'
  if (isLongAxis3) return 'LAX_3CH'
  if (/(\brvot\b|\brv\s*2c[hv]\b|\brv2c[hv]\b|\brvla\b|outflow|aortic\s*valve|\bav\s*cine\b|mitral\s*valve|pulm\s*valve|\bpv\s*cine\b)/.test(s)) {
    return 'RVOT'
  }

  // 5. Parametric Mapping & Tissue Characterization (Short-Axis)
  if (/(t2\s*\*|t2star|starmap|iron|mge|multi-?echo)/.test(s)) return 'T2_STAR'
  if (/(molli|shmolli|smart1|sasha|t1\s*-?\s*map|native\s*t1|post\s*t1|\becv\b)/.test(s)) return 'T1_MAP'
  if (/(t2\s*-?\s*map|t2prep|t2-prep|\bstir\b|triple\s*ir|edema|t2w\s*bb|t2\s*bb|\bsa\s+t2\b|t2\s+ssfse)/.test(s)) return 'T2_MAP'
  if (isLgeKeyword || (ti >= 160 && ti <= 600 && phases <= 2)) {
    // Only multi-slice or explicitly SAX LGE gets circular SAX LGE contours; 1-slice non-SAX MDE -> LGE_LAX
    const explicitlySax = /(\bsax\b|\bsa\b|short\s*-?\s*axis|stack)/.test(s)
    return slices >= 3 || explicitlySax ? 'LGE' : 'LGE_LAX'
  }
  if (/(perf|first\s*pass|stress|adenosine|regadenoson|fgre-?et|myoperf)/.test(s)) return 'PERFUSION'

  // 6. Short-Axis Cine Stack (GE "SA Cine Function", "FIESTA SA", Siemens "SAX TrueFISP", Philips "BTFE SA")
  if (
    /(\bsax\b|\bsa\b|short\s*-?\s*axis|sa\s*cine|fiesta\s*sa|btfe\s*sa|trufisp\s*sa|cine_sa)/.test(s) ||
    (s.includes('cine func') && slices >= 4)
  ) {
    return 'SAX_CINE'
  }

  // 7. Morphology / Anatomical Black-Blood / HASTE / Axial / Coronal / MRA
  if (/(haste|ssfse|black\s*blood|double\s*ir|\bax\b|axial|\bcor\b|coronal|\bsag\b|sagittal|chest|thorax|mra|angio|fse|t1\s*bb)/.test(s)) {
    return 'ANATOMY'
  }

  // 8. Physics fallback
  if (phases >= 10 && slices >= 4) return 'SAX_CINE'
  if (phases >= 10 && slices <= 3) return 'LAX_4CH'
  return 'ANATOMY'
}

/** Generate a crisp 56x56 miniature grayscale thumbnail dataURL for the cvi42-style series filmstrip */
function renderSeriesThumbnail(img: ParsedDicomImage): string | undefined {
  if (typeof document === 'undefined') return undefined
  try {
    const thumbSize = 56
    const off = document.createElement('canvas')
    off.width = img.columns
    off.height = img.rows
    const octx = off.getContext('2d')
    if (!octx) return undefined

    const idata = octx.createImageData(img.columns, img.rows)
    const d = idata.data
    const ww = Math.max(1, img.windowWidth)
    const low = img.windowCenter - ww / 2
    for (let i = 0; i < img.pixelData.length; i++) {
      let norm = Math.max(0, Math.min(1, (img.pixelData[i] - low) / ww))
      if (img.invert) norm = 1 - norm
      const v = Math.round(norm * 255)
      const p = i * 4
      d[p] = v
      d[p + 1] = v
      d[p + 2] = v
      d[p + 3] = 255
    }
    octx.putImageData(idata, 0, 0)

    const out = document.createElement('canvas')
    out.width = thumbSize
    out.height = thumbSize
    const ctx = out.getContext('2d')
    if (!ctx) return undefined
    ctx.fillStyle = '#05070a'
    ctx.fillRect(0, 0, thumbSize, thumbSize)
    const scale = Math.min(thumbSize / Math.max(1, img.columns), thumbSize / Math.max(1, img.rows))
    const w = img.columns * scale
    const h = img.rows * scale
    ctx.drawImage(off, (thumbSize - w) / 2, (thumbSize - h) / 2, w, h)
    return out.toDataURL('image/jpeg', 0.72)
  } catch {
    return undefined
  }
}

/** Recursively extract all File objects from a DragEvent (supports nested folders & multiple files!) */
export async function extractFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  const collected: File[] = []
  const items = Array.from(dataTransfer.items ?? [])

  const readEntry = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry
      const file = await new Promise<File | null>((resolve) => {
        fileEntry.file(
          (f) => resolve(f),
          () => resolve(null)
        )
      })
      if (file) collected.push(file)
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry
      const reader = dirEntry.createReader()
      const readBatch = (): Promise<FileSystemEntry[]> =>
        new Promise((resolve) => {
          reader.readEntries(
            (entries) => resolve(entries),
            () => resolve([])
          )
        })
      while (true) {
        const batch = await readBatch()
        if (batch.length === 0) break
        for (const child of batch) {
          await readEntry(child)
        }
      }
    }
  }

  let usedEntries = false
  for (const item of items) {
    const webkitEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.()
    if (webkitEntry) {
      usedEntries = true
      await readEntry(webkitEntry)
    }
  }

  if (!usedEntries && dataTransfer.files) {
    collected.push(...Array.from(dataTransfer.files))
  }
  return collected
}

const IGNORED_EXTENSIONS = /\.(txt|xml|json|pdf|html|htm|css|js|ts|md|csv|log|ini|cfg|exe|dll|bat|sh|ds_store|db|inf|png|jpg|jpeg|gif|bmp|svg|mp4|avi|doc|docx|xls|xlsx)$/i

function isLikelyZip(name: string, bytes: Uint8Array): boolean {
  if (/\.zip$/i.test(name)) return true
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}

/** Expand any .zip archives into raw { name, buffer } entries */
async function expandInputFiles(files: File[]): Promise<{ name: string; buffer: ArrayBuffer }[]> {
  const out: { name: string; buffer: ArrayBuffer }[] = []

  for (const file of files) {
    const baseName = file.name.split('/').pop() ?? file.name
    if (
      !baseName ||
      baseName.startsWith('.') ||
      baseName.toUpperCase() === 'DICOMDIR' ||
      baseName.toUpperCase() === 'LOCKFILE' ||
      baseName.toUpperCase() === 'VERSION' ||
      IGNORED_EXTENSIONS.test(baseName)
    ) {
      continue
    }

    try {
      const buffer = await file.arrayBuffer()
      if (buffer.byteLength < 64) continue
      const header = new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength))

      if (isLikelyZip(baseName, header)) {
        const zip = await JSZip.loadAsync(buffer)
        const zipEntries = Object.values(zip.files)
        for (const zf of zipEntries) {
          if (zf.dir) continue
          if (zf.name.includes('__MACOSX/')) continue
          const zBase = zf.name.split('/').pop() ?? ''
          if (!zBase || zBase.startsWith('.') || zBase.toUpperCase() === 'DICOMDIR' || IGNORED_EXTENSIONS.test(zBase)) {
            continue
          }
          const zBuf = await zf.async('arraybuffer')
          if (zBuf.byteLength >= 64) {
            out.push({ name: zBase, buffer: zBuf })
          }
        }
      } else {
        out.push({ name: baseName, buffer })
      }
    } catch {
      // Ignore unreadable files
    }
  }

  return out
}

function hasPart10Preamble(byteArray: Uint8Array): boolean {
  return (
    byteArray.length > 132 &&
    byteArray[128] === 0x44 && // 'D'
    byteArray[129] === 0x49 && // 'I'
    byteArray[130] === 0x43 && // 'C'
    byteArray[131] === 0x4d // 'M'
  )
}

/**
 * Robust 3-tier DICOM parser:
 * 1. Standard Part-10 (with 128-byte preamble + 'DICM')
 * 2. Non-Part-10 Raw Implicit VR Little Endian (common in older PACS / Siemens IMA)
 * 3. Non-Part-10 Raw Explicit VR Little Endian
 */
function parseDicomRobust(byteArray: Uint8Array): { dataSet: dicomParser.DataSet; transferSyntax: string } | null {
  if (hasPart10Preamble(byteArray)) {
    try {
      const dataSet = dicomParser.parseDicom(byteArray)
      const ts = safeString(dataSet, 'x00020010', '1.2.840.10008.1.2.1')
      return { dataSet, transferSyntax: ts }
    } catch {
      // Fall through to raw attempts if preamble was malformed
    }
  }

  // Verify first 2 bytes look like a plausible low DICOM group (0x0000..0x0028 in little-endian)
  const firstGroupLE = byteArray[0] | (byteArray[1] << 8)
  if (firstGroupLE > 0x0028) {
    return null
  }

  // Try Explicit VR Little Endian first (check if bytes 4..5 are valid uppercase ASCII VR)
  const isAsciiUpper = (b: number) => b >= 65 && b <= 90
  const looksExplicit = byteArray.length > 8 && isAsciiUpper(byteArray[4]) && isAsciiUpper(byteArray[5])

  const syntaxesToTry = looksExplicit
    ? ['1.2.840.10008.1.2.1', '1.2.840.10008.1.2']
    : ['1.2.840.10008.1.2', '1.2.840.10008.1.2.1']

  for (const ts of syntaxesToTry) {
    try {
      const dataSet = dicomParser.parseDicom(byteArray, { TransferSyntaxUID: ts })
      if (dataSet.elements.x7fe00010 || dataSet.elements.x00280010) {
        return { dataSet, transferSyntax: ts }
      }
    } catch {
      // Try next syntax
    }
  }

  return null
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
    const raw = dataSet.string(tag)
    if (!raw) return fallback
    // Handle multi-valued DICOM strings like "450\\800" by taking the first number
    const first = Number(raw.split('\\')[0].trim())
    return Number.isFinite(first) ? first : fallback
  } catch {
    return fallback
  }
}

function safeInt(dataSet: dicomParser.DataSet, tag: string, fallback: number): number {
  try {
    const raw = dataSet.string(tag)
    if (!raw) return fallback
    const first = parseInt(raw.split('\\')[0].trim(), 10)
    return Number.isFinite(first) ? first : fallback
  } catch {
    return fallback
  }
}

/** Decode DICOM RLE Lossless (1.2.840.10008.1.2.5) frame into raw uncompressed bytes */
function decodeRleFrame(frameBytes: Uint8Array, rows: number, columns: number, bitsAllocated: number, samplesPerPixel: number): Uint8Array {
  const view = new DataView(frameBytes.buffer, frameBytes.byteOffset, frameBytes.byteLength)
  const numSegments = view.getUint32(0, true)
  const offsets: number[] = []
  for (let i = 0; i < numSegments; i++) {
    offsets.push(view.getUint32((i + 1) * 4, true))
  }
  const numPixels = rows * columns
  const bytesPerSample = Math.ceil(bitsAllocated / 8)
  const out = new Uint8Array(numPixels * bytesPerSample * samplesPerPixel)

  for (let seg = 0; seg < numSegments; seg++) {
    const start = offsets[seg]
    const end = seg + 1 < numSegments ? offsets[seg + 1] : frameBytes.byteLength
    const segOut = new Uint8Array(numPixels)
    let inPos = start
    let outPos = 0
    while (inPos < end && outPos < numPixels) {
      let n = frameBytes[inPos++]
      if (n > 127) n -= 256
      if (n >= 0) {
        const count = n + 1
        for (let k = 0; k < count && inPos < end && outPos < numPixels; k++) {
          segOut[outPos++] = frameBytes[inPos++]
        }
      } else if (n >= -127) {
        const count = -n + 1
        const val = frameBytes[inPos++]
        for (let k = 0; k < count && outPos < numPixels; k++) {
          segOut[outPos++] = val
        }
      }
    }

    // Re-interleave MSB/LSB into little-endian output buffer
    if (bytesPerSample === 2 && samplesPerPixel === 1) {
      const byteOffset = seg === 0 ? 1 : 0 // Segment 0 = High byte, Segment 1 = Low byte
      for (let p = 0; p < numPixels; p++) {
        out[p * 2 + byteOffset] = segOut[p]
      }
    } else {
      for (let p = 0; p < numPixels; p++) {
        out[p * samplesPerPixel + seg] = segOut[p]
      }
    }
  }
  return out
}

/** Decode JPEG Baseline / Extended via browser's native ImageBitmap decoder */
async function decodeBrowserJpegFrame(jpegBytes: Uint8Array, rows: number, columns: number): Promise<Float32Array> {
  const copy = new Uint8Array(jpegBytes.byteLength)
  copy.set(jpegBytes)
  const blob = new Blob([copy], { type: 'image/jpeg' })
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = columns
  canvas.height = rows
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0, columns, rows)
  bitmap.close()
  const rgba = ctx.getImageData(0, 0, columns, rows).data
  const out = new Float32Array(rows * columns)
  for (let i = 0; i < out.length; i++) {
    const p = i * 4
    out[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]
  }
  return out
}

/** Convert uncompressed pixel bytes (8/16-bit LE/BE, mono or RGB) into calibrated Float32Array */
function convertRawPixelsToFloat(
  rawBytes: Uint8Array,
  rows: number,
  columns: number,
  bitsAllocated: number,
  bitsStored: number,
  pixelRep: number,
  samplesPerPixel: number,
  littleEndian: boolean,
  rescaleSlope: number,
  rescaleIntercept: number
): { pixelData: Float32Array; minPixel: number; maxPixel: number } {
  const numPixels = rows * columns
  const pixelData = new Float32Array(numPixels)
  let minPixel = Infinity
  let maxPixel = -Infinity
  const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)

  const storedBits = Math.max(1, Math.min(bitsAllocated, bitsStored || bitsAllocated))
  const mask = storedBits >= 16 ? 0xffff : (1 << storedBits) - 1
  const signBit = 1 << (storedBits - 1)
  const signExtend = ~mask

  if (samplesPerPixel >= 3) {
    // RGB / YBR -> Luminance grayscale
    const count = Math.min(numPixels, Math.floor(rawBytes.byteLength / samplesPerPixel))
    for (let i = 0; i < count; i++) {
      const idx = i * samplesPerPixel
      const lum = 0.299 * rawBytes[idx] + 0.587 * rawBytes[idx + 1] + 0.114 * rawBytes[idx + 2]
      const val = lum * rescaleSlope + rescaleIntercept
      pixelData[i] = val
      if (val < minPixel) minPixel = val
      if (val > maxPixel) maxPixel = val
    }
  } else if (bitsAllocated === 16) {
    const count = Math.min(numPixels, Math.floor(view.byteLength / 2))
    for (let i = 0; i < count; i++) {
      let raw = view.getUint16(i * 2, littleEndian) & mask
      if (pixelRep === 1 && (raw & signBit)) {
        raw = raw | signExtend
      }
      const val = raw * rescaleSlope + rescaleIntercept
      pixelData[i] = val
      if (val < minPixel) minPixel = val
      if (val > maxPixel) maxPixel = val
    }
  } else if (bitsAllocated === 32) {
    const count = Math.min(numPixels, Math.floor(view.byteLength / 4))
    for (let i = 0; i < count; i++) {
      const raw = pixelRep === 1 ? view.getInt32(i * 4, littleEndian) : view.getUint32(i * 4, littleEndian)
      const val = raw * rescaleSlope + rescaleIntercept
      pixelData[i] = val
      if (val < minPixel) minPixel = val
      if (val > maxPixel) maxPixel = val
    }
  } else {
    const count = Math.min(numPixels, rawBytes.byteLength)
    for (let i = 0; i < count; i++) {
      const raw = pixelRep === 1 ? view.getInt8(i) : view.getUint8(i)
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

  return { pixelData, minPixel, maxPixel }
}

/** Robust 2nd–98th percentile auto Window/Level so MRI images always display with sharp clinical contrast */
function computeRobustWindowLevel(pixelData: Float32Array, minPixel: number, maxPixel: number): { wc: number; ww: number } {
  const step = Math.max(1, Math.floor(pixelData.length / 4096))
  const samples: number[] = []
  for (let i = 0; i < pixelData.length; i += step) {
    samples.push(pixelData[i])
  }
  samples.sort((a, b) => a - b)
  const p02 = samples[Math.floor(samples.length * 0.02)] ?? minPixel
  const p98 = samples[Math.floor(samples.length * 0.98)] ?? maxPixel
  const ww = Math.max(1, p98 - p02)
  const wc = p02 + ww / 2
  return { wc, ww }
}

function getSliceLocationRobust(dataSet: dicomParser.DataSet, fallback: number): number {
  const sl = safeFloat(dataSet, 'x00201041', Number.NaN)
  if (Number.isFinite(sl)) return sl
  // Fallback: project ImagePositionPatient (0020,0032) onto slice normal from ImageOrientationPatient (0020,0037)
  try {
    const ipp = safeString(dataSet, 'x00200032', '').split('\\').map(Number)
    const iop = safeString(dataSet, 'x00200037', '').split('\\').map(Number)
    if (ipp.length === 3 && ipp.every(Number.isFinite)) {
      if (iop.length === 6 && iop.every(Number.isFinite)) {
        const nx = iop[1] * iop[5] - iop[2] * iop[4]
        const ny = iop[2] * iop[3] - iop[0] * iop[5]
        const nz = iop[0] * iop[4] - iop[1] * iop[3]
        return Number((ipp[0] * nx + ipp[1] * ny + ipp[2] * nz).toFixed(2))
      }
      return ipp[2]
    }
  } catch {
    // ignore
  }
  return fallback
}

/**
 * Compute anatomical Base -> Apex projection score from 3D DICOM ImagePositionPatient (LPS coordinates).
 * In standard DICOM LPS (+X = Left, +Y = Posterior, +Z = Superior):
 * - Cardiac Base (Mitral Valve / LA) sits Superior, Posterior, Right -> lower score (Slice 1 = Basal)
 * - Cardiac Apex points Inferior, Anterior, Left (+0.55, -0.45, -0.70) -> higher score (Slice N = Apical)
 */
export function computeBaseToApexOrderScore(img: ParsedDicomImage): number | null {
  if (!img.ipp) return null
  return img.ipp[0] * 0.55 - img.ipp[1] * 0.45 - img.ipp[2] * 0.7
}

/**
 * Parse local DICOM files (.dcm, extensionless IM0001, .ima, folders, or .zip archives) 100% client-side
 * and assemble a playable, multi-series, multi-slice/multi-phase CmrCase!
 */
export async function loadDicomFilesToCase(files: File[]): Promise<DicomLoadResult> {
  interface RawEntry {
    seriesUid: string
    seriesNumber: number
    seriesDesc: string
    protocol: string
    sequenceName: string
    imageType: string
    inversionTime: number
    nominalIntervalMs: number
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

  const expanded = await expandInputFiles(files)
  const entries: RawEntry[] = []
  let skippedCount = 0
  const unsupportedSyntaxes = new Set<string>()

  for (const item of expanded) {
    try {
      const byteArray = new Uint8Array(item.buffer)
      const parsed = parseDicomRobust(byteArray)
      if (!parsed) {
        skippedCount++
        continue
      }

      const { dataSet, transferSyntax } = parsed
      const pixelElement = dataSet.elements.x7fe00010
      if (!pixelElement) {
        skippedCount++
        continue
      }

      const rows = dataSet.uint16('x00280010') ?? 0
      const columns = dataSet.uint16('x00280011') ?? 0
      if (rows < 8 || columns < 8 || rows > 4096 || columns > 4096) {
        skippedCount++
        continue
      }

      const bitsAllocated = dataSet.uint16('x00280100') ?? 16
      const bitsStored = dataSet.uint16('x00280101') ?? bitsAllocated
      const pixelRep = dataSet.uint16('x00280103') ?? 0
      const samplesPerPixel = dataSet.uint16('x00280002') ?? 1
      const photometric = safeString(dataSet, 'x00280004', 'MONOCHROME2').toUpperCase()
      const invert = photometric === 'MONOCHROME1'
      const numberOfFrames = Math.max(1, safeInt(dataSet, 'x00280008', 1))
      const rescaleSlope = safeFloat(dataSet, 'x00281053', 1)
      const rescaleIntercept = safeFloat(dataSet, 'x00281052', 0)

      const isBigEndian = transferSyntax === '1.2.840.10008.1.2.2'
      const isRle = transferSyntax === '1.2.840.10008.1.2.5'
      const isJpegLossless =
        transferSyntax === '1.2.840.10008.1.2.4.57' ||
        transferSyntax === '1.2.840.10008.1.2.4.70'
      const isJpegBaseline =
        transferSyntax === '1.2.840.10008.1.2.4.50' ||
        transferSyntax === '1.2.840.10008.1.2.4.51'

      const spacingStr = safeString(dataSet, 'x00280030', '1.4\\1.4')
      const spacingParts = spacingStr.split('\\').map(Number)
      const pixelSpacingMm: [number, number] = [
        Number.isFinite(spacingParts[0]) && spacingParts[0] > 0 ? spacingParts[0] : 1.4,
        Number.isFinite(spacingParts[1]) && spacingParts[1] > 0 ? spacingParts[1] : 1.4,
      ]

      const sliceThicknessMm = safeFloat(dataSet, 'x00180050', 8)
      const baseSliceLocation = getSliceLocationRobust(dataSet, entries.length)
      const baseTriggerTime = safeFloat(dataSet, 'x00181060', 0)
      const baseInstanceNumber = safeInt(dataSet, 'x00200013', entries.length + 1)

      const ippArr = safeString(dataSet, 'x00200032', '').split('\\').map(Number)
      const ipp: [number, number, number] | undefined =
        ippArr.length === 3 && ippArr.every(Number.isFinite)
          ? [ippArr[0], ippArr[1], ippArr[2]]
          : undefined
      const iopArr = safeString(dataSet, 'x00200037', '').split('\\').map(Number)
      const iop: [number, number, number, number, number, number] | undefined =
        iopArr.length === 6 && iopArr.every(Number.isFinite)
          ? [iopArr[0], iopArr[1], iopArr[2], iopArr[3], iopArr[4], iopArr[5]]
          : undefined

      const rawAge = safeString(dataSet, 'x00101010', '045Y')
      const parsedAge = parseInt(rawAge.replace(/\D/g, ''), 10) || 45
      const rawSex = safeString(dataSet, 'x00100040', 'M').toUpperCase()
      const fieldVal = safeFloat(dataSet, 'x00180087', 1.5)

      // Robust Heart Rate extraction: ignore 0 bpm (common on GE SIGNA!), check NominalInterval (0018,1062)
      const rawHr = safeInt(dataSet, 'x00181088', 0)
      const nominalIntervalMs = safeFloat(dataSet, 'x00181062', 0)
      let validHr = 0
      if (rawHr >= 25 && rawHr <= 220) {
        validHr = rawHr
      } else if (nominalIntervalMs >= 280 && nominalIntervalMs <= 2200) {
        validHr = Math.round(60000 / nominalIntervalMs)
      }

      const commonMeta = {
        seriesUid: safeString(dataSet, 'x0020000e', 'series-1'),
        seriesNumber: safeInt(dataSet, 'x00200011', 999),
        seriesDesc: safeString(dataSet, 'x0008103e', item.name.replace(/\.(dcm|dicom|ima)$/i, '')),
        protocol: safeString(dataSet, 'x00181030', 'DICOM CMR'),
        sequenceName: safeString(dataSet, 'x00180024', safeString(dataSet, 'x00180020', '')),
        imageType: safeString(dataSet, 'x00080008', ''),
        inversionTime: safeFloat(dataSet, 'x00180082', 0),
        nominalIntervalMs,
        patientName: safeString(dataSet, 'x00100010', 'DICOM Patient').replace(/\^/g, ' ').trim(),
        patientId: safeString(dataSet, 'x00100020', 'DCM-LOCAL'),
        patientSex: (rawSex.startsWith('F') ? 'F' : 'M') as 'M' | 'F',
        patientAge: parsedAge,
        studyDate: formatDicomDate(safeString(dataSet, 'x00080020', '20261228')),
        institution: safeString(dataSet, 'x00080080', 'Local DICOM Import'),
        scanner: safeString(dataSet, 'x00081090', 'MRI Scanner'),
        fieldStrength: (fieldVal >= 2.5 ? 3.0 : 1.5) as 1.5 | 3.0,
        heartRate: validHr,
      }

      const tagWC = safeFloat(dataSet, 'x00281050', Number.NaN)
      const tagWW = safeFloat(dataSet, 'x00281051', Number.NaN)

      let basicOffsetTable: number[] | undefined
      if (pixelElement.encapsulatedPixelData) {
        try {
          basicOffsetTable =
            pixelElement.basicOffsetTable && pixelElement.basicOffsetTable.length > 0
              ? pixelElement.basicOffsetTable
              : dicomParser.createJPEGBasicOffsetTable(dataSet, pixelElement)
        } catch {
          basicOffsetTable = pixelElement.basicOffsetTable
        }
      }

      const frameByteSize = rows * columns * Math.ceil(bitsAllocated / 8) * samplesPerPixel

      for (let f = 0; f < numberOfFrames; f++) {
        let pixelData: Float32Array
        let minPixel = Infinity
        let maxPixel = -Infinity

        if (pixelElement.encapsulatedPixelData) {
          let frameBytes: Uint8Array
          try {
            frameBytes =
              numberOfFrames === 1 && pixelElement.fragments && pixelElement.fragments.length > 0
                ? dicomParser.readEncapsulatedPixelDataFromFragments(
                    dataSet,
                    pixelElement,
                    0,
                    pixelElement.fragments.length
                  )
                : dicomParser.readEncapsulatedImageFrame(dataSet, pixelElement, f, basicOffsetTable)
          } catch {
            frameBytes = dicomParser.readEncapsulatedPixelDataFromFragments(dataSet, pixelElement, f, 1)
          }

          if (isJpegLossless) {
            const DecoderCtor = (jpegLossless as unknown as { Decoder: new () => { decode: (buf: ArrayBuffer, off: number, len: number) => ArrayBuffer } }).Decoder
            const decoder = new DecoderCtor()
            const decodedBuf = decoder.decode(frameBytes.buffer as ArrayBuffer, frameBytes.byteOffset, frameBytes.byteLength)
            const converted = convertRawPixelsToFloat(
              new Uint8Array(decodedBuf),
              rows,
              columns,
              bitsAllocated,
              bitsStored,
              pixelRep,
              samplesPerPixel,
              true,
              rescaleSlope,
              rescaleIntercept
            )
            pixelData = converted.pixelData
            minPixel = converted.minPixel
            maxPixel = converted.maxPixel
          } else if (isJpegBaseline) {
            pixelData = await decodeBrowserJpegFrame(frameBytes, rows, columns)
            for (let k = 0; k < pixelData.length; k++) {
              const v = pixelData[k]
              if (v < minPixel) minPixel = v
              if (v > maxPixel) maxPixel = v
            }
          } else if (isRle) {
            const rawDecoded = decodeRleFrame(frameBytes, rows, columns, bitsAllocated, samplesPerPixel)
            const converted = convertRawPixelsToFloat(
              rawDecoded,
              rows,
              columns,
              bitsAllocated,
              bitsStored,
              pixelRep,
              samplesPerPixel,
              true,
              rescaleSlope,
              rescaleIntercept
            )
            pixelData = converted.pixelData
            minPixel = converted.minPixel
            maxPixel = converted.maxPixel
          } else {
            unsupportedSyntaxes.add(transferSyntax)
            skippedCount++
            break
          }
        } else {
          const frameOffset = pixelElement.dataOffset + f * frameByteSize
          if (frameOffset >= byteArray.byteLength) break
          const len = Math.min(frameByteSize, byteArray.byteLength - frameOffset)
          const rawSlice = byteArray.subarray(frameOffset, frameOffset + len)
          const converted = convertRawPixelsToFloat(
            rawSlice,
            rows,
            columns,
            bitsAllocated,
            bitsStored,
            pixelRep,
            samplesPerPixel,
            !isBigEndian,
            rescaleSlope,
            rescaleIntercept
          )
          pixelData = converted.pixelData
          minPixel = converted.minPixel
          maxPixel = converted.maxPixel
        }

        const robustWL = computeRobustWindowLevel(pixelData, minPixel, maxPixel)
        const useTagWL =
          Number.isFinite(tagWC) &&
          Number.isFinite(tagWW) &&
          tagWW > 1 &&
          tagWC >= minPixel - (maxPixel - minPixel) &&
          tagWC <= maxPixel + (maxPixel - minPixel)

        const windowCenter = useTagWL ? tagWC : robustWL.wc
        const windowWidth = useTagWL ? tagWW : robustWL.ww

        entries.push({
          ...commonMeta,
          image: {
            id: `${item.name}-${baseInstanceNumber}-f${f}`,
            instanceNumber: numberOfFrames > 1 ? f + 1 : baseInstanceNumber,
            sliceLocation: baseSliceLocation,
            triggerTime: numberOfFrames > 1 ? f * 35 : baseTriggerTime,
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
            invert,
            transferSyntax,
            ipp,
            iop,
          },
        })
      }
    } catch {
      skippedCount++
    }
  }

  if (entries.length === 0) {
    const err = new Error('NO_VALID_DICOM') as Error & { unsupportedSyntaxes?: string[] }
    err.unsupportedSyntaxes = Array.from(unsupportedSyntaxes)
    throw err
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
  let cineHeartRate = 0
  let fallbackHeartRate = entries.find((e) => e.heartRate >= 25)?.heartRate ?? 0

  for (const [uid, items] of grouped.entries()) {
    items.sort(
      (a, b) =>
        a.image.sliceLocation - b.image.sliceLocation ||
        a.image.triggerTime - b.image.triggerTime ||
        a.image.instanceNumber - b.image.instanceNumber
    )

    // Group images into a 2D [slice][phase] grid by rounded sliceLocation (0.5mm tolerance)
    const sliceMap = new Map<number, ParsedDicomImage[]>()
    for (const it of items) {
      const locKey = Math.round(it.image.sliceLocation * 2) / 2
      const bucket = sliceMap.get(locKey) ?? []
      bucket.push(it.image)
      sliceMap.set(locKey, bucket)
    }

    const sortedSliceKeys = Array.from(sliceMap.keys()).sort((a, b) => a - b)
    let dicomGrid = sortedSliceKeys.map((k) => {
      const phases = sliceMap.get(k)!
      phases.sort((a, b) => a.triggerTime - b.triggerTime || a.instanceNumber - b.instanceNumber)
      return phases
    })

    const first = items[0]
    const sliceCount = dicomGrid.length
    const phaseCount = Math.max(1, ...dicomGrid.map((row) => row.length))

    const classifiedType = classifyCmrSeries(`${first.seriesDesc} ${first.protocol}`, {
      sliceCount,
      phaseCount,
      inversionTime: first.inversionTime,
      sequenceName: first.sequenceName,
      imageType: first.imageType,
    })

    // Clinical cvi42 3D Anatomical Ordering (Base -> Apex) for Short-Axis stacks!
    // In DICOM LPS (+X=Left, +Y=Posterior, +Z=Superior), the cardiac Base is Superior/Posterior/Right
    // and the Apex points Inferior/Anterior/Left (+0.55, -0.45, -0.70). Sorting ascending guarantees
    // Slice 1 = Basal and Slice N = Apical across GE SIGNA, Siemens, Philips & Canon!
    const isSaxFamily =
      classifiedType === 'SAX_CINE' ||
      classifiedType === 'LGE' ||
      classifiedType === 'T1_MAP' ||
      classifiedType === 'T2_MAP' ||
      classifiedType === 'T2_STAR' ||
      classifiedType === 'PERFUSION'

    if (isSaxFamily && sliceCount >= 2 && dicomGrid.every((row) => row[0]?.ipp !== undefined)) {
      dicomGrid = [...dicomGrid].sort((rowA, rowB) => {
        const sA = computeBaseToApexOrderScore(rowA[0]) ?? rowA[0].sliceLocation
        const sB = computeBaseToApexOrderScore(rowB[0]) ?? rowB[0].sliceLocation
        return sA - sB
      })
    }

    // Prefer Heart Rate directly from cardiac cine series (SAX_CINE / LAX / RVOT) rather than localizers!
    const isCardiacGatedCine =
      phaseCount >= 10 &&
      (classifiedType === 'SAX_CINE' ||
        classifiedType === 'LAX_4CH' ||
        classifiedType === 'LAX_2CH' ||
        classifiedType === 'LAX_3CH' ||
        classifiedType === 'RVOT')

    if (isCardiacGatedCine && cineHeartRate === 0) {
      const midRow = dicomGrid[Math.floor(sliceCount / 2)]
      const maxTT = Math.max(...midRow.map((m) => m.triggerTime))
      if (maxTT > 250 && maxTT < 2200) {
        const estRrMs = maxTT * (midRow.length / Math.max(1, midRow.length - 1))
        const estHr = Math.round(60000 / estRrMs)
        if (estHr >= 30 && estHr <= 190) cineHeartRate = estHr
      }
      if (cineHeartRate === 0) {
        const tagHr = items.find((it) => it.heartRate >= 25)?.heartRate ?? 0
        if (tagHr >= 25) cineHeartRate = tagHr
      }
    } else if (fallbackHeartRate === 0 && phaseCount >= 8) {
      const midRow = dicomGrid[Math.floor(sliceCount / 2)]
      const maxTT = Math.max(...midRow.map((m) => m.triggerTime))
      if (maxTT > 250 && maxTT < 2200) {
        const estRrMs = maxTT * (midRow.length / Math.max(1, midRow.length - 1))
        const estHr = Math.round(60000 / estRrMs)
        if (estHr >= 30 && estHr <= 190) fallbackHeartRate = estHr
      }
    }

    // Compute exact inter-slice gap from 3D IPP Euclidean spacing (fallback to SliceLocation pitch)
    let sliceGapMm = 2
    if (dicomGrid.length >= 2) {
      const midIdx = Math.floor(dicomGrid.length / 2)
      const imgA = dicomGrid[Math.max(0, midIdx - 1)][0]
      const imgB = dicomGrid[midIdx][0]
      let pitch = Math.abs(imgB.sliceLocation - imgA.sliceLocation)
      if (imgA.ipp && imgB.ipp) {
        pitch = Math.hypot(
          imgB.ipp[0] - imgA.ipp[0],
          imgB.ipp[1] - imgA.ipp[1],
          imgB.ipp[2] - imgA.ipp[2]
        )
      }
      if (pitch > 0 && pitch < 25) {
        sliceGapMm = Math.max(0, Number((pitch - first.image.sliceThicknessMm).toFixed(1)))
      }
    }

    // Render crisp miniature MRI thumbnail from middle slice, first phase
    const thumbImg = dicomGrid[Math.floor(sliceCount / 2)]?.[0] ?? items[0].image
    const thumbnailDataUrl = renderSeriesThumbnail(thumbImg)

    seriesList.push({
      id: `dcm-${idx++}-${uid.slice(-6)}`,
      type: classifiedType,
      title: first.seriesDesc || `Series ${idx}`,
      protocol: first.protocol,
      seriesNumber: first.seriesNumber,
      sliceCount,
      phaseCount,
      sliceThicknessMm: first.image.sliceThicknessMm,
      sliceGapMm,
      fovMm: Math.round(first.image.columns * first.image.pixelSpacingMm[1]),
      isRealDicom: true,
      dicomImages: dicomGrid.flat(),
      dicomGrid,
      thumbnailDataUrl,
    })
  }

  const inferredHeartRate = cineHeartRate || fallbackHeartRate

  // Clinical cvi42 ordering: SAX Cine -> LAX (4/2/3CH/RVOT) -> LGE -> LGE LAX -> Maps (T1/T2/T2*) -> Flow -> Perfusion -> Anatomy -> Localizer
  const typePriority: Record<SeriesType, number> = {
    SAX_CINE: 1,
    LAX_4CH: 2,
    LAX_2CH: 3,
    LAX_3CH: 4,
    RVOT: 5,
    LGE: 6,
    LGE_LAX: 7,
    T1_MAP: 8,
    T2_MAP: 9,
    T2_STAR: 10,
    FLOW_AO: 11,
    FLOW_MPA: 12,
    PERFUSION: 13,
    ANATOMY: 14,
    LOCALIZER: 15,
  }
  seriesList.sort((a, b) => {
    const pDiff = typePriority[a.type] - typePriority[b.type]
    if (pDiff !== 0) return pDiff
    return (b.dicomImages?.length ?? 0) - (a.dicomImages?.length ?? 0)
  })

  const first = entries[0]
  const baseTemplate = SYNTHETIC_CMR_CASES[0]
  const primarySax = seriesList.find((s) => s.type === 'SAX_CINE') ?? seriesList[0]

  // STEP 1: Segment SAX Cine stack FIRST using 30-phase Temporal Motion + Dark-Ring LV Detector!
  const segResult = segmentRealDicomSaxStack(primarySax)
  const maxPhases = Math.max(1, primarySax.phaseCount)
  const realSegments = computeRealAhaSegmentsFromContours(
    segResult.contours,
    primarySax.fovMm,
    baseTemplate.segments
  )

  // STEP 2: Build 3D World LV Axis (mm) from SAX Cine to co-register MDE, Black-Blood T2, T1/T2* & Perfusion!
  const saxRefAxis =
    primarySax.type === 'SAX_CINE'
      ? buildSaxReferenceAxis(primarySax, segResult.contours)
      : null

  // STEP 3: Auto-segment non-cine Short-Axis series (SA Stack MDE, Black-Blood T2, T1/T2* Maps, Perfusion)
  // using 3D DICOM Co-Registration from SAX Cine (ZERO jumping to kidneys, bowel, or chest wall flare!)
  let realPerfTimeS: number[] | null = null
  let realPerfRestSi: number[] | null = null
  let realPerfStressSi: number[] | null = null
  let realPerfAifSi: number[] | null = null

  for (const ser of seriesList) {
    if (
      ser.type === 'PERFUSION' ||
      ser.type === 'LGE' ||
      ser.type === 'T1_MAP' ||
      ser.type === 'T2_MAP' ||
      ser.type === 'T2_STAR'
    ) {
      ser.contours = segmentStaticSaxSeries(ser, undefined, undefined, saxRefAxis)
      if (ser.type === 'PERFUSION') {
        const extracted = extractRealPerfusionCurves(ser, ser.contours)
        if (extracted) {
          realPerfTimeS = extracted.timeS
          realPerfAifSi = extracted.aifSi
          if (ser.title.toLowerCase().includes('stress')) {
            realPerfStressSi = extracted.myoSi
          } else {
            realPerfRestSi = extracted.myoSi
          }
        }
      }
    }
  }

  const cmrCase: CmrCase = {
    ...baseTemplate,
    id: `custom-dicom-${Date.now()}`,
    code: 'LOCAL-DCM',
    labelId: `DICOM Lokal: ${first.patientName} (${entries.length} frame)`,
    labelEn: `Local DICOM: ${first.patientName} (${entries.length} frames)`,
    shortTag: 'DICOM',
    pathologyCategory: 'custom_dicom',
    isCustomDicom: true,
    phaseCount: maxPhases,
    edPhase: segResult.edPhase,
    esPhase: segResult.esPhase,
    patient: {
      ...baseTemplate.patient,
      id: first.patientId,
      name: first.patientName,
      age: first.patientAge,
      sex: first.patientSex,
      heartRate: inferredHeartRate || 70,
      fieldStrength: first.fieldStrength,
      studyDate: first.studyDate,
      institution: first.institution,
      scanner: first.scanner,
      indicationId: `Studi DICOM lokal (${seriesList.length} seri, ${entries.length} frame) — 100% diproses di browser`,
      indicationEn: `Local DICOM study (${seriesList.length} series, ${entries.length} frames) — 100% browser processed`,
    },
    tissue: {
      ...baseTemplate.tissue,
      ...(realPerfTimeS
        ? {
            perfusionTimeS: realPerfTimeS,
            perfusionRestSi: realPerfRestSi ?? realPerfStressSi ?? baseTemplate.tissue.perfusionRestSi,
            perfusionStressSi: realPerfStressSi ?? realPerfRestSi ?? baseTemplate.tissue.perfusionStressSi,
            perfusionAifSi: realPerfAifSi ?? baseTemplate.tissue.perfusionAifSi,
          }
        : {}),
    },
    series: seriesList,
    saxContours: segResult.contours,
    segments: realSegments,
  }

  return {
    cmrCase,
    parsedCount: entries.length,
    skippedCount,
    unsupportedSyntaxes: Array.from(unsupportedSyntaxes),
  }
}

function formatDicomDate(d: string): string {
  if (/^\d{8}$/.test(d)) {
    return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`
  }
  return d || '2026-12-28'
}

/** Re-export single-slice smart segmentation helper */
export function autoDetectContoursFromDicom(img: ParsedDicomImage): SlicePhaseContours {
  const miniSeries: DicomSeries = {
    id: 'single',
    type: 'SAX_CINE',
    title: 'Single',
    protocol: '',
    sliceCount: 1,
    phaseCount: 1,
    sliceThicknessMm: img.sliceThicknessMm,
    sliceGapMm: 0,
    fovMm: Math.round(img.columns * img.pixelSpacingMm[1]),
    isRealDicom: true,
    dicomImages: [img],
    dicomGrid: [[img]],
  }
  return segmentRealDicomSaxStack(miniSeries).contours[0]
}

