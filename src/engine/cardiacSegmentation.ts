import type {
  AhaSegmentData,
  DicomSeries,
  ParsedDicomImage,
  Point2D,
  SliceContours,
  SlicePhaseContours,
} from '../types/cmr'
import {
  enforceOutsidePolygon,
  extractContourFromBinaryMask,
  morphCloseMask,
  morphOpenMask,
  rasterizePolygonToMask,
  resampleClosedPolygon,
} from './contourEditor'

/** Bilinear pixel sample in normalized image coordinates (0..1) */
function sampleBilinear(img: ParsedDicomImage, nx: number, ny: number): number {
  const x = Math.max(0, Math.min(img.columns - 1.001, nx * (img.columns - 1)))
  const y = Math.max(0, Math.min(img.rows - 1.001, ny * (img.rows - 1)))
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = x - x0
  const fy = y - y0
  const c = img.columns
  const p00 = img.pixelData[y0 * c + x0]
  const p10 = img.pixelData[y0 * c + x0 + 1]
  const p01 = img.pixelData[(y0 + 1) * c + x0]
  const p11 = img.pixelData[(y0 + 1) * c + x0 + 1]
  return (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy
}

/**
 * Compute per-pixel temporal motion energy across cardiac phases on a 96x96 grid.
 * Static structures (bright chest wall fat, spine, liver) -> ~0 energy.
 * Beating LV & RV heart chambers -> high temporal variance!
 */
export function computeTemporalMotionMap(phaseImages: ParsedDicomImage[]): { grid: Float32Array; size: number } | null {
  if (phaseImages.length < 3) return null
  const size = 96
  const total = size * size
  const mean = new Float32Array(total)
  const sq = new Float32Array(total)

  // Sample up to 15 evenly spaced phases for ultra-fast (<8ms) calculation
  const step = Math.max(1, Math.floor(phaseImages.length / 15))
  const sampled: ParsedDicomImage[] = []
  for (let p = 0; p < phaseImages.length; p += step) {
    sampled.push(phaseImages[p])
  }
  const n = sampled.length

  for (const img of sampled) {
    const ww = Math.max(1, img.windowWidth)
    const low = img.windowCenter - ww / 2
    for (let gy = 0; gy < size; gy++) {
      const ny = (gy + 0.5) / size
      for (let gx = 0; gx < size; gx++) {
        const nx = (gx + 0.5) / size
        const v = Math.max(0, Math.min(1, (sampleBilinear(img, nx, ny) - low) / ww))
        const idx = gy * size + gx
        mean[idx] += v
        sq[idx] += v * v
      }
    }
  }

  const out = new Float32Array(total)
  let maxStd = 1e-5
  for (let i = 0; i < total; i++) {
    const m = mean[i] / n
    const variance = Math.max(0, sq[i] / n - m * m)
    const std = Math.sqrt(variance)
    out[i] = std
    if (std > maxStd) maxStd = std
  }

  // Normalize 0..1
  for (let i = 0; i < total; i++) {
    out[i] = out[i] / maxStd
  }
  return { grid: out, size }
}

function sampleMotion(motion: { grid: Float32Array; size: number } | null, nx: number, ny: number): number {
  if (!motion) return 1.0
  const gx = Math.max(0, Math.min(motion.size - 1, Math.round(nx * (motion.size - 1))))
  const gy = Math.max(0, Math.min(motion.size - 1, Math.round(ny * (motion.size - 1))))
  // Average 5x5 neighborhood around candidate LV center to capture wall-motion ring
  let sum = 0
  let cnt = 0
  for (let dy = -3; dy <= 3; dy++) {
    const yy = gy + dy
    if (yy < 0 || yy >= motion.size) continue
    for (let dx = -3; dx <= 3; dx++) {
      const xx = gx + dx
      if (xx < 0 || xx >= motion.size) continue
      sum += motion.grid[yy * motion.size + xx]
      cnt++
    }
  }
  return cnt > 0 ? sum / cnt : 0
}

/**
 * Millimeter-calibrated Bright-Blood-Disk + Dark-Myocardium-Ring Matched Filter (cvi42-style LV localizer).
 * Rejects bright subcutaneous chest wall fat because fat is NOT surrounded 360° by a dark myocardial ring
 * AND has near-zero cardiac temporal motion energy!
 */
export function detectLvCenterAndRadius(
  img: ParsedDicomImage,
  motion: { grid: Float32Array; size: number } | null,
  priorCenter?: Point2D
): { center: Point2D; radiusNorm: number; confidence: number } {
  const fovXMm = Math.max(120, img.columns * (img.pixelSpacingMm[1] || 1.35))
  const fovYMm = Math.max(120, img.rows * (img.pixelSpacingMm[0] || 1.35))
  const mmToNormX = 1 / fovXMm
  const mmToNormY = 1 / fovYMm

  const ww = Math.max(1, img.windowWidth)
  const low = img.windowCenter - ww / 2
  const normVal = (nx: number, ny: number) => {
    let v = Math.max(0, Math.min(1, (sampleBilinear(img, nx, ny) - low) / ww))
    if (img.invert) v = 1 - v
    return v
  }

  // Search box: tight around priorCenter when propagating slices, or central cardiac region initially
  const xMin = priorCenter ? Math.max(0.18, priorCenter.x - 0.1) : 0.24
  const xMax = priorCenter ? Math.min(0.82, priorCenter.x + 0.1) : 0.76
  const yMin = priorCenter ? Math.max(0.18, priorCenter.y - 0.1) : 0.24
  const yMax = priorCenter ? Math.min(0.82, priorCenter.y + 0.1) : 0.76
  const step = priorCenter ? 0.015 : 0.025

  // Physiological LV cavity radii in mm (14 mm .. 34 mm)
  const radiiMm = [15, 19, 23, 27, 31]
  const spokes = 16
  const cosTable = Array.from({ length: spokes }, (_, i) => Math.cos((i / spokes) * Math.PI * 2))
  const sinTable = Array.from({ length: spokes }, (_, i) => Math.sin((i / spokes) * Math.PI * 2))

  let bestScore = -Infinity
  let bestCenter: Point2D = priorCenter ?? { x: 0.5, y: 0.5 }
  let bestRadiusMm = 23

  for (let cy = yMin; cy <= yMax; cy += step) {
    for (let cx = xMin; cx <= xMax; cx += step) {
      const centerVal = normVal(cx, cy)
      // LV blood pool in bSSFP must be moderately bright (> 0.22)
      if (centerVal < 0.22) continue

      const motionScore = motion ? 0.25 + 1.8 * sampleMotion(motion, cx, cy) : 1.0
      const distFromCenter = Math.hypot(cx - (priorCenter?.x ?? 0.5), cy - (priorCenter?.y ?? 0.5))
      const spatialPrior = Math.exp(-distFromCenter * distFromCenter * (priorCenter ? 28 : 4.5))

      for (const rMm of radiiMm) {
        const rx = rMm * mmToNormX
        const ry = rMm * mmToNormY
        const myoRx = (rMm + 5.5) * mmToNormX
        const myoRy = (rMm + 5.5) * mmToNormY

        let sumBlood = 0
        let sumMyo = 0
        let positiveSpokes = 0
        let darkMyoSpokes = 0

        for (let s = 0; s < spokes; s++) {
          const b1 = normVal(cx + cosTable[s] * rx * 0.55, cy + sinTable[s] * ry * 0.55)
          const b2 = normVal(cx + cosTable[s] * rx * 0.82, cy + sinTable[s] * ry * 0.82)
          const blood = 0.5 * (b1 + b2)
          const myo = normVal(cx + cosTable[s] * myoRx, cy + sinTable[s] * myoRy)

          sumBlood += blood
          sumMyo += myo
          if (blood - myo > 0.08) positiveSpokes++
          // Real myocardium is dark-to-medium gray (0.04..0.52), NOT pure black air (<0.02) or white fat (>0.75)
          if (myo >= 0.03 && myo <= 0.56) darkMyoSpokes++
        }

        const meanBlood = sumBlood / spokes
        const meanMyo = sumMyo / spokes
        const contrast = meanBlood - meanMyo
        if (contrast <= 0.05) continue

        // Circular completeness strongly rejects chest wall fat strips & open liver edges!
        const completeness = Math.pow(positiveSpokes / spokes, 2.2)
        const myoQuality = 0.35 + 0.65 * (darkMyoSpokes / spokes)

        // Penalize pure-white saturated subcutaneous fat (meanBlood > 0.96 with huge outer air drop)
        const fatPenalty = meanBlood > 0.96 && meanMyo < 0.04 ? 0.25 : 1.0

        const score = contrast * completeness * myoQuality * motionScore * spatialPrior * fatPenalty
        if (score > bestScore) {
          bestScore = score
          bestCenter = { x: Number(cx.toFixed(4)), y: Number(cy.toFixed(4)) }
          bestRadiusMm = rMm
        }
      }
    }
  }

  return {
    center: bestCenter,
    radiusNorm: bestRadiusMm * mmToNormX,
    confidence: Math.max(0, Math.min(1, bestScore * 2.4)),
  }
}

/** Low-order Fourier circular smoothing (harmonics 0..maxHarmonic) for sleek cvi42-style contours */
function smoothPolarRadii(radii: number[], maxHarmonic = 3): number[] {
  const n = radii.length
  const out = new Array<number>(n).fill(0)
  // DC component (mean radius)
  let a0 = 0
  for (let i = 0; i < n; i++) a0 += radii[i]
  a0 /= n
  for (let i = 0; i < n; i++) out[i] = a0

  for (let k = 1; k <= maxHarmonic; k++) {
    let ak = 0
    let bk = 0
    for (let i = 0; i < n; i++) {
      const ang = (2 * Math.PI * k * i) / n
      ak += radii[i] * Math.cos(ang)
      bk += radii[i] * Math.sin(ang)
    }
    ak = (2 * ak) / n
    bk = (2 * bk) / n
    for (let i = 0; i < n; i++) {
      const ang = (2 * Math.PI * k * i) / n
      out[i] += ak * Math.cos(ang) + bk * Math.sin(ang)
    }
  }
  return out
}

/** Circular Dynamic Programming (Viterbi) to find smooth radial edge path over 32 rays */
function circularDynamicEdgePath(costMatrix: number[][], smoothnessWeight = 0.45): number[] {
  const nAngles = costMatrix.length
  const nSteps = costMatrix[0].length
  // Duplicate first 4 rays at end to enforce wrap-around continuity
  const totalRays = nAngles + 4
  const dp: number[][] = Array.from({ length: totalRays }, () => new Array<number>(nSteps).fill(-Infinity))
  const back: number[][] = Array.from({ length: totalRays }, () => new Array<number>(nSteps).fill(0))

  for (let r = 0; r < nSteps; r++) {
    dp[0][r] = costMatrix[0][r]
  }

  for (let a = 1; a < totalRays; a++) {
    const srcRay = a % nAngles
    for (let r = 0; r < nSteps; r++) {
      let bestPrev = -Infinity
      let bestIdx = r
      const rStart = Math.max(0, r - 3)
      const rEnd = Math.min(nSteps - 1, r + 3)
      for (let pr = rStart; pr <= rEnd; pr++) {
        const pen = Math.abs(r - pr) * smoothnessWeight
        const val = dp[a - 1][pr] + costMatrix[srcRay][r] - pen
        if (val > bestPrev) {
          bestPrev = val
          bestIdx = pr
        }
      }
      dp[a][r] = bestPrev
      back[a][r] = bestIdx
    }
  }

  let bestEnd = 0
  let bestVal = -Infinity
  for (let r = 0; r < nSteps; r++) {
    if (dp[totalRays - 1][r] > bestVal) {
      bestVal = dp[totalRays - 1][r]
      bestEnd = r
    }
  }

  const rawPath = new Array<number>(totalRays)
  rawPath[totalRays - 1] = bestEnd
  for (let a = totalRays - 1; a > 0; a--) {
    rawPath[a - 1] = back[a][rawPath[a]]
  }

  // Extract stabilized cyclic segment (rays 2 .. nAngles+1 mapped back to 0..nAngles-1)
  const result = new Array<number>(nAngles)
  for (let i = 2; i < nAngles + 2; i++) {
    result[i % nAngles] = rawPath[i]
  }
  return result
}

/**
 * Segment sleek, smooth, anatomically accurate LV Endo, LV Epi, and RV Endo contours around a known LV center seed!
 */
export function segmentSliceFromLvSeed(
  img: ParsedDicomImage,
  seed: Point2D,
  estimatedRadiusNorm?: number,
  isSystole = false,
  motion?: { grid: Float32Array; size: number } | null
): SliceContours {
  const fovXMm = Math.max(120, img.columns * (img.pixelSpacingMm[1] || 1.35))
  const fovYMm = Math.max(120, img.rows * (img.pixelSpacingMm[0] || 1.35))
  const mmToNormX = 1 / fovXMm
  const mmToNormY = 1 / fovYMm

  const ww = Math.max(1, img.windowWidth)
  const low = img.windowCenter - ww / 2
  const normVal = (nx: number, ny: number) => {
    let v = Math.max(0, Math.min(1, (sampleBilinear(img, nx, ny) - low) / ww))
    if (img.invert) v = 1 - v
    return v
  }

  const estMm = estimatedRadiusNorm ? estimatedRadiusNorm / mmToNormX : isSystole ? 16 : 23
  const minEndoMm = Math.max(7, isSystole ? 7 : 11)
  const maxEndoMm = Math.min(42, Math.max(estMm + 14, isSystole ? 28 : 38))
  const nRays = 32
  const nSteps = 26

  // Sample blood-pool reference brightness near center
  const bloodSamples: number[] = []
  for (let a = 0; a < 16; a++) {
    const th = (a / 16) * Math.PI * 2
    bloodSamples.push(normVal(seed.x + Math.cos(th) * (minEndoMm * 0.55) * mmToNormX, seed.y + Math.sin(th) * (minEndoMm * 0.55) * mmToNormY))
  }
  bloodSamples.sort((a, b) => a - b)
  const bloodRef = bloodSamples[Math.floor(bloodSamples.length * 0.72)] ?? 0.65

  // Build radial edge score matrix for LV Endocardium (bright blood -> dark myocardium drop)
  const endoCost: number[][] = []
  const stepMm = (maxEndoMm - minEndoMm) / (nSteps - 1)

  for (let i = 0; i < nRays; i++) {
    const th = (i / nRays) * Math.PI * 2
    const cos = Math.cos(th)
    const sin = Math.sin(th)
    const rayScores = new Array<number>(nSteps).fill(0)

    for (let s = 0; s < nSteps; s++) {
      const rMm = minEndoMm + s * stepMm
      const vIn = normVal(seed.x + cos * (rMm - 2.2) * mmToNormX, seed.y + sin * (rMm - 2.2) * mmToNormY)
      const vAt = normVal(seed.x + cos * rMm * mmToNormX, seed.y + sin * rMm * mmToNormY)
      const vOut = normVal(seed.x + cos * (rMm + 2.6) * mmToNormX, seed.y + sin * (rMm + 2.6) * mmToNormY)
      const drop = vIn - vOut
      const halfMaxProximity = 1 - Math.abs(vAt - bloodRef * 0.62)
      const priorR = Math.exp(-Math.pow((rMm - estMm) / 11, 2))
      // Penalize placing boundary inside dark papillary muscle (where vOut becomes bright again 3mm further!)
      const vBeyond = normVal(seed.x + cos * (rMm + 5.5) * mmToNormX, seed.y + sin * (rMm + 5.5) * mmToNormY)
      const papillaryPenalty = vBeyond > bloodRef * 0.78 && vOut < bloodRef * 0.55 ? -0.45 : 0
      rayScores[s] = drop * 2.2 + halfMaxProximity * 0.45 + priorR * 0.4 + papillaryPenalty
    }
    endoCost.push(rayScores)
  }

  const endoIdxPath = circularDynamicEdgePath(endoCost, 0.22)
  const rawEndoMm = endoIdxPath.map((idx) => minEndoMm + idx * stepMm)
  const smoothEndoMm = smoothPolarRadii(rawEndoMm, 3)

  // Build radial edge score matrix for LV Epicardium (dark myocardium -> outer fat/RV/lung boundary)
  const wallMinMm = isSystole ? 7.5 : 5.5
  const wallMaxMm = isSystole ? 19.5 : 15.5
  const wallSteps = 16
  const wallStepMm = (wallMaxMm - wallMinMm) / (wallSteps - 1)
  const targetWallMm = isSystole ? 12.2 : 8.8
  const epiCost: number[][] = []

  for (let i = 0; i < nRays; i++) {
    const th = (i / nRays) * Math.PI * 2
    const cos = Math.cos(th)
    const sin = Math.sin(th)
    const rEndo = smoothEndoMm[i]
    const rayScores = new Array<number>(wallSteps).fill(0)

    for (let s = 0; s < wallSteps; s++) {
      const wMm = wallMinMm + s * wallStepMm
      const rEpi = rEndo + wMm
      const vMyo = normVal(seed.x + cos * (rEpi - 2.4) * mmToNormX, seed.y + sin * (rEpi - 2.4) * mmToNormY)
      const vOut = normVal(seed.x + cos * (rEpi + 2.4) * mmToNormX, seed.y + sin * (rEpi + 2.4) * mmToNormY)
      // Epicardial edge can be myocardium->bright (RV/fat) OR myocardium->darker (lung air!)
      const edgeMag = Math.abs(vOut - vMyo)
      const priorW = Math.exp(-Math.pow((wMm - targetWallMm) / 4.2, 2))
      rayScores[s] = edgeMag * 1.35 + priorW * 0.7
    }
    epiCost.push(rayScores)
  }

  const epiIdxPath = circularDynamicEdgePath(epiCost, 0.28)
  const rawWallMm = epiIdxPath.map((idx) => wallMinMm + idx * wallStepMm)
  const smoothWallMm = smoothPolarRadii(rawWallMm, 2)
  const smoothEpiMm = smoothEndoMm.map((r, i) => r + Math.max(4.5, smoothWallMm[i]))

  // Subsample 32 -> 16 clean editable control nodes
  const lvEndo: Point2D[] = []
  const lvEpi: Point2D[] = []
  for (let k = 0; k < 16; k++) {
    const i = k * 2
    const th = (i / nRays) * Math.PI * 2
    lvEndo.push({
      x: Number(Math.max(0.03, Math.min(0.97, seed.x + Math.cos(th) * smoothEndoMm[i] * mmToNormX)).toFixed(4)),
      y: Number(Math.max(0.03, Math.min(0.97, seed.y + Math.sin(th) * smoothEndoMm[i] * mmToNormY)).toFixed(4)),
    })
    lvEpi.push({
      x: Number(Math.max(0.03, Math.min(0.97, seed.x + Math.cos(th) * smoothEpiMm[i] * mmToNormX)).toFixed(4)),
      y: Number(Math.max(0.03, Math.min(0.97, seed.y + Math.sin(th) * smoothEpiMm[i] * mmToNormY)).toFixed(4)),
    })
  }

  // Smart RV Auto-Segmentation: Pre-Bridged 2D Blood-Pool Region-Growing + LV Septal Fence + Anti-Fat Motion Gate!
  const smartRv = segmentRvFromBloodPool(img, lvEpi, seed, isSystole, undefined, bloodRef, motion)
  let rvEndo: Point2D[] = smartRv

  // Fallback septal-hugging crescent ONLY if BFS returned empty yet clear bright RV blood exists adjacent to septum
  if (rvEndo.length < 6) {
    const candidateAngles = [132, 148, 164, 180, 196, 212, 228, 244, 260, 276]
    const epiRadiusAtDeg = (deg: number) => {
      const idx = Math.round(((deg % 360) / 360) * nRays) % nRays
      return smoothEpiMm[idx] ?? 30
    }
    // Keep only contiguous angles that actually contain bright RV blood (prevents dropping into dark liver!)
    const activeAngles = candidateAngles.filter((deg) => {
      const rad = (deg * Math.PI) / 180
      const rTest = epiRadiusAtDeg(deg) + 9
      const v = normVal(seed.x + Math.cos(rad) * rTest * mmToNormX, seed.y + Math.sin(rad) * rTest * mmToNormY)
      return v > bloodRef * 0.46 && v < 0.94
    })
    if (activeAngles.length >= 3) {
      const rvInnerPts: Point2D[] = []
      const rawRvWidthsMm: number[] = []
      const maxAllowedRvMm = isSystole ? 25 : 36
      const minRvMm = isSystole ? 7 : 10

      for (let k = 0; k < activeAngles.length; k++) {
        const deg = activeAngles[k]
        const rad = (deg * Math.PI) / 180
        const cos = Math.cos(rad)
        const sin = Math.sin(rad)
        const rEpi = epiRadiusAtDeg(deg)
        const tipWeight = Math.sin(((k + 0.5) / activeAngles.length) * Math.PI)
        const innerR = rEpi + 2.2
        rvInnerPts.push({
          x: Number(Math.max(0.03, Math.min(0.97, seed.x + cos * innerR * mmToNormX)).toFixed(4)),
          y: Number(Math.max(0.03, Math.min(0.97, seed.y + sin * innerR * mmToNormY)).toFixed(4)),
        })
        const maxRayMm = Math.max(minRvMm, maxAllowedRvMm * (0.45 + 0.55 * tipWeight))
        let detectedWidthMm = maxRayMm * 0.62
        let seenBlood = false
        for (let wMm = 4; wMm <= maxRayMm; wMm += 2.0) {
          const rTest = innerR + wMm
          const v = normVal(seed.x + cos * rTest * mmToNormX, seed.y + sin * rTest * mmToNormY)
          if (v > bloodRef * 0.46 && v < 0.94) {
            seenBlood = true
            detectedWidthMm = wMm
          } else if (seenBlood && (v < bloodRef * 0.36 || v >= 0.945)) {
            detectedWidthMm = Math.max(minRvMm * tipWeight, wMm - 1.5)
            break
          }
        }
        rawRvWidthsMm.push(Math.max(4.5, Math.min(maxRayMm, detectedWidthMm)))
      }
      const smoothRvWidths = rawRvWidthsMm.map((w, i, arr) => {
        const prev = arr[Math.max(0, i - 1)]
        const next = arr[Math.min(arr.length - 1, i + 1)]
        return 0.25 * prev + 0.5 * w + 0.25 * next
      })
      const rvOuterPts: Point2D[] = []
      for (let k = activeAngles.length - 1; k >= 0; k--) {
        const deg = activeAngles[k]
        const rad = (deg * Math.PI) / 180
        const rOuter = epiRadiusAtDeg(deg) + 2.2 + smoothRvWidths[k]
        rvOuterPts.push({
          x: Number(Math.max(0.03, Math.min(0.97, seed.x + Math.cos(rad) * rOuter * mmToNormX)).toFixed(4)),
          y: Number(Math.max(0.03, Math.min(0.97, seed.y + Math.sin(rad) * rOuter * mmToNormY)).toFixed(4)),
        })
      }
      rvEndo = enforceOutsidePolygon(resampleClosedPolygon([...rvInnerPts, ...rvOuterPts], 18), lvEpi, 0.005)
    }
  }

  return { lvEndo, lvEpi, rvEndo }
}

/**
 * Smart 2D Blood-Pool RV Auto-Segmentation & 1-Click RV Seed Tracker (v3 — Anti-Chest-Fat Motion Shield!):
 * 1. Builds a hard LV Epicardial septal fence so RV NEVER crosses into LV myocardium.
 * 2. Scans the full inferior-to-anterior RVOT sector (122°..298°) with proportional apical depth tapering.
 * 3. Rejects static bright subcutaneous chest-wall fat via temporal motion gating + blood-matched upper cap.
 * 4. Bridges trabeculations (closing r=1) and snips narrow leak fingers (opening r=1) before contour extraction!
 */
export function segmentRvFromBloodPool(
  img: ParsedDicomImage,
  lvEpi: Point2D[],
  lvCenter: Point2D,
  isSystole = false,
  manualRvSeed?: Point2D,
  lvBloodRef?: number,
  motion?: { grid: Float32Array; size: number } | null
): Point2D[] {
  const fovXMm = Math.max(120, img.columns * (img.pixelSpacingMm[1] || 1.35))
  const fovYMm = Math.max(120, img.rows * (img.pixelSpacingMm[0] || 1.35))
  const mmToNormX = 1 / fovXMm
  const mmToNormY = 1 / fovYMm

  const ww = Math.max(1, img.windowWidth)
  const low = img.windowCenter - ww / 2
  const normVal = (nx: number, ny: number) => {
    let v = Math.max(0, Math.min(1, (sampleBilinear(img, nx, ny) - low) / ww))
    if (img.invert) v = 1 - v
    return v
  }

  const gridSize = 128
  // Build hard LV Epicardial forbidden mask (dilated by 1 grid cell ~2.5mm so RV hugs septum cleanly)
  const rawLvMask = lvEpi.length >= 3 ? rasterizePolygonToMask(lvEpi, gridSize, gridSize) : new Uint8Array(gridSize * gridSize)
  const lvForbidden = new Uint8Array(gridSize * gridSize)
  for (let y = 0; y < gridSize; y++) {
    for (let x = 0; x < gridSize; x++) {
      let blocked = 0
      for (let dy = -1; dy <= 1 && !blocked; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= gridSize) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx >= 0 && xx < gridSize && rawLvMask[yy * gridSize + xx]) {
            blocked = 1
            break
          }
        }
      }
      lvForbidden[y * gridSize + x] = blocked
    }
  }

  // Estimate mean LV Epi radius (mm)
  const lvEpiRadiusMm =
    lvEpi.length >= 3
      ? lvEpi.reduce((acc, p) => acc + Math.hypot((p.x - lvCenter.x) * fovXMm, (p.y - lvCenter.y) * fovYMm), 0) / lvEpi.length
      : 32

  // Determine reference LV blood intensity
  let bloodRef = lvBloodRef ?? 0
  if (bloodRef <= 0.1) {
    const samples: number[] = []
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        samples.push(normVal(lvCenter.x + dx * 4 * mmToNormX, lvCenter.y + dy * 4 * mmToNormY))
      }
    }
    samples.sort((a, b) => a - b)
    bloodRef = Math.max(0.35, samples[Math.floor(samples.length * 0.7)] ?? 0.62)
  }

  // Step 1: Locate primary RV blood-pool seed (manual 1-click OR dynamic discovery across 122°..294°!)
  let rvSeed: Point2D | null = manualRvSeed ?? null
  let rvBloodRef = bloodRef

  if (rvSeed) {
    const localSamples: number[] = []
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        localSamples.push(normVal(rvSeed.x + dx * 2.5 * mmToNormX, rvSeed.y + dy * 2.5 * mmToNormY))
      }
    }
    localSamples.sort((a, b) => a - b)
    rvBloodRef = Math.max(0.32, localSamples[Math.floor(localSamples.length * 0.65)] ?? bloodRef)
  } else {
    // Scan full anatomical RV crescent + anterior RVOT sector (122° = ~8 o'clock -> 294° = ~12:30 o'clock!)
    let bestSeedScore = 0
    for (let deg = 122; deg <= 294; deg += 10) {
      const rad = (deg * Math.PI) / 180
      const cos = Math.cos(rad)
      const sin = Math.sin(rad)
      for (let offsetMm = 6; offsetMm <= 24; offsetMm += 4) {
        const rMm = lvEpiRadiusMm + offsetMm
        const cx = lvCenter.x + cos * rMm * mmToNormX
        const cy = lvCenter.y + sin * rMm * mmToNormY
        if (cx < 0.06 || cx > 0.94 || cy < 0.06 || cy > 0.94) continue
        const gx = Math.min(gridSize - 1, Math.max(0, Math.floor(cx * gridSize)))
        const gy = Math.min(gridSize - 1, Math.max(0, Math.floor(cy * gridSize)))
        if (lvForbidden[gy * gridSize + gx]) continue

        const vC = normVal(cx, cy)
        if (vC < bloodRef * 0.50 || vC > 0.94) continue
        const v1 = normVal(cx + 3 * mmToNormX, cy)
        const v2 = normVal(cx - 3 * mmToNormX, cy)
        const v3 = normVal(cx, cy + 3 * mmToNormY)
        const v4 = normVal(cx, cy - 3 * mmToNormY)
        const meanLocal = (vC + v1 + v2 + v3 + v4) / 5
        if (meanLocal < bloodRef * 0.48 || meanLocal > 0.93) continue

        // Prefer bright blood matching LV cavity, centered along septal-anterior RV (~205° = ~10 o'clock!)
        const bloodMatch = 1 - Math.min(1, Math.abs(meanLocal - bloodRef * 0.92) / 0.48)
        const anglePrior = 0.65 + 0.35 * Math.cos(((deg - 205) * Math.PI) / 180)
        const proxPrior = 1 - (offsetMm - 6) / 34
        const score = meanLocal * bloodMatch * anglePrior * proxPrior
        if (score > bestSeedScore) {
          bestSeedScore = score
          rvSeed = { x: cx, y: cy }
          rvBloodRef = Math.max(0.35, meanLocal)
        }
      }
    }
    if (!rvSeed || bestSeedScore < 0.16) return []
  }

  const seedGx = Math.min(gridSize - 2, Math.max(1, Math.floor(rvSeed.x * gridSize)))
  const seedGy = Math.min(gridSize - 2, Math.max(1, Math.floor(rvSeed.y * gridSize)))
  if (lvForbidden[seedGy * gridSize + seedGx]) return []

  // Step 2: Build bright RV blood-pool candidate mask inside physiological RV envelope
  // Proportional apical taper: wide at Basal RVOT (lvEpiR ~38mm -> ~42mm depth), compact at Apical RV (lvEpiR ~24mm -> ~26mm depth)!
  const autoDepthMm = isSystole
    ? Math.max(18, Math.min(32, lvEpiRadiusMm * 0.85))
    : Math.max(24, Math.min(44, lvEpiRadiusMm * 1.15))
  const maxFromLvMm = lvEpiRadiusMm + (manualRvSeed ? 56 : autoDepthMm)
  // Full RV crescent span scales proportionally with heart size (wide at basal RVOT, tight at apex!)
  const maxSpreadMm = manualRvSeed ? 95 : Math.max(46, Math.min(88, lvEpiRadiusMm * 2.35))

  // Tight blood-matched intensity window: rejects BOTH dark lung/liver AND hyper-bright chest-wall subcutaneous fat!
  const lowThresh = Math.max(0.24, rvBloodRef * (manualRvSeed ? 0.45 : 0.54))
  const highThresh = Math.min(0.91, Math.max(bloodRef * 1.14, rvBloodRef * 1.16))

  const rvSeedDeg = ((Math.atan2((rvSeed.y - lvCenter.y) * fovYMm, (rvSeed.x - lvCenter.x) * fovXMm) * 180) / Math.PI + 360) % 360
  const sectorMinDeg = manualRvSeed ? rvSeedDeg - 115 : 122
  const sectorMaxDeg = manualRvSeed ? rvSeedDeg + 115 : 298

  const inAngularSector = (deg: number): boolean => {
    if (!manualRvSeed) {
      return deg >= sectorMinDeg && deg <= sectorMaxDeg
    }
    let diff = Math.abs(deg - rvSeedDeg)
    if (diff > 180) diff = 360 - diff
    return diff <= 115
  }

  const candidateMask = new Uint8Array(gridSize * gridSize)
  const boundMinX = Math.max(1, Math.floor((lvCenter.x - maxFromLvMm * mmToNormX) * gridSize))
  const boundMaxX = Math.min(gridSize - 2, Math.ceil((lvCenter.x + maxFromLvMm * mmToNormX) * gridSize))
  const boundMinY = Math.max(1, Math.floor((lvCenter.y - maxFromLvMm * mmToNormY) * gridSize))
  const boundMaxY = Math.min(gridSize - 2, Math.ceil((lvCenter.y + maxFromLvMm * mmToNormY) * gridSize))

  for (let gy = boundMinY; gy <= boundMaxY; gy++) {
    const py = (gy + 0.5) / gridSize
    const dyLvMm = (py - lvCenter.y) * fovYMm
    const row = gy * gridSize
    for (let gx = boundMinX; gx <= boundMaxX; gx++) {
      const idx = row + gx
      if (lvForbidden[idx]) continue
      const px = (gx + 0.5) / gridSize
      const dxLvMm = (px - lvCenter.x) * fovXMm
      const distLvMm = Math.hypot(dxLvMm, dyLvMm)
      if (distLvMm > maxFromLvMm) continue
      const deg = ((Math.atan2(dyLvMm, dxLvMm) * 180) / Math.PI + 360) % 360
      if (!inAngularSector(deg)) continue

      const distSeedMm = Math.hypot((px - rvSeed.x) * fovXMm, (py - rvSeed.y) * fovYMm)
      if (distSeedMm > maxSpreadMm) continue

      const val = normVal(px, py)
      if (val < lowThresh || val > highThresh) continue

      // Anti-Chest-Wall-Fat Temporal Motion Shield: static outer fat far from LV septum has near-zero cardiac motion!
      if (motion && !manualRvSeed && distLvMm > lvEpiRadiusMm + 11) {
        const mVal = sampleMotion(motion, px, py)
        if (mVal < 0.08 && val > bloodRef * 0.92) continue
      }
      candidateMask[idx] = 1
    }
  }
  candidateMask[seedGy * gridSize + seedGx] = 1

  // Step 3: Bridge intra-cavity trabeculations (radius 1 = ~2.6mm) WITHOUT jumping across dark pericardium into chest fat!
  const bridged = morphCloseMask(candidateMask, gridSize, gridSize, 1)
  for (let i = 0; i < bridged.length; i++) {
    if (lvForbidden[i]) bridged[i] = 0
  }

  // Step 4: Connected-Component BFS starting from rvSeed inside the trabeculation-bridged blood pool!
  const rvMaskRaw = new Uint8Array(gridSize * gridSize)
  const visited = new Uint8Array(gridSize * gridSize)
  const queue = new Int32Array(gridSize * gridSize)
  let head = 0
  let tail = 0
  const startIdx = seedGy * gridSize + seedGx
  visited[startIdx] = 1
  rvMaskRaw[startIdx] = 1
  queue[tail++] = startIdx

  const dirs = [-1, 1, -gridSize, gridSize]
  while (head < tail) {
    const idx = queue[head++]
    const gx = idx % gridSize
    const gy = (idx - gx) / gridSize
    for (let d = 0; d < 4; d++) {
      const nIdx = idx + dirs[d]
      const nx = nIdx % gridSize
      const ny = (nIdx - nx) / gridSize
      if (nx <= 1 || nx >= gridSize - 2 || ny <= 1 || ny >= gridSize - 2) continue
      if (Math.abs(nx - gx) + Math.abs(ny - gy) !== 1) continue
      if (visited[nIdx] || !bridged[nIdx] || lvForbidden[nIdx]) continue
      visited[nIdx] = 1
      rvMaskRaw[nIdx] = 1
      queue[tail++] = nIdx
    }
  }

  // Step 5: Snip off any thin 1-2 cell leak finger into subcutaneous chest fat via morphological opening!
  const rvMask = morphOpenMask(rvMaskRaw, gridSize, gridSize, 1)
  let fgPixels = 0
  for (let i = 0; i < rvMask.length; i++) {
    if (lvForbidden[i]) rvMask[i] = 0
    if (rvMask[i]) fgPixels++
  }

  // Physical area sanity check (cm²): allow large basal RV+RVOT cross-sections (up to ~68 cm²), reject noise specks
  const cellAreaCm2 = ((fovXMm / gridSize) * (fovYMm / gridSize)) / 100
  const areaCm2 = fgPixels * cellAreaCm2
  const minAreaCm2 = manualRvSeed ? 0.5 : 1.8
  const maxAreaCm2 = manualRvSeed ? 85 : 68
  if (areaCm2 < minAreaCm2 || areaCm2 > maxAreaCm2) return []

  // Extract clockwise-aligned 18-pt contour & strictly enforce ZERO overlap with green LV Epicardium!
  const contour = extractContourFromBinaryMask(rvMask, gridSize, gridSize, 18)
  return enforceOutsidePolygon(contour, lvEpi, 0.005)
}

