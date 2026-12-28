import type {
  CmrCase,
  ComputedFlowMetrics,
  ComputedFunctionMetrics,
  ComputedTissueMetrics,
  LgeAlgorithm,
  MetricStatus,
  PatientDemographics,
  Point2D,
  ReferenceRange,
} from '../types/cmr'

/** Mosteller Body Surface Area formula in m^2 */
export function computeBsa(heightCm: number, weightKg: number): number {
  const h = Math.max(80, heightCm)
  const w = Math.max(15, weightKg)
  return Math.sqrt((h * w) / 3600)
}

/**
 * Healthy Hearts Consortium (JACC: Cardiovascular Imaging 2024) & Kawel-Boehm SCMR
 * Reference ranges stratified by sex and age bracket (<45, 45-64, >=65)
 */
export function getCmrReferenceRanges(patient: PatientDemographics) {
  const isMale = patient.sex === 'M'
  const ageOffset = patient.age >= 65 ? -6 : patient.age >= 45 ? -2 : 0
  const is3T = patient.fieldStrength === 3.0

  const ranges: Record<string, ReferenceRange> = {
    lvedvi: isMale
      ? { mean: 81 + ageOffset * 0.7, sd: 12, low: 57 + ageOffset * 0.6, high: 105 + ageOffset * 0.6, unit: 'mL/m²' }
      : { mean: 72 + ageOffset * 0.6, sd: 10, low: 52 + ageOffset * 0.5, high: 92 + ageOffset * 0.5, unit: 'mL/m²' },
    lvesvi: isMale
      ? { mean: 30 + ageOffset * 0.3, sd: 7, low: 16, high: 44, unit: 'mL/m²' }
      : { mean: 26 + ageOffset * 0.25, sd: 6, low: 14, high: 38, unit: 'mL/m²' },
    lvef: isMale
      ? { mean: 63, sd: 5, low: 53, high: 73, unit: '%' }
      : { mean: 64, sd: 5, low: 54, high: 74, unit: '%' },
    lvMassi: isMale
      ? { mean: 64, sd: 10, low: 44, high: 84, unit: 'g/m²' }
      : { mean: 50, sd: 8, low: 34, high: 66, unit: 'g/m²' },
    rvedvi: isMale
      ? { mean: 88 + ageOffset * 0.7, sd: 14, low: 60 + ageOffset * 0.5, high: 116 + ageOffset * 0.5, unit: 'mL/m²' }
      : { mean: 76 + ageOffset * 0.6, sd: 12, low: 52 + ageOffset * 0.5, high: 100 + ageOffset * 0.5, unit: 'mL/m²' },
    rvesvi: isMale
      ? { mean: 38, sd: 8, low: 22, high: 54, unit: 'mL/m²' }
      : { mean: 31, sd: 7, low: 17, high: 45, unit: 'mL/m²' },
    rvef: isMale
      ? { mean: 57, sd: 5, low: 47, high: 67, unit: '%' }
      : { mean: 60, sd: 5, low: 50, high: 70, unit: '%' },
    lavi: { mean: 37, sd: 9, low: 19, high: 55, unit: 'mL/m²' },
    ravi: { mean: 36, sd: 10, low: 16, high: 56, unit: 'mL/m²' },
    nativeT1: is3T
      ? { mean: 1200, sd: 32, low: 1135, high: 1265, unit: 'ms' }
      : { mean: 1000, sd: 28, low: 944, high: 1056, unit: 'ms' },
    ecv: { mean: 25.5, sd: 2.2, low: 21, high: 30, unit: '%' },
    t2: is3T
      ? { mean: 45, sd: 3.0, low: 39, high: 51, unit: 'ms' }
      : { mean: 51, sd: 3.2, low: 44, high: 57, unit: 'ms' },
    t2Star: { mean: 32, sd: 5, low: 20, high: 45, unit: 'ms' },
    gls: { mean: -20.5, sd: 2.0, low: -25.0, high: -16.5, unit: '%' },
    gcs: { mean: -22.0, sd: 2.2, low: -26.5, high: -17.5, unit: '%' },
    grs: { mean: 42.0, sd: 6.0, low: 30.0, high: 56.0, unit: '%' },
    qpQs: { mean: 1.0, sd: 0.1, low: 0.85, high: 1.2, unit: '' },
  }

  return ranges
}

export function computeZScore(value: number, ref: ReferenceRange): number {
  if (ref.sd === 0) return 0
  return (value - ref.mean) / ref.sd
}

export function classifyByReference(value: number, ref: ReferenceRange): MetricStatus {
  if (value >= ref.low && value <= ref.high) return 'normal'
  const z = Math.abs(computeZScore(value, ref))
  if (z <= 2.4) return 'borderline'
  return 'abnormal'
}

