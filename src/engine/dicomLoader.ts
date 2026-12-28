import dicomParser from 'dicom-parser'
import JSZip from 'jszip'
import * as jpegLossless from 'jpeg-lossless-decoder-js'
import type {
  CmrCase,
  DicomSeries,
  ParsedDicomImage,
  Point2D,
  SeriesType,
  SlicePhaseContours,
} from '../types/cmr'
import { SYNTHETIC_CMR_CASES, makeCircleContour } from './syntheticCases'

export interface DicomLoadResult {
  cmrCase: CmrCase
  parsedCount: number
  skippedCount: number
  unsupportedSyntaxes: string[]
}

/** Classify a DICOM Series Description / Protocol Name into a standard CMR SeriesType */
export function classifyCmrSeries(desc: string): SeriesType {
  const s = desc.toLowerCase()
  if (s.includes('4ch') || s.includes('4-ch') || s.includes('four') || s.includes('hla')) return 'LAX_4CH'
  if (s.includes('2ch') || s.includes('2-ch') || s.includes('two') || s.includes('vla')) return 'LAX_2CH'
  if (s.includes('3ch') || s.includes('3-ch') || s.includes('lvot') || s.includes('three')) return 'LAX_3CH'
  if (s.includes('psir') || s.includes('lge') || s.includes('late') || s.includes('de_') || s.includes('viab') || s.includes('mde') || s.includes('ir_')) return 'LGE'
  if (s.includes('t2*') || s.includes('t2star') || s.includes('iron') || s.includes('mge')) return 'T2_STAR'
  if (s.includes('t1') || s.includes('molli') || s.includes('shmolli') || s.includes('ecv') || s.includes('sasha')) return 'T1_MAP'
  if (s.includes('t2') || s.includes('stir') || s.includes('edema')) return 'T2_MAP'
  if (s.includes('flow') || s.includes('pc_') || s.includes('venc') || s.includes('phase') || s.includes('qflow')) {
    if (s.includes('mpa') || s.includes('pulm') || s.includes('pa')) return 'FLOW_MPA'
    return 'FLOW_AO'
  }
  if (s.includes('perf') || s.includes('stress') || s.includes('rest_perf')) return 'PERFUSION'
  return 'SAX_CINE'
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
 * Parse local DICOM files (.dcm, extensionless IM0001, .ima, folders, or .zip archives) 100% client-side
 * and assemble a playable, multi-series, multi-slice/multi-phase CmrCase!
 */
export async function loadDicomFilesToCase(files: File[]): Promise<DicomLoadResult> {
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

      const rawAge = safeString(dataSet, 'x00101010', '045Y')
      const parsedAge = parseInt(rawAge.replace(/\D/g, ''), 10) || 45
      const rawSex = safeString(dataSet, 'x00100040', 'M').toUpperCase()
      const fieldVal = safeFloat(dataSet, 'x00180087', 1.5)

      const commonMeta = {
        seriesUid: safeString(dataSet, 'x0020000e', 'series-1'),
        seriesDesc: safeString(dataSet, 'x0008103e', item.name.replace(/\.(dcm|dicom|ima)$/i, '')),
        protocol: safeString(dataSet, 'x00181030', 'DICOM CMR'),
        patientName: safeString(dataSet, 'x00100010', 'DICOM Patient').replace(/\^/g, ' ').trim(),
        patientId: safeString(dataSet, 'x00100020', 'DCM-LOCAL'),
        patientSex: (rawSex.startsWith('F') ? 'F' : 'M') as 'M' | 'F',
        patientAge: parsedAge,
        studyDate: formatDicomDate(safeString(dataSet, 'x00080020', '20261228')),
        institution: safeString(dataSet, 'x00080080', 'Local DICOM Import'),
        scanner: safeString(dataSet, 'x00081090', 'MRI Scanner'),
        fieldStrength: (fieldVal >= 2.5 ? 3.0 : 1.5) as 1.5 | 3.0,
        heartRate: safeInt(dataSet, 'x00181088', 68),
      }

      const tagWC = safeFloat(dataSet, 'x00281050', Number.NaN)
      const tagWW = safeFloat(dataSet, 'x00281051', Number.NaN)

      // Prepare basic offset table for multi-frame encapsulated datasets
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
            // Fallback single-fragment extraction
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
          // Uncompressed pixel buffer (supports Single-Frame & Multi-Frame Enhanced MR!)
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
    const dicomGrid = sortedSliceKeys.map((k) => {
      const phases = sliceMap.get(k)!
      phases.sort((a, b) => a.triggerTime - b.triggerTime || a.instanceNumber - b.instanceNumber)
      return phases
    })

    const first = items[0]
    const sliceCount = dicomGrid.length
    const phaseCount = Math.max(1, ...dicomGrid.map((row) => row.length))

    seriesList.push({
      id: `dcm-${idx++}-${uid.slice(-6)}`,
      type: classifyCmrSeries(`${first.seriesDesc} ${first.protocol}`),
      title: first.seriesDesc || `Series ${idx}`,
      protocol: first.protocol,
      sliceCount,
      phaseCount,
      sliceThicknessMm: first.image.sliceThicknessMm,
      sliceGapMm: 2,
      fovMm: Math.round(first.image.columns * first.image.pixelSpacingMm[0]),
      isRealDicom: true,
      dicomImages: items.map((x) => x.image),
      dicomGrid,
    })
  }

  // Prioritize SAX_CINE or largest series first
  seriesList.sort((a, b) => {
    if (a.type === 'SAX_CINE' && b.type !== 'SAX_CINE') return -1
    if (b.type === 'SAX_CINE' && a.type !== 'SAX_CINE') return 1
    return (b.dicomImages?.length ?? 0) - (a.dicomImages?.length ?? 0)
  })

  const first = entries[0]
  const baseTemplate = SYNTHETIC_CMR_CASES[0]
  const primarySeries = seriesList[0]
  const saxSlicesCount = Math.min(16, Math.max(1, primarySeries.sliceCount))
  const saxContours: SlicePhaseContours[] = Array.from({ length: saxSlicesCount }, (_, i) => {
    const img = primarySeries.dicomGrid?.[i]?.[0] ?? primarySeries.dicomImages?.[i]
    if (img) {
      return autoDetectContoursFromDicom(img)
    }
    return baseTemplate.saxContours[Math.min(i, baseTemplate.saxContours.length - 1)]
  })

  const maxPhases = Math.max(1, primarySeries.phaseCount)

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
    edPhase: 0,
    esPhase: Math.min(maxPhases - 1, Math.round(maxPhases * 0.36)),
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

/**
 * Lightweight client-side radial intensity gradient auto-contouring on real DICOM pixel buffers.
 */
export function autoDetectContoursFromDicom(img: ParsedDicomImage): SlicePhaseContours {
  const { rows, columns, pixelData, minPixel, maxPixel } = img
  const range = Math.max(1, maxPixel - minPixel)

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