/**
 * Full cvi42-style SAX Cine Stack Auto-Segmentation:
 * 1. Computes temporal motion map on Mid slice -> locks exact LV center & radius (ignoring chest wall fat!)
 * 2. Auto-detects true ED phase (max cavity) & ES phase (min cavity) across all cardiac phases
 * 3. Propagates Mid -> Basal and Mid -> Apical with smooth spatial continuity
 * 4. Auto-flags extreme basal-atrial / below-apex slices as excluded (`included: false`)
 */
export function segmentRealDicomSaxStack(
  series: DicomSeries,
  manualSeed?: Point2D,
  seedSliceIdx?: number
): { contours: SlicePhaseContours[]; edPhase: number; esPhase: number; lvCenter: Point2D } {
  const grid = series.dicomGrid && series.dicomGrid.length > 0
    ? series.dicomGrid
    : (series.dicomImages ?? []).map((img) => [img])

  const nSlices = Math.max(1, grid.length)
  const anchorSlice =
    seedSliceIdx !== undefined
      ? Math.max(0, Math.min(nSlices - 1, seedSliceIdx))
      : Math.floor(nSlices * 0.45)

  const anchorPhases = grid[anchorSlice] ?? grid[0]
  const motion = computeTemporalMotionMap(anchorPhases)

  // Step 1: Lock LV center on anchor (Mid) slice
  const anchorDet = manualSeed
    ? { center: manualSeed, radiusNorm: 0.072, confidence: 0.95 }
    : detectLvCenterAndRadius(anchorPhases[0], motion)

  // Step 2: Auto-detect true ED & ES phases by tracking bright cavity pixel count around LV center!
  let edPhase = 0
  let esPhase = Math.min(Math.max(0, anchorPhases.length - 1), Math.round(anchorPhases.length * 0.36))
  if (anchorPhases.length >= 6) {
    let maxScore = -Infinity
    let minScore = Infinity
    const rProbe = Math.max(0.03, anchorDet.radiusNorm * 0.85)
    for (let p = 0; p < anchorPhases.length; p++) {
      const img = anchorPhases[p]
      const ww = Math.max(1, img.windowWidth)
      const low = img.windowCenter - ww / 2
      let brightSum = 0
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (dx * dx + dy * dy > 18) continue
          const nx = anchorDet.center.x + (dx / 4) * rProbe
          const ny = anchorDet.center.y + (dy / 4) * rProbe
          let v = Math.max(0, Math.min(1, (sampleBilinear(img, nx, ny) - low) / ww))
          if (img.invert) v = 1 - v
          if (v > 0.38) brightSum += v
        }
      }
      // Restrict ED to start/end of R-R, ES to 22%..58% of R-R (physiological systole window!)
      const frac = p / anchorPhases.length
      if ((frac <= 0.15 || frac >= 0.88) && brightSum > maxScore) {
        maxScore = brightSum
        edPhase = p
      }
      if (frac >= 0.22 && frac <= 0.58 && brightSum < minScore) {
        minScore = brightSum
        esPhase = p
      }
    }
  }

  // Step 3: Segment anchor slice, then propagate outward to Basal (0) and Apical (nSlices-1)
  const contours: SlicePhaseContours[] = new Array(nSlices)
  const sliceConfidences = new Array<number>(nSlices).fill(0)
  const edBrightFracs = new Array<number>(nSlices).fill(0)
  const esBrightFracs = new Array<number>(nSlices).fill(0)

  const measureCavityBrightFraction = (img: ParsedDicomImage, center: Point2D, rNorm: number): number => {
    const ww = Math.max(1, img.windowWidth)
    const low = img.windowCenter - ww / 2
    const rProbe = Math.max(0.028, rNorm * 0.95)
    let bright = 0
    let total = 0
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (dx * dx + dy * dy > 10) continue
        total++
        const nx = center.x + (dx / 3) * rProbe
        const ny = center.y + (dy / 3) * rProbe
        let v = Math.max(0, Math.min(1, (sampleBilinear(img, nx, ny) - low) / ww))
        if (img.invert) v = 1 - v
        if (v > 0.36) bright++
      }
    }
    return total > 0 ? bright / total : 0
  }

  const processSlice = (sIdx: number, prior: Point2D, priorR: number): { center: Point2D; radiusNorm: number } => {
    const phases = grid[sIdx]
    const edImg = phases[edPhase % phases.length]
    const esImg = phases[esPhase % phases.length]
    const sMotion = phases.length >= 4 ? computeTemporalMotionMap(phases) : null

    const det =
      sIdx === anchorSlice && manualSeed
        ? { center: manualSeed, radiusNorm: priorR, confidence: 0.95 }
        : detectLvCenterAndRadius(edImg, sMotion, prior)

    // Gently blend detected center with prior center for smooth 3D ventricular axis continuity
    const blendedCenter: Point2D =
      sIdx === anchorSlice
        ? det.center
        : {
            x: Number((det.center.x * 0.72 + prior.x * 0.28).toFixed(4)),
            y: Number((det.center.y * 0.72 + prior.y * 0.28).toFixed(4)),
          }

    const edContours = segmentSliceFromLvSeed(edImg, blendedCenter, det.radiusNorm, false, sMotion)
    const esContours = segmentSliceFromLvSeed(esImg, blendedCenter, det.radiusNorm * 0.72, true, sMotion)

    sliceConfidences[sIdx] = det.confidence
    edBrightFracs[sIdx] = measureCavityBrightFraction(edImg, blendedCenter, det.radiusNorm)
    esBrightFracs[sIdx] = measureCavityBrightFraction(esImg, blendedCenter, det.radiusNorm)

    contours[sIdx] = {
      ed: edContours,
      es: esContours,
      included: true,
      lvCenter: blendedCenter,
    }
    return { center: blendedCenter, radiusNorm: det.radiusNorm }
  }

  const anchorResult = processSlice(anchorSlice, anchorDet.center, anchorDet.radiusNorm)

  // Propagate toward Basal (index 0)
  let curCenter = anchorResult.center
  let curR = anchorResult.radiusNorm
  for (let s = anchorSlice - 1; s >= 0; s--) {
    const res = processSlice(s, curCenter, curR)
    curCenter = res.center
    curR = res.radiusNorm
  }

  // Propagate toward Apical (index nSlices - 1)
  curCenter = anchorResult.center
  curR = anchorResult.radiusNorm
  for (let s = anchorSlice + 1; s < nSlices; s++) {
    const res = processSlice(s, curCenter, curR)
    curCenter = res.center
    curR = res.radiusNorm
  }

  // Step 4: Circle cvi42-style Contiguous Ventricular Extent Detection (Basal atrial/valve plane & Apical cap)
  // Walk inward from BOTH ends and exclude contiguous non-LV slices (atria expanding in systole or lung/cap beyond apex)
  if (nSlices >= 8) {
    const midCenter = Math.floor(nSlices / 2)
    const midConfs = [
      sliceConfidences[Math.max(0, midCenter - 1)],
      sliceConfidences[midCenter],
      sliceConfidences[Math.min(nSlices - 1, midCenter + 1)],
    ].sort((a, b) => a - b)
    const refConf = Math.max(0.28, midConfs[1] ?? anchorDet.confidence)
    const maxOuterCheck = Math.min(3, Math.floor(nSlices * 0.24))
    const minIncludedSlices = Math.max(4, Math.ceil(nSlices * 0.5))
    let includedCount = nSlices

    // Walk inward from Basal end (Slice 0 -> 1 -> 2): reject LA / Aortic Root above mitral valve plane
    for (let s = 0; s < maxOuterCheck && includedCount > minIncludedSlices; s++) {
      const hasPhases = grid[s].length >= 6
      const lowRing = sliceConfidences[s] < Math.max(0.22, refConf * 0.42)
      const noCavity = edBrightFracs[s] < 0.14
      const atrialExpansion =
        hasPhases &&
        esBrightFracs[s] > edBrightFracs[s] * 1.04 &&
        sliceConfidences[s] < refConf * 0.72
      if (lowRing || noCavity || atrialExpansion) {
        contours[s].included = false
        includedCount--
      } else {
        break
      }
    }

    // Walk inward from Apical end (Slice N-1 -> N-2 -> N-3): reject solid apical cap / diaphragm / lung
    for (let s = nSlices - 1; s >= nSlices - maxOuterCheck && includedCount > minIncludedSlices; s--) {
      const lowRing = sliceConfidences[s] < Math.max(0.22, refConf * 0.40)
      const noCavity = edBrightFracs[s] < 0.14
      if (lowRing || noCavity) {
        contours[s].included = false
        includedCount--
      } else {
        break
      }
    }
  }

  return { contours, edPhase, esPhase, lvCenter: anchorResult.center }
}