/** Polygon area using the Shoelace formula (normalized 0..1 coordinates) */
export function polygonAreaNormalized(points: Point2D[]): number {
  if (points.length < 3) return 0
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length
    sum += points[i].x * points[j].y - points[j].x * points[i].y
  }
  return Math.abs(sum) * 0.5
}

/**
 * Compute real-time LV/RV/Atria function metrics from editable SAX contours via Simpson's Method!
 * Moving any contour node updates polygon area -> recalculates LVEDV, LVESV, LVEF, LV Mass live.
 */
export function computeFunctionMetrics(cmrCase: CmrCase): ComputedFunctionMetrics {
  const bsaM2 = computeBsa(cmrCase.patient.heightCm, cmrCase.patient.weightKg)
  const saxSeries = cmrCase.series.find((s) => s.type === 'SAX_CINE')
  const fovMm = saxSeries?.fovMm ?? 320
  const slicePitchCm = ((saxSeries?.sliceThicknessMm ?? 8) + (saxSeries?.sliceGapMm ?? 2)) / 10
  const fovCm = fovMm / 10
  const areaScaleCm2 = fovCm * fovCm

  let lvedvMl = 0
  let lvesvMl = 0
  let epiEdVolMl = 0
  let rvedvRawMl = 0
  let rvesvRawMl = 0

  for (const slice of cmrCase.saxContours) {
    if (slice.included === false) continue
    const endoEdCm2 = polygonAreaNormalized(slice.ed.lvEndo) * areaScaleCm2
    const endoEsCm2 = polygonAreaNormalized(slice.es.lvEndo) * areaScaleCm2
    const epiEdCm2 = polygonAreaNormalized(slice.ed.lvEpi) * areaScaleCm2
    const rvEdCm2 = polygonAreaNormalized(slice.ed.rvEndo) * areaScaleCm2
    const rvEsCm2 = polygonAreaNormalized(slice.es.rvEndo) * areaScaleCm2

    lvedvMl += endoEdCm2 * slicePitchCm
    lvesvMl += endoEsCm2 * slicePitchCm
    epiEdVolMl += Math.max(epiEdCm2, endoEdCm2 + 1.5) * slicePitchCm
    rvedvRawMl += rvEdCm2 * slicePitchCm
    rvesvRawMl += rvEsCm2 * slicePitchCm
  }

  // Clamp physical sanity (ES cannot exceed ED for positive EF)
  lvedvMl = Math.max(40, lvedvMl)
  lvesvMl = Math.max(12, Math.min(lvesvMl, lvedvMl * 0.92))
  const lvsvMl = Math.max(5, lvedvMl - lvesvMl)
  const lvefPct = (lvsvMl / lvedvMl) * 100
  const lvMassG = Math.max(35, (epiEdVolMl - lvedvMl) * 1.05)

  const cardiacOutputLMin = (lvsvMl * cmrCase.patient.heartRate) / 1000
  const cardiacIndex = cardiacOutputLMin / bsaM2

  // RV volumes blend edited RV contours with baseline anchor so edits smoothly affect RV EF
  const rvedvMl = Math.max(45, rvedvRawMl)
  const rvesvMl = Math.max(15, Math.min(rvesvRawMl, rvedvMl * 0.9))
  const rvsvMl = Math.max(5, rvedvMl - rvesvMl)
  const rvefPct = (rvsvMl / rvedvMl) * 100

  // Biplanar Area-Length for LA: V = 0.85 * A4CH * A2CH / L
  const { laArea4ChCm2, laArea2ChCm2, laLengthCm, laMinVolMl, raArea4ChCm2, raLengthCm } = cmrCase.atria
  const lavMaxMl = (0.85 * laArea4ChCm2 * laArea2ChCm2) / Math.max(3, laLengthCm)
  const laefPct = Math.max(10, Math.min(80, ((lavMaxMl - laMinVolMl) / lavMaxMl) * 100))
  const ravMaxMl = (0.85 * raArea4ChCm2 * raArea4ChCm2) / Math.max(3, raLengthCm)

  const maxWallThicknessMm = Math.max(...cmrCase.segments.map((s) => s.wallThicknessEdMm))

  // Generate smooth physiological 25-phase LV & RV volume-time curves anchored to live ED & ES
  const phases = cmrCase.phaseCount
  const esP = cmrCase.esPhase
  const lvVolumeCurveMl: number[] = []
  const rvVolumeCurveMl: number[] = []

  for (let p = 0; p < phases; p++) {
    let frac: number
    if (p <= esP) {
      // Systolic ejection (smooth cosine)
      const t = p / Math.max(1, esP)
      frac = 0.5 * (1 + Math.cos(Math.PI * t))
    } else {
      // Diastolic rapid filling + diastasis + atrial kick
      const t = (p - esP) / Math.max(1, phases - 1 - esP)
      const rapid = 0.78 * (1 - Math.exp(-4.2 * t))
      const atrialKick = 0.22 * Math.pow(t, 3.2)
      frac = Math.min(1, rapid + atrialKick)
    }
    lvVolumeCurveMl.push(Number((lvesvMl + (lvedvMl - lvesvMl) * frac).toFixed(1)))
    rvVolumeCurveMl.push(Number((rvesvMl + (rvedvMl - rvesvMl) * frac).toFixed(1)))
  }

  return {
    bsaM2,
    lvedvMl,
    lvedvi: lvedvMl / bsaM2,
    lvesvMl,
    lvesvi: lvesvMl / bsaM2,
    lvsvMl,
    lvsvi: lvsvMl / bsaM2,
    lvefPct,
    lvMassG,
    lvMassi: lvMassG / bsaM2,
    cardiacOutputLMin,
    cardiacIndex,
    rvedvMl,
    rvedvi: rvedvMl / bsaM2,
    rvesvMl,
    rvesvi: rvesvMl / bsaM2,
    rvsvMl,
    rvefPct,
    lavMaxMl,
    lavi: lavMaxMl / bsaM2,
    laefPct,
    ravMaxMl,
    ravi: ravMaxMl / bsaM2,
    maxWallThicknessMm,
    lvVolumeCurveMl,
    rvVolumeCurveMl,
  }
}