/**
 * Derive real regional AHA 17-segment Wall Thickness (mm) & Wall Thickening (%) directly from
 * the patient's actual LV Endo & LV Epi contours across Basal, Mid, and Apical slices!
 */
export function computeRealAhaSegmentsFromContours(
  saxContours: SlicePhaseContours[],
  fovMm: number,
  fallbackSegments: AhaSegmentData[]
): AhaSegmentData[] {
  const includedSlices = saxContours.filter((s) => s.included !== false)
  if (includedSlices.length === 0) return fallbackSegments

  const n = includedSlices.length
  const basalSlice = includedSlices[Math.min(n - 1, Math.floor(n * 0.2))]
  const midSlice = includedSlices[Math.min(n - 1, Math.floor(n * 0.5))]
  const apicalSlice = includedSlices[Math.min(n - 1, Math.floor(n * 0.8))]

  const sectorThicknessMm = (c: SliceContours, startDeg: number, endDeg: number): number => {
    const cx = c.lvEndo.reduce((a, p) => a + p.x, 0) / Math.max(1, c.lvEndo.length)
    const cy = c.lvEndo.reduce((a, p) => a + p.y, 0) / Math.max(1, c.lvEndo.length)
    let sum = 0
    let cnt = 0
    for (let i = 0; i < c.lvEndo.length; i++) {
      const pEn = c.lvEndo[i]
      const pEp = c.lvEpi[i]
      if (!pEp) continue
      // Radiological angle: 0 deg = top (Anterior), counter-clockwise = Septal
      const deg = ((Math.atan2(pEn.x - cx, -(pEn.y - cy)) * 180) / Math.PI + 360) % 360
      const inArc = startDeg <= endDeg ? deg >= startDeg && deg <= endDeg : deg >= startDeg || deg <= endDeg
      if (inArc) {
        const thickMm = Math.hypot(pEp.x - pEn.x, pEp.y - pEn.y) * fovMm
        sum += thickMm
        cnt++
      }
    }
    if (cnt === 0) {
      // Fallback mean wall thickness on slice
      const all = c.lvEndo.map((p, i) => Math.hypot((c.lvEpi[i]?.x ?? p.x) - p.x, (c.lvEpi[i]?.y ?? p.y) - p.y) * fovMm)
      return all.reduce((a, b) => a + b, 0) / Math.max(1, all.length)
    }
    return sum / cnt
  }

  // Standard 6-sector angular mapping (0 = Ant, 60 = AntLat, 120 = InfLat, 180 = Inf, 240 = InfSep, 300 = AntSep)
  const sixArcs: [number, number][] = [
    [330, 30],  // 1/7 Anterior
    [270, 330], // 2/8 Anteroseptal
    [210, 270], // 3/9 Inferoseptal
    [150, 210], // 4/10 Inferior
    [90, 150],  // 5/11 Inferolateral
    [30, 90],   // 6/12 Anterolateral
  ]
  const fourArcs: [number, number][] = [
    [315, 45],  // 13 Apical Anterior
    [225, 315], // 14 Apical Septal
    [135, 225], // 15 Apical Inferior
    [45, 135],  // 16 Apical Lateral
  ]

  return fallbackSegments.map((seg) => {
    let slice = midSlice
    let arc: [number, number] = [0, 360]
    if (seg.id <= 6) {
      slice = basalSlice
      arc = sixArcs[seg.id - 1]
    } else if (seg.id <= 12) {
      slice = midSlice
      arc = sixArcs[seg.id - 7]
    } else if (seg.id <= 16) {
      slice = apicalSlice
      arc = fourArcs[seg.id - 13]
    } else {
      slice = apicalSlice
      arc = [0, 360]
    }

    const edMm = Math.max(3.5, Math.min(28, Number(sectorThicknessMm(slice.ed, arc[0], arc[1]).toFixed(1))))
    const esMm = Math.max(edMm * 0.95, Math.min(34, Number(sectorThicknessMm(slice.es, arc[0], arc[1]).toFixed(1))))
    const thickeningPct = Math.max(0, Math.min(120, Math.round(((esMm - edMm) / Math.max(1, edMm)) * 100)))
    const motionScore: 1 | 2 | 3 | 4 = thickeningPct >= 38 ? 1 : thickeningPct >= 18 ? 2 : 3

    return {
      ...seg,
      wallThicknessEdMm: edMm,
      wallThicknessEsMm: esMm,
      wallThickeningPct: thickeningPct,
      motionScore,
    }
  })
}

export interface SaxAxisSample {
  sliceLocation: number
  worldCenterMm: [number, number, number] | null
  normCenter: Point2D
  endoRadiusMm: number
  included: boolean
}

export interface SaxReferenceAxis {
  samples: SaxAxisSample[]
  midNormCenter: Point2D
  midEndoRadiusMm: number
}

/** Convert normalized (0..1) image point to 3D DICOM patient coordinates (mm) via IPP + IOP */
export function normalizedToWorld3D(img: ParsedDicomImage, pt: Point2D): [number, number, number] | null {
  if (!img.ipp || !img.iop) return null
  const [ox, oy, oz] = img.ipp
  const [rx, ry, rz, cx, cy, cz] = img.iop
  const rowSpacingY = img.pixelSpacingMm[0] || 1.35
  const colSpacingX = img.pixelSpacingMm[1] || 1.35
  const uMm = pt.x * img.columns * colSpacingX
  const vMm = pt.y * img.rows * rowSpacingY
  return [
    ox + uMm * rx + vMm * cx,
    oy + uMm * ry + vMm * cy,
    oz + uMm * rz + vMm * cz,
  ]
}

/** Project a 3D DICOM patient coordinate (mm) into a target slice's normalized (0..1) image space */
export function world3DToNormalized(img: ParsedDicomImage, worldPt: [number, number, number]): Point2D | null {
  if (!img.ipp || !img.iop) return null
  const [ox, oy, oz] = img.ipp
  const [rx, ry, rz, cx, cy, cz] = img.iop
  const rowSpacingY = img.pixelSpacingMm[0] || 1.35
  const colSpacingX = img.pixelSpacingMm[1] || 1.35
  const dx = worldPt[0] - ox
  const dy = worldPt[1] - oy
  const dz = worldPt[2] - oz
  const uMm = dx * rx + dy * ry + dz * rz
  const vMm = dx * cx + dy * cy + dz * cz
  const nx = uMm / Math.max(1, img.columns * colSpacingX)
  const ny = vMm / Math.max(1, img.rows * rowSpacingY)
  if (nx < 0.08 || nx > 0.92 || ny < 0.08 || ny > 0.92) return null
  return { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) }
}