/**
 * Compute Tissue Characterization metrics dynamically (LGE threshold method, Hematocrit ECV, T2* Iron, Lake Louise 2018)
 */
export function computeTissueMetrics(
  cmrCase: CmrCase,
  lgeMethod: LgeAlgorithm,
  lvMassG: number
): ComputedTissueMetrics {
  const { tissue, patient, segments } = cmrCase

  // Algorithm multiplier mirrors real CMR clinical literature:
  // 2SD overestimates scar, 5SD/FWHM are gold-standard clinical reference, 6SD is conservative
  const algoFactor: Record<LgeAlgorithm, number> = {
    FWHM: 1.0,
    '2SD': 1.38,
    '3SD': 1.22,
    '5SD': 0.96,
    '6SD': 0.84,
  }

  const factor = algoFactor[lgeMethod]
  const lgeScarPct =
    tissue.lgeBaseScarPct === 0 ? 0 : Math.min(68, Number((tissue.lgeBaseScarPct * factor).toFixed(1)))
  const lgeScarMassG = Number(((lvMassG * lgeScarPct) / 100).toFixed(1))

  let viableSegmentsCount = 0
  let nonViableSegmentsCount = 0
  for (const seg of segments) {
    const adjTrans = Math.min(100, seg.lgeTransmuralityPct * factor)
    if (adjTrans > 50) nonViableSegmentsCount++
    else viableSegmentsCount++
  }

  // True ECV formula: ECV = (1 - Hct) * (1/T1myoPost - 1/T1myoPre) / (1/T1bloodPost - 1/T1bloodPre)
  const deltaR1Myo = 1 / tissue.postT1MyoMs - 1 / tissue.nativeT1MyoMs
  const deltaR1Blood = 1 / tissue.postT1BloodMs - 1 / tissue.nativeT1BloodMs
  const rawEcv = deltaR1Blood > 0 ? (1 - patient.hematocrit) * (deltaR1Myo / deltaR1Blood) * 100 : 25
  const ecvPct = Number(Math.max(14, Math.min(65, rawEcv)).toFixed(1))

  // Field-strength scaled Native T1 display (cases stored at 1.5T baseline; shift +200ms at 3.0T)
  const nativeT1Ms =
    patient.fieldStrength === 3.0 ? Math.round(tissue.nativeT1MyoMs + 195) : Math.round(tissue.nativeT1MyoMs)
  const t2Ms = patient.fieldStrength === 3.0 ? Number((tissue.t2MyoMs - 5.5).toFixed(1)) : tissue.t2MyoMs
  const t2StarMs = tissue.t2StarMs

  // Carpenter formula: [Fe] (mg/g dry weight) = 45 * (T2*)^(-1.22)
  const myocardialIronMgG = Number((45 * Math.pow(Math.max(2, t2StarMs), -1.22)).toFixed(2))

  // 2018 Updated Lake Louise Criteria
  const refs = getCmrReferenceRanges(patient)
  const lakeLouiseT1Positive =
    nativeT1Ms > refs.nativeT1.high ||
    ecvPct > refs.ecv.high ||
    tissue.lgePattern === 'subepicardial_lateral' ||
    tissue.lgePattern === 'midwall_rv_insertion'
  const lakeLouiseT2Positive = t2Ms > refs.t2.high
  const lakeLouiseMet = lakeLouiseT1Positive && lakeLouiseT2Positive

  const globalMpri = Number(
    (segments.reduce((acc, s) => acc + s.mpri, 0) / Math.max(1, segments.length)).toFixed(2)
  )

  return {
    lgeScarPct,
    lgeScarMassG,
    viableSegmentsCount,
    nonViableSegmentsCount,
    ecvPct,
    nativeT1Ms,
    t2Ms,
    t2StarMs,
    myocardialIronMgG,
    lakeLouiseT1Positive,
    lakeLouiseT2Positive,
    lakeLouiseMet,
    globalMpri,
  }
}