/** Build the 3D patient-space LV axis from the segmented SAX Cine stack (Circle cvi42 co-registration!) */
export function buildSaxReferenceAxis(
  saxSeries: DicomSeries,
  saxContours: SlicePhaseContours[]
): SaxReferenceAxis | null {
  const grid =
    saxSeries.dicomGrid && saxSeries.dicomGrid.length > 0
      ? saxSeries.dicomGrid
      : (saxSeries.dicomImages ?? []).map((img) => [img])
  if (grid.length === 0 || saxContours.length === 0) return null

  const samples: SaxAxisSample[] = []
  for (let i = 0; i < Math.min(grid.length, saxContours.length); i++) {
    const img = grid[i][0]
    const sc = saxContours[i]
    const pts = sc.ed.lvEndo
    if (!img || pts.length < 3) continue
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length
    const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length
    const fovX = Math.max(120, img.columns * (img.pixelSpacingMm[1] || 1.35))
    const fovY = Math.max(120, img.rows * (img.pixelSpacingMm[0] || 1.35))
    const avgRMm =
      pts.reduce((a, p) => a + Math.hypot((p.x - cx) * fovX, (p.y - cy) * fovY), 0) / pts.length

    samples.push({
      sliceLocation: img.sliceLocation,
      worldCenterMm: normalizedToWorld3D(img, { x: cx, y: cy }),
      normCenter: { x: Number(cx.toFixed(4)), y: Number(cy.toFixed(4)) },
      endoRadiusMm: Math.max(11, Math.min(38, avgRMm)),
      included: sc.included !== false,
    })
  }
  if (samples.length === 0) return null
  const mid = samples[Math.floor(samples.length / 2)]
  return {
    samples,
    midNormCenter: mid.normCenter,
    midEndoRadiusMm: mid.endoRadiusMm,
  }
}

/** Check whether a slice uses Black-Blood contrast (dark LV cavity surrounded by bright gray myocardium, e.g. T2 SSFSE BB / STIR) */
function isBlackBloodSlice(
  series: DicomSeries,
  img: ParsedDicomImage,
  center: Point2D,
  endoRadiusMm: number
): boolean {
  const name = `${series.title} ${series.protocol}`.toLowerCase()
  if (/(\bbb\b|black\s*blood|ssfse|haste|\bstir\b|double\s*ir|triple\s*ir|\bdir\b|\btir\b|\bfse\b)/.test(name)) {
    return true
  }
  // Also auto-detect empirically from pixel polarity at the 3D-projected LV center!
  const fovX = Math.max(120, img.columns * (img.pixelSpacingMm[1] || 1.35))
  const fovY = Math.max(120, img.rows * (img.pixelSpacingMm[0] || 1.35))
  const ww = Math.max(1, img.windowWidth)
  const low = img.windowCenter - ww / 2
  const nv = (nx: number, ny: number) => {
    let v = Math.max(0, Math.min(1, (sampleBilinear(img, nx, ny) - low) / ww))
    if (img.invert) v = 1 - v
    return v
  }
  let innerSum = 0
  let ringSum = 0
  for (let i = 0; i < 12; i++) {
    const th = (i / 12) * Math.PI * 2
    innerSum += nv(center.x + (Math.cos(th) * endoRadiusMm * 0.45) / fovX, center.y + (Math.sin(th) * endoRadiusMm * 0.45) / fovY)
    ringSum += nv(center.x + (Math.cos(th) * (endoRadiusMm + 5)) / fovX, center.y + (Math.sin(th) * (endoRadiusMm + 5)) / fovY)
  }
  return innerSum / 12 < ringSum / 12 - 0.06
}