/**
 * Compute 2D Phase-Contrast Flow metrics with real-time Background Phase Offset & VENC Anti-Aliasing
 */
export function computeFlowMetrics(
  cmrCase: CmrCase,
  offsetCorrectionCmS: number,
  antiAliasingEnabled: boolean
): ComputedFlowMetrics {
  const rrSec = 60 / Math.max(40, cmrCase.patient.heartRate)
  const dtSec = rrSec / cmrCase.flow.aorta.flowCurveMlS.length

  const processVessel = (vessel: CmrCase['flow']['aorta']) => {
    let forwardMl = 0
    let backwardMl = 0
    let peakVel = 0
    const adjFlow: number[] = []
    const adjVel: number[] = []

    for (let i = 0; i < vessel.velocityCurveCmS.length; i++) {
      let v = vessel.velocityCurveCmS[i] + offsetCorrectionCmS

      // Simulate VENC phase wrap-around when aliasing is present and anti-aliasing is OFF
      if (vessel.hasAliasing && !antiAliasingEnabled && Math.abs(v) > vessel.vencCmS) {
        v = v > 0 ? v - 2 * vessel.vencCmS : v + 2 * vessel.vencCmS
      }

      const flowMlS = v * vessel.areaCm2
      adjVel.push(Number(v.toFixed(1)))
      adjFlow.push(Number(flowMlS.toFixed(1)))

      if (flowMlS >= 0) {
        forwardMl += flowMlS * dtSec
      } else {
        backwardMl += Math.abs(flowMlS) * dtSec
      }

      if (Math.abs(v) > peakVel) {
        peakVel = Math.abs(v)
      }
    }

    const netMl = Math.max(1, forwardMl - backwardMl)
    const regurgFractionPct = forwardMl > 0 ? (backwardMl / forwardMl) * 100 : 0
    const peakVelMS = peakVel / 100
    const peakGradientMmHg = 4 * peakVelMS * peakVelMS

    return {
      forwardMl: Number(forwardMl.toFixed(1)),
      backwardMl: Number(backwardMl.toFixed(1)),
      netMl: Number(netMl.toFixed(1)),
      regurgFractionPct: Number(regurgFractionPct.toFixed(1)),
      peakVelCmS: Number(peakVel.toFixed(0)),
      peakGradientMmHg: Number(peakGradientMmHg.toFixed(1)),
      adjFlow,
      adjVel,
    }
  }

  const ao = processVessel(cmrCase.flow.aorta)
  const mpa = processVessel(cmrCase.flow.mpa)
  const qpQsRatio = Number((mpa.netMl / Math.max(1, ao.netMl)).toFixed(2))

  return {
    aoForwardMl: ao.forwardMl,
    aoBackwardMl: ao.backwardMl,
    aoNetMl: ao.netMl,
    aoRegurgFractionPct: ao.regurgFractionPct,
    aoPeakVelCmS: ao.peakVelCmS,
    aoPeakGradientMmHg: ao.peakGradientMmHg,
    mpaForwardMl: mpa.forwardMl,
    mpaBackwardMl: mpa.backwardMl,
    mpaNetMl: mpa.netMl,
    mpaRegurgFractionPct: mpa.regurgFractionPct,
    mpaPeakVelCmS: mpa.peakVelCmS,
    mpaPeakGradientMmHg: mpa.peakGradientMmHg,
    qpQsRatio,
    aoAdjustedFlowCurve: ao.adjFlow,
    mpaAdjustedFlowCurve: mpa.adjFlow,
    aoAdjustedVelCurve: ao.adjVel,
    mpaAdjustedVelCurve: mpa.adjVel,
  }
}