/**
 * Dedicated Black-Blood (T2 SSFSE BB / STIR / DIR / HASTE) LV Endo & LV Epi Contour Tracker:
 * LV Endocardium = BLACK cavity -> BRIGHT gray myocardium (positive radial gradient!)
 * LV Epicardium  = BRIGHT gray myocardium -> DARK lung/fat-suppressed pericardium (negative radial gradient!)
 */
function segmentBlackBloodFromSeed(
  img: ParsedDicomImage,
  seed: Point2D,
  estEndoMm: number
): SliceContours {
  const fovXMm = Math.max(120, img.columns * (img.pixelSpacingMm[1] || 1.35))
  const fovYMm = Math.max(120, img.rows * (img.pixelSpacingMm[0] || 1.35))
  const mmToNormX = 1 / fovXMm
  const mmToNormY = 1 / fovYMm

  const ww = Math.max(1, img.windowWidth)
  const low = img.windowCenter - ww / 2
  const normVal = (nx: number, ny: number) => {
    let v = Math.max(0, Math.min(1, (sampleBilinear(img, nx, ny) - low) / ww))
    if (img.invert) v = 1 - v
    return v
  }

  // Refine center slightly within +-8mm around 3D-projected seed by finding the darkest cavity centroid surrounded by bright ring
  let bestSeed = seed
  let bestCScore = -Infinity
  const stepN = 2.5 * mmToNormX
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const cx = seed.x + dx * stepN
      const cy = seed.y + dy * stepN
      let inner = 0
      let ring = 0
      for (let k = 0; k < 12; k++) {
        const th = (k / 12) * Math.PI * 2
        inner += normVal(cx + Math.cos(th) * estEndoMm * 0.55 * mmToNormX, cy + Math.sin(th) * estEndoMm * 0.55 * mmToNormY)
        ring += normVal(cx + Math.cos(th) * (estEndoMm + 5.5) * mmToNormX, cy + Math.sin(th) * (estEndoMm + 5.5) * mmToNormY)
      }
      const sc = (ring - inner) / 12 - Math.hypot(dx, dy) * 0.015
      if (sc > bestCScore) {
        bestCScore = sc
        bestSeed = { x: Number(cx.toFixed(4)), y: Number(cy.toFixed(4)) }
      }
    }
  }

  const nRays = 32
  const nSteps = 22
  const minEndoMm = Math.max(8, estEndoMm - 10)
  const maxEndoMm = Math.min(40, estEndoMm + 11)
  const stepMm = (maxEndoMm - minEndoMm) / (nSteps - 1)
  const endoCost: number[][] = []

  for (let i = 0; i < nRays; i++) {
    const th = (i / nRays) * Math.PI * 2
    const cos = Math.cos(th)
    const sin = Math.sin(th)
    const scores = new Array<number>(nSteps).fill(0)
    for (let s = 0; s < nSteps; s++) {
      const rMm = minEndoMm + s * stepMm
      const vIn = normVal(bestSeed.x + cos * (rMm - 2.4) * mmToNormX, bestSeed.y + sin * (rMm - 2.4) * mmToNormY)
      const vOut = normVal(bestSeed.x + cos * (rMm + 2.6) * mmToNormX, bestSeed.y + sin * (rMm + 2.6) * mmToNormY)
      // Black-blood endo boundary: DARK inside -> BRIGHTER myocardium outside!
      const rise = vOut - vIn
      const priorR = Math.exp(-Math.pow((rMm - estEndoMm) / 7.5, 2))
      scores[s] = rise * 2.4 + priorR * 0.65
    }
    endoCost.push(scores)
  }

  const endoPath = circularDynamicEdgePath(endoCost, 0.25)
  const smoothEndoMm = smoothPolarRadii(
    endoPath.map((idx) => minEndoMm + idx * stepMm),
    3
  )

  const wallMinMm = 5.5
  const wallMaxMm = 15.5
  const wallSteps = 16
  const wallStepMm = (wallMaxMm - wallMinMm) / (wallSteps - 1)
  const epiCost: number[][] = []

  for (let i = 0; i < nRays; i++) {
    const th = (i / nRays) * Math.PI * 2
    const cos = Math.cos(th)
    const sin = Math.sin(th)
    const rEndo = smoothEndoMm[i]
    const scores = new Array<number>(wallSteps).fill(0)
    for (let s = 0; s < wallSteps; s++) {
      const wMm = wallMinMm + s * wallStepMm
      const rEpi = rEndo + wMm
      const vMyo = normVal(bestSeed.x + cos * (rEpi - 2.2) * mmToNormX, bestSeed.y + sin * (rEpi - 2.2) * mmToNormY)
      const vOut = normVal(bestSeed.x + cos * (rEpi + 2.5) * mmToNormX, bestSeed.y + sin * (rEpi + 2.5) * mmToNormY)
      // Black-blood epi boundary: BRIGHT gray myocardium -> DARK lung / RV black blood!
      const drop = vMyo - vOut
      const priorW = Math.exp(-Math.pow((wMm - 9.2) / 3.8, 2))
      scores[s] = Math.max(0, drop) * 2.0 + priorW * 0.75
    }
    epiCost.push(scores)
  }

  const epiPath = circularDynamicEdgePath(epiCost, 0.28)
  const smoothWallMm = smoothPolarRadii(
    epiPath.map((idx) => wallMinMm + idx * wallStepMm),
    2
  )
  const smoothEpiMm = smoothEndoMm.map((r, i) => r + Math.max(4.5, smoothWallMm[i]))

  const lvEndo: Point2D[] = []
  const lvEpi: Point2D[] = []
  for (let k = 0; k < 16; k++) {
    const i = k * 2
    const th = (i / nRays) * Math.PI * 2
    lvEndo.push({
      x: Number(Math.max(0.03, Math.min(0.97, bestSeed.x + Math.cos(th) * smoothEndoMm[i] * mmToNormX)).toFixed(4)),
      y: Number(Math.max(0.03, Math.min(0.97, bestSeed.y + Math.sin(th) * smoothEndoMm[i] * mmToNormY)).toFixed(4)),
    })
    lvEpi.push({
      x: Number(Math.max(0.03, Math.min(0.97, bestSeed.x + Math.cos(th) * smoothEpiMm[i] * mmToNormX)).toFixed(4)),
      y: Number(Math.max(0.03, Math.min(0.97, bestSeed.y + Math.sin(th) * smoothEpiMm[i] * mmToNormY)).toFixed(4)),
    })
  }

  return { lvEndo, lvEpi, rvEndo: [] }
}

/**
 * Segment a non-cine SAX-plane series (SA Stack MDE/LGE, Black-Blood T2, T1/T2/T2* Maps, REST/STRESS PERFUSION)
 * using Circle cvi42-style 3D DICOM World Co-Registration from SAX Cine so contours NEVER jump to kidney, bowel, or chest fat!
 */
export function segmentStaticSaxSeries(
  series: DicomSeries,
  manualSeed?: Point2D,
  seedSliceIdx?: number,
  saxRef?: SaxReferenceAxis | null
): SlicePhaseContours[] {
  const grid =
    series.dicomGrid && series.dicomGrid.length > 0
      ? series.dicomGrid
      : (series.dicomImages ?? []).map((img) => [img])

  const nSlices = Math.max(1, grid.length)
  const anchorSlice =
    seedSliceIdx !== undefined
      ? Math.max(0, Math.min(nSlices - 1, seedSliceIdx))
      : Math.floor(nSlices / 2)

  const pickReferenceFrame = (frames: ParsedDicomImage[]): ParsedDicomImage => {
    if (frames.length <= 2) return frames[0]
    if (series.type === 'PERFUSION') {
      let bestFrame = frames[Math.floor(frames.length * 0.55)]
      let bestSpread = -1
      for (let i = Math.floor(frames.length * 0.25); i < Math.min(frames.length, Math.floor(frames.length * 0.85)); i++) {
        const f = frames[i]
        const spread = f.maxPixel - f.minPixel
        if (spread > bestSpread) {
          bestSpread = spread
          bestFrame = f
        }
      }
      return bestFrame
    }
    return frames[0]
  }

  // Helper: project closest 3D SAX Cine LV axis sample into target image slice!
  const getCoRegisteredPrior = (refImg: ParsedDicomImage, sliceIdx: number): { center: Point2D; radiusMm: number; included: boolean } | null => {
    if (!saxRef || saxRef.samples.length === 0) return null

    // Compute slice normal of target image if IPP & IOP are available for exact 3D plane-to-plane matching
    let refNormal: [number, number, number] | null = null
    if (refImg.ipp && refImg.iop) {
      const [rx, ry, rz, cx, cy, cz] = refImg.iop
      refNormal = [ry * cz - rz * cy, rz * cx - rx * cz, rx * cy - ry * cx]
    }

    let closest = saxRef.samples[Math.min(saxRef.samples.length - 1, Math.round((sliceIdx / Math.max(1, nSlices - 1)) * (saxRef.samples.length - 1)))]
    let bestDist = Infinity
    for (const s of saxRef.samples) {
      let d: number
      if (refNormal && refImg.ipp && s.worldCenterMm) {
        const dx = s.worldCenterMm[0] - refImg.ipp[0]
        const dy = s.worldCenterMm[1] - refImg.ipp[1]
        const dz = s.worldCenterMm[2] - refImg.ipp[2]
        d = Math.abs(dx * refNormal[0] + dy * refNormal[1] + dz * refNormal[2])
      } else {
        d = Math.abs(s.sliceLocation - refImg.sliceLocation)
      }
      if (d < bestDist) {
        bestDist = d
        closest = s
      }
    }

    // If slice is beyond the SAX Cine ventricular span (> 14mm out-of-plane), mark excluded
    const withinVentricularBounds = closest.included && bestDist <= 14

    // Prefer exact 3D IPP/IOP world projection (handles FOV 300mm vs 340mm vs 370mm automatically!)
    if (closest.worldCenterMm) {
      const projected = world3DToNormalized(refImg, closest.worldCenterMm)
      if (projected) {
        return { center: projected, radiusMm: closest.endoRadiusMm, included: withinVentricularBounds }
      }
    }
    return { center: closest.normCenter, radiusMm: closest.endoRadiusMm, included: withinVentricularBounds }
  }

  const anchorImg = pickReferenceFrame(grid[anchorSlice])
  const anchorPrior = !manualSeed ? getCoRegisteredPrior(anchorImg, anchorSlice) : null
  const anchorFovX = Math.max(120, anchorImg.columns * (anchorImg.pixelSpacingMm[1] || 1.35))

  const anchorCenter: Point2D = manualSeed
    ? manualSeed
    : anchorPrior
      ? anchorPrior.center
      : detectLvCenterAndRadius(anchorImg, null).center

  const anchorRadiusMm = anchorPrior?.radiusMm ?? 23

  const contours: SlicePhaseContours[] = new Array(nSlices)
  for (let s = 0; s < nSlices; s++) {
    const refImg = pickReferenceFrame(grid[s])
    const fovX = Math.max(120, refImg.columns * (refImg.pixelSpacingMm[1] || 1.35))
    const prior = !manualSeed ? getCoRegisteredPrior(refImg, s) : null

    const seedCenter = manualSeed
      ? manualSeed
      : prior
        ? prior.center
        : anchorCenter

    const estRadiusMm = prior?.radiusMm ?? anchorRadiusMm
    const blackBlood = isBlackBloodSlice(series, refImg, seedCenter, estRadiusMm)

    let staticContour: SliceContours
    let finalCenter = seedCenter

    if (blackBlood) {
      staticContour = segmentBlackBloodFromSeed(refImg, seedCenter, estRadiusMm)
      const cx = staticContour.lvEndo.reduce((a, p) => a + p.x, 0) / Math.max(1, staticContour.lvEndo.length)
      const cy = staticContour.lvEndo.reduce((a, p) => a + p.y, 0) / Math.max(1, staticContour.lvEndo.length)
      finalCenter = { x: Number(cx.toFixed(4)), y: Number(cy.toFixed(4)) }
    } else {
      // Bright-blood MDE/LGE or Perfusion: refine ONLY within tight +-10mm breath-hold window around 3D-projected LV center!
      const refined = prior || manualSeed
        ? { center: seedCenter, radiusNorm: estRadiusMm / fovX }
        : detectLvCenterAndRadius(refImg, null, anchorCenter)
      finalCenter = refined.center
      staticContour = segmentSliceFromLvSeed(refImg, finalCenter, refined.radiusNorm, false)
    }

    contours[s] = {
      ed: staticContour,
      es: staticContour,
      included: prior ? prior.included : true,
      lvCenter: finalCenter,
    }
  }
  void anchorFovX
  return contours
}

/** Extract real patient First-Pass Perfusion Signal Intensity vs Time curve from a loaded PERFUSION DICOM series */
export function extractRealPerfusionCurves(
  series: DicomSeries,
  contours: SlicePhaseContours[]
): { timeS: number[]; myoSi: number[]; aifSi: number[] } | null {
  if (!series.dicomGrid || series.dicomGrid.length === 0) return null
  const midIdx = Math.floor(series.dicomGrid.length / 2)
  const frames = series.dicomGrid[midIdx]
  if (!frames || frames.length < 4) return null

  const c = contours[Math.min(contours.length - 1, midIdx)]
  if (!c || c.ed.lvEndo.length < 3 || c.ed.lvEpi.length < 3) return null

  const cx = c.ed.lvEndo.reduce((a, p) => a + p.x, 0) / c.ed.lvEndo.length
  const cy = c.ed.lvEndo.reduce((a, p) => a + p.y, 0) / c.ed.lvEndo.length
  const midMyoPts = c.ed.lvEndo.map((p, i) => {
    const ep = c.ed.lvEpi[i] ?? p
    return { x: (p.x + ep.x) / 2, y: (p.y + ep.y) / 2 }
  })

  const t0 = frames[0].triggerTime || 0
  const timeS: number[] = []
  const myoSi: number[] = []
  const aifSi: number[] = []

  for (let i = 0; i < frames.length; i++) {
    const img = frames[i]
    const dtSec = img.triggerTime > t0 ? (img.triggerTime - t0) / 1000 : i * 1.1
    timeS.push(Number(dtSec.toFixed(1)))
    const aifVal = sampleBilinear(img, cx, cy)
    let myoSum = 0
    for (const pt of midMyoPts) myoSum += sampleBilinear(img, pt.x, pt.y)
    aifSi.push(Number(Math.max(0, aifVal).toFixed(1)))
    myoSi.push(Number(Math.max(0, myoSum / midMyoPts.length).toFixed(1)))
  }
  return { timeS, myoSi, aifSi }
}


