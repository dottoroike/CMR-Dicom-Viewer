import type {
  AhaSegmentData,
  CmrCase,
  DicomSeries,
  Point2D,
  SliceContours,
  SlicePhaseContours,
} from '../types/cmr'

/** Create an ellipse contour of 16 editable control points in normalized canvas space */
export function makeCircleContour(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  count = 16,
  asymmetry?: {
    septalBulge?: number
    anteriorThin?: number
    lateralBulge?: number
    crescent?: boolean
  }
): Point2D[] {
  const pts: Point2D[] = []
  for (let i = 0; i < count; i++) {
    const theta = (i / count) * Math.PI * 2
    let localRx = rx
    let localRy = ry

    // Septum is toward left-anterior (roughly 135..230 deg in radiological SAX orientation)
    const deg = ((theta * 180) / Math.PI + 360) % 360
    if (asymmetry?.septalBulge && deg >= 130 && deg <= 240) {
      const weight = Math.sin(((deg - 130) / 110) * Math.PI)
      localRx *= 1 + asymmetry.septalBulge * weight
      localRy *= 1 + asymmetry.septalBulge * 0.55 * weight
    }
    if (asymmetry?.anteriorThin && deg >= 220 && deg <= 325) {
      const weight = Math.sin(((deg - 220) / 105) * Math.PI)
      localRx *= 1 - asymmetry.anteriorThin * weight
      localRy *= 1 - asymmetry.anteriorThin * weight
    }
    if (asymmetry?.lateralBulge && (deg >= 325 || deg <= 60)) {
      localRx *= 1 + asymmetry.lateralBulge
    }

    if (asymmetry?.crescent) {
      // Realistic crescent-shaped Right Ventricle wrapping around LV septum (left side in SAX view)
      const angle = (i / count) * Math.PI * 2
      const xBase = cx + Math.cos(angle) * localRx
      const yBase = cy + Math.sin(angle) * localRy
      // Push right side of RV inward around LV septum to create authentic crescent
      const indent = Math.cos(angle) > 0.1 ? Math.cos(angle) * localRx * 0.62 : 0
      pts.push({
        x: Number((xBase - indent).toFixed(4)),
        y: Number(yBase.toFixed(4)),
      })
    } else {
      pts.push({
        x: Number((cx + Math.cos(theta) * localRx).toFixed(4)),
        y: Number((cy + Math.sin(theta) * localRy).toFixed(4)),
      })
    }
  }
  return pts
}

/** Generate 10 SAX slices (Basal -> Mid -> Apical) calibrated so Simpson's disk sum hits target EDV/ESV/Mass */
export function generateSaxContourStack(opts: {
  lvEdScale: number
  lvEsScale: number
  wallScale: number
  septalBulge?: number
  anteriorThin?: number
  rvEdScale: number
  rvEsScale: number
}): SlicePhaseContours[] {
  // Slice taper profile from Basal (0) -> Mid (4) -> Apical (9)
  const taper = [0.84, 0.96, 1.03, 1.05, 1.03, 0.97, 0.88, 0.76, 0.61, 0.44]
  const lvCx = 0.535
  const lvCy = 0.515
  const rvCx = 0.375
  const rvCy = 0.495

  return taper.map((t, idx) => {
    const baseEndoEdR = 0.089 * opts.lvEdScale * t
    const baseEndoEsR = 0.056 * opts.lvEsScale * t
    const wallEd = 0.026 * opts.wallScale * (0.85 + 0.15 * t)
    const wallEs = wallEd * (opts.anteriorThin ? 1.15 : 1.38)

    const rvEdRx = 0.088 * opts.rvEdScale * t * (idx > 7 ? 0.65 : 1)
    const rvEdRy = 0.125 * opts.rvEdScale * t * (idx > 7 ? 0.65 : 1)
    const rvEsRx = 0.062 * opts.rvEsScale * t * (idx > 7 ? 0.65 : 1)
    const rvEsRy = 0.095 * opts.rvEsScale * t * (idx > 7 ? 0.65 : 1)

    const ed: SliceContours = {
      lvEndo: makeCircleContour(lvCx, lvCy, baseEndoEdR, baseEndoEdR * 0.96),
      lvEpi: makeCircleContour(lvCx, lvCy, baseEndoEdR + wallEd, (baseEndoEdR + wallEd) * 0.97, 16, {
        septalBulge: opts.septalBulge,
        anteriorThin: opts.anteriorThin,
      }),
      rvEndo: makeCircleContour(rvCx, rvCy, rvEdRx, rvEdRy, 16, { crescent: true }),
    }

    const es: SliceContours = {
      lvEndo: makeCircleContour(lvCx, lvCy, baseEndoEsR, baseEndoEsR * 0.96),
      lvEpi: makeCircleContour(lvCx, lvCy, baseEndoEsR + wallEs, (baseEndoEsR + wallEs) * 0.97, 16, {
        septalBulge: opts.septalBulge,
        anteriorThin: opts.anteriorThin,
      }),
      rvEndo: makeCircleContour(rvCx, rvCy, rvEsRx, rvEsRy, 16, { crescent: true }),
    }

    return { ed, es }
  })
}

const STANDARD_SERIES: DicomSeries[] = [
  { id: 'ser-sax', type: 'SAX_CINE', title: 'SAX Cine Stack', protocol: 'bSSFP TrueFISP SAX', sliceCount: 10, phaseCount: 25, sliceThicknessMm: 8, sliceGapMm: 2, fovMm: 320 },
  { id: 'ser-4ch', type: 'LAX_4CH', title: '4-Chamber LAX', protocol: 'bSSFP 4CH Cine', sliceCount: 1, phaseCount: 25, sliceThicknessMm: 7, sliceGapMm: 0, fovMm: 340 },
  { id: 'ser-2ch', type: 'LAX_2CH', title: '2-Chamber LAX', protocol: 'bSSFP 2CH Cine', sliceCount: 1, phaseCount: 25, sliceThicknessMm: 7, sliceGapMm: 0, fovMm: 340 },
  { id: 'ser-3ch', type: 'LAX_3CH', title: '3-Chamber LVOT', protocol: 'bSSFP 3CH Cine', sliceCount: 1, phaseCount: 25, sliceThicknessMm: 7, sliceGapMm: 0, fovMm: 340 },
  { id: 'ser-lge', type: 'LGE', title: 'LGE PSIR SAX', protocol: 'PSIR Late Gadolinium', sliceCount: 10, phaseCount: 1, sliceThicknessMm: 8, sliceGapMm: 2, fovMm: 320 },
  { id: 'ser-t1', type: 'T1_MAP', title: 'T1 Mapping (MOLLI)', protocol: 'MOLLI 5(3)3 Native/Post', sliceCount: 3, phaseCount: 1, sliceThicknessMm: 8, sliceGapMm: 0, fovMm: 320 },
  { id: 'ser-t2', type: 'T2_MAP', title: 'T2 Mapping (Edema)', protocol: 'T2-prep bSSFP Map', sliceCount: 3, phaseCount: 1, sliceThicknessMm: 8, sliceGapMm: 0, fovMm: 320 },
  { id: 'ser-t2s', type: 'T2_STAR', title: 'T2* Multi-Echo', protocol: 'GRE 8-Echo Iron Map', sliceCount: 1, phaseCount: 1, sliceThicknessMm: 10, sliceGapMm: 0, fovMm: 320 },
  { id: 'ser-flow-ao', type: 'FLOW_AO', title: '2D Flow Aorta', protocol: 'PC-MRI Ascending Ao', sliceCount: 1, phaseCount: 25, sliceThicknessMm: 6, sliceGapMm: 0, fovMm: 300 },
  { id: 'ser-flow-mpa', type: 'FLOW_MPA', title: '2D Flow MPA', protocol: 'PC-MRI Main Pulm Art', sliceCount: 1, phaseCount: 25, sliceThicknessMm: 6, sliceGapMm: 0, fovMm: 300 },
  { id: 'ser-perf', type: 'PERFUSION', title: 'Stress/Rest Perf', protocol: 'First-Pass Adenosine', sliceCount: 3, phaseCount: 25, sliceThicknessMm: 8, sliceGapMm: 0, fovMm: 340 },
]

/** Helper to map AHA segment 1..17 to ring & coronary artery territory */
function segMeta(id: number): { ring: AhaSegmentData['ring']; territory: AhaSegmentData['territory'] } {
  const ring: AhaSegmentData['ring'] =
    id <= 6 ? 'basal' : id <= 12 ? 'mid' : id <= 16 ? 'apical' : 'apex'
  const lad = [1, 2, 7, 8, 13, 14, 17]
  const rca = [3, 4, 9, 10, 15]
  const territory: AhaSegmentData['territory'] = lad.includes(id)
    ? 'LAD'
    : rca.includes(id)
      ? 'RCA'
      : 'LCx'
  return { ring, territory }
}

function build17Segments(
  customizer: (id: number) => Partial<Omit<AhaSegmentData, 'id' | 'ring' | 'territory'>>
): AhaSegmentData[] {
  return Array.from({ length: 17 }, (_, idx) => {
    const id = idx + 1
    const meta = segMeta(id)
    const defaults = {
      wallThicknessEdMm: 8.2,
      wallThicknessEsMm: 13.4,
      wallThickeningPct: 63,
      motionScore: 1 as const,
      lgeTransmuralityPct: 0,
      nativeT1Ms: 1002,
      ecvPct: 25.4,
      t2Ms: 50.5,
      strainCircPct: -21.8,
      strainLongPct: -20.4,
      strainRadPct: 43.0,
      mpri: 2.15,
    }
    return {
      id,
      ...meta,
      ...defaults,
      ...customizer(id),
    }
  })
}

function makeFlowWaveform(peakSystoleCmS: number, regurgDiastoleCmS: number, areaCm2: number, vencCmS: number, hasAliasing = false) {
  const velocityCurveCmS: number[] = []
  const flowCurveMlS: number[] = []
  for (let i = 0; i < 25; i++) {
    const t = i / 24
    let v = 0
    if (t < 0.38) {
      // Systolic ejection bell curve
      v = peakSystoleCmS * Math.pow(Math.sin((t / 0.38) * Math.PI), 1.35)
    } else if (t < 0.44) {
      // Dicrotic notch
      v = -Math.max(4, regurgDiastoleCmS * 0.5)
    } else {
      // Diastolic decay (regurgitation if regurgDiastoleCmS > 4)
      const dt = (t - 0.44) / 0.56
      v = -regurgDiastoleCmS * Math.exp(-1.55 * dt)
    }
    velocityCurveCmS.push(Number(v.toFixed(1)))
    flowCurveMlS.push(Number((v * areaCm2).toFixed(1)))
  }
  return { vencCmS, areaCm2, velocityCurveCmS, flowCurveMlS, hasAliasing }
}

function makeStrainCurves(glsPeak: number, gcsPeak: number, grsPeak: number) {
  const glsCurve: number[] = []
  const gcsCurve: number[] = []
  const grsCurve: number[] = []
  for (let p = 0; p < 25; p++) {
    const t = p / 24
    // Peak systole at phase 9 (~37% R-R)
    const shape = t <= 0.38 ? Math.sin((t / 0.38) * (Math.PI / 2)) : Math.pow(Math.cos(((t - 0.38) / 0.62) * (Math.PI / 2)), 1.4)
    glsCurve.push(Number((glsPeak * shape).toFixed(1)))
    gcsCurve.push(Number((gcsPeak * shape).toFixed(1)))
    grsCurve.push(Number((grsPeak * shape).toFixed(1)))
  }
  return { glsCurve, gcsCurve, grsCurve }
}

function makeT2StarEchoes(t2StarMs: number) {
  const tes = [2.2, 4.6, 7.0, 9.4, 11.8, 14.2, 16.6, 19.0]
  return tes.map((teMs) => ({
    teMs,
    signal: Number((100 * Math.exp(-teMs / t2StarMs)).toFixed(1)),
  }))
}

function makePerfusionCurves(ischemicDepth: number) {
  const perfusionTimeS: number[] = []
  const perfusionStressSi: number[] = []
  const perfusionRestSi: number[] = []
  const perfusionAifSi: number[] = []
  for (let i = 0; i < 25; i++) {
    const s = i * 1.6
    perfusionTimeS.push(Number(s.toFixed(1)))
    const aif = 25 + 310 * Math.exp(-Math.pow((s - 10) / 4.2, 2)) + 55 / (1 + Math.exp(-(s - 14) / 3))
    const rest = 22 + 95 * (1 - Math.exp(-Math.max(0, s - 8) / 7.5)) * Math.exp(-Math.max(0, s - 16) / 45)
    const stressPeak = 205 * (1 - ischemicDepth * 0.58)
    const stress = 22 + stressPeak * (1 - Math.exp(-Math.max(0, s - 6.5) / 5.2)) * Math.exp(-Math.max(0, s - 15) / 38)
    perfusionAifSi.push(Number(aif.toFixed(1)))
    perfusionRestSi.push(Number(rest.toFixed(1)))
    perfusionStressSi.push(Number(stress.toFixed(1)))
  }
  return { perfusionTimeS, perfusionStressSi, perfusionRestSi, perfusionAifSi }
}

export const SYNTHETIC_CMR_CASES: CmrCase[] = [
  // 1. NORMAL HEALTHY HEART
  {
    id: 'case-normal',
    code: 'CMR-2026-001',
    labelId: 'Jantung Normal (Kontrol Sehat)',
    labelEn: 'Normal Healthy Heart (Reference)',
    shortTag: 'NORMAL',
    pathologyCategory: 'normal',
    patient: {
      id: 'RM-884012',
      name: 'Budi Santoso',
      age: 34,
      sex: 'M',
      heightCm: 173,
      weightKg: 70,
      heartRate: 66,
      hematocrit: 0.43,
      fieldStrength: 1.5,
      studyDate: '2026-12-26',
      institution: 'RSUD Sinjai • Pusat Radiologi Kardiovaskular',
      scanner: 'Siemens MAGNETOM Sola 1.5T',
      indicationId: 'Skrining kardiomiopati & evaluasi palpitasi — hasil normal',
      indicationEn: 'Cardiomyopathy screening & palpitations evaluation — normal reference',
    },
    series: STANDARD_SERIES,
    saxContours: generateSaxContourStack({
      lvEdScale: 0.99,
      lvEsScale: 0.98,
      wallScale: 0.96,
      rvEdScale: 1.0,
      rvEsScale: 1.0,
    }),
    edPhase: 0,
    esPhase: 9,
    phaseCount: 25,
    rvBaseEdvMl: 162,
    rvBaseEsvMl: 68,
    atria: { laArea4ChCm2: 19.5, laArea2ChCm2: 18.8, laLengthCm: 4.9, laMinVolMl: 28, raArea4ChCm2: 18.2, raLengthCm: 4.8 },
    segments: build17Segments(() => ({})),
    tissue: {
      lgePattern: 'none',
      lgeBaseScarPct: 0,
      nativeT1MyoMs: 1004,
      postT1MyoMs: 472,
      nativeT1BloodMs: 1580,
      postT1BloodMs: 325,
      t2MyoMs: 50.4,
      t2StarMs: 33.8,
      t2StarEchoes: makeT2StarEchoes(33.8),
      ...makePerfusionCurves(0),
    },
    flow: {
      aorta: makeFlowWaveform(118, 3.2, 6.2, 150),
      mpa: makeFlowWaveform(92, 2.5, 7.9, 150),
    },
    strain: {
      glsPct: -21.2,
      gcsPct: -22.4,
      grsPct: 44.5,
      torsionDegCm: 2.35,
      timeToPeakSdMs: 24,
      ...makeStrainCurves(-21.2, -22.4, 44.5),
    },
    anatomy: {
      lvRadiusScaleEd: 1.0,
      lvRadiusScaleEs: 0.62,
      septalThicknessScale: 1.0,
      lateralThicknessScale: 1.0,
      anteriorThicknessScale: 1.0,
      inferiorThicknessScale: 1.0,
      rvScaleEd: 1.0,
      rvScaleEs: 0.66,
      akineticAnglesDeg: null,
      lgeAnglesDeg: null,
      lgeLayer: 'none',
      edemaAnglesDeg: null,
      ironDarkening: 0,
      aorticRegurgJet: false,
      asdDefect: false,
    },
  },

  // 2. ANTERIOR STEMI / ISCHEMIC CARDIOMYOPATHY
  {
    id: 'case-stemi',
    code: 'CMR-2026-002',
    labelId: 'STEMI Anterior — Kardiomiopati Iskemik (LVEF ~34%)',
    labelEn: 'Anterior STEMI — Ischemic Cardiomyopathy (LVEF ~34%)',
    shortTag: 'ISCHEMIC',
    pathologyCategory: 'ischemic',
    patient: {
      id: 'RM-772190',
      name: 'Hendra Wijaya',
      age: 58,
      sex: 'M',
      heightCm: 170,
      weightKg: 76,
      heartRate: 78,
      hematocrit: 0.41,
      fieldStrength: 1.5,
      studyDate: '2026-12-27',
      institution: 'RSUD Sinjai • Pusat Radiologi Kardiovaskular',
      scanner: 'Siemens MAGNETOM Sola 1.5T',
      indicationId: 'Pasca infark miokard anterior (LAD proksimal) — evaluasi viabilitas & LVEF',
      indicationEn: 'Post-anterior MI (proximal LAD) — viability & LVEF assessment',
    },
    series: STANDARD_SERIES,
    saxContours: generateSaxContourStack({
      lvEdScale: 1.24,
      lvEsScale: 1.58,
      wallScale: 0.92,
      anteriorThin: 0.34,
      rvEdScale: 1.02,
      rvEsScale: 1.08,
    }),
    edPhase: 0,
    esPhase: 10,
    phaseCount: 25,
    rvBaseEdvMl: 168,
    rvBaseEsvMl: 78,
    atria: { laArea4ChCm2: 26.5, laArea2ChCm2: 25.0, laLengthCm: 5.4, laMinVolMl: 54, raArea4ChCm2: 19.8, raLengthCm: 4.9 },
    segments: build17Segments((id) => {
      const ladSevere = [7, 8, 13, 14, 17]
      const ladBorder = [1, 2]
      if (ladSevere.includes(id)) {
        return {
          wallThicknessEdMm: 5.1,
          wallThicknessEsMm: 5.4,
          wallThickeningPct: 6,
          motionScore: 3,
          lgeTransmuralityPct: id === 13 || id === 17 ? 92 : 78,
          nativeT1Ms: 1185,
          ecvPct: 48.5,
          t2Ms: 56.2,
          strainCircPct: -6.2,
          strainLongPct: -5.4,
          strainRadPct: 11.5,
          mpri: 0.88,
        }
      }
      if (ladBorder.includes(id)) {
        return {
          wallThicknessEdMm: 6.8,
          wallThicknessEsMm: 8.6,
          wallThickeningPct: 26,
          motionScore: 2,
          lgeTransmuralityPct: 42,
          nativeT1Ms: 1082,
          ecvPct: 33.4,
          t2Ms: 53.0,
          strainCircPct: -12.8,
          strainLongPct: -11.6,
          strainRadPct: 23.0,
          mpri: 1.24,
        }
      }
      return {
        wallThicknessEdMm: 8.6,
        wallThicknessEsMm: 13.0,
        wallThickeningPct: 51,
        motionScore: 1,
        lgeTransmuralityPct: 0,
        nativeT1Ms: 1018,
        ecvPct: 26.8,
        t2Ms: 50.8,
        strainCircPct: -18.5,
        strainLongPct: -16.8,
        strainRadPct: 35.0,
        mpri: 1.95,
      }
    }),
    tissue: {
      lgePattern: 'subendocardial_transmural',
      lgeBaseScarPct: 23.4,
      nativeT1MyoMs: 1118,
      postT1MyoMs: 382,
      nativeT1BloodMs: 1590,
      postT1BloodMs: 315,
      t2MyoMs: 53.5,
      t2StarMs: 31.2,
      t2StarEchoes: makeT2StarEchoes(31.2),
      ...makePerfusionCurves(0.72),
    },
    flow: {
      aorta: makeFlowWaveform(92, 5.4, 6.4, 150),
      mpa: makeFlowWaveform(78, 3.1, 7.6, 150),
    },
    strain: {
      glsPct: -11.4,
      gcsPct: -12.6,
      grsPct: 22.8,
      torsionDegCm: 1.15,
      timeToPeakSdMs: 78,
      ...makeStrainCurves(-11.4, -12.6, 22.8),
    },
    anatomy: {
      lvRadiusScaleEd: 1.24,
      lvRadiusScaleEs: 0.99,
      septalThicknessScale: 0.88,
      lateralThicknessScale: 1.0,
      anteriorThicknessScale: 0.56,
      inferiorThicknessScale: 1.0,
      rvScaleEd: 1.02,
      rvScaleEs: 0.72,
      akineticAnglesDeg: [215, 325],
      lgeAnglesDeg: [210, 330],
      lgeLayer: 'transmural',
      edemaAnglesDeg: null,
      ironDarkening: 0,
      aorticRegurgJet: false,
      asdDefect: false,
    },
  },

  // 3. HYPERTROPHIC CARDIOMYOPATHY (ASYMMETRIC SEPTAL HCM)
  {
    id: 'case-hcm',
    code: 'CMR-2026-003',
    labelId: 'Kardiomiopati Hipertrofik (HCM Septal Asimetris)',
    labelEn: 'Hypertrophic Cardiomyopathy (Asymmetric Septal HCM)',
    shortTag: 'HCM',
    pathologyCategory: 'hcm',
    patient: {
      id: 'RM-649021',
      name: 'Arif Rahman',
      age: 42,
      sex: 'M',
      heightCm: 175,
      weightKg: 74,
      heartRate: 62,
      hematocrit: 0.44,
      fieldStrength: 1.5,
      studyDate: '2026-12-25',
      institution: 'RSUD Sinjai • Pusat Radiologi Kardiovaskular',
      scanner: 'Siemens MAGNETOM Sola 1.5T',
      indicationId: 'Hipertrofi septum asimetris pada ekokardiografi — stratifikasi risiko fibrosis LGE',
      indicationEn: 'Asymmetric septal hypertrophy on echo — LGE fibrosis risk stratification',
    },
    series: STANDARD_SERIES,
    saxContours: generateSaxContourStack({
      lvEdScale: 0.94,
      lvEsScale: 0.78,
      wallScale: 1.56,
      septalBulge: 0.42,
      rvEdScale: 0.96,
      rvEsScale: 0.92,
    }),
    edPhase: 0,
    esPhase: 9,
    phaseCount: 25,
    rvBaseEdvMl: 152,
    rvBaseEsvMl: 58,
    atria: { laArea4ChCm2: 27.8, laArea2ChCm2: 26.2, laLengthCm: 5.5, laMinVolMl: 52, raArea4ChCm2: 18.6, raLengthCm: 4.8 },
    segments: build17Segments((id) => {
      const septal = [2, 3, 8, 9, 14]
      if (septal.includes(id)) {
        return {
          wallThicknessEdMm: id === 2 || id === 8 ? 21.4 : 18.2,
          wallThicknessEsMm: 26.8,
          wallThickeningPct: 34,
          motionScore: 2,
          lgeTransmuralityPct: id === 2 || id === 3 || id === 8 ? 36 : 22,
          nativeT1Ms: 1096,
          ecvPct: 33.8,
          t2Ms: 52.1,
          strainCircPct: -14.2,
          strainLongPct: -11.8,
          strainRadPct: 31.0,
          mpri: 1.38,
        }
      }
      return {
        wallThicknessEdMm: 11.2,
        wallThicknessEsMm: 17.5,
        wallThickeningPct: 56,
        motionScore: 1,
        lgeTransmuralityPct: 0,
        nativeT1Ms: 1024,
        ecvPct: 27.4,
        t2Ms: 50.2,
        strainCircPct: -21.0,
        strainLongPct: -18.2,
        strainRadPct: 44.0,
        mpri: 1.85,
      }
    }),
    tissue: {
      lgePattern: 'midwall_rv_insertion',
      lgeBaseScarPct: 11.8,
      nativeT1MyoMs: 1074,
      postT1MyoMs: 416,
      nativeT1BloodMs: 1575,
      postT1BloodMs: 320,
      t2MyoMs: 51.4,
      t2StarMs: 32.4,
      t2StarEchoes: makeT2StarEchoes(32.4),
      ...makePerfusionCurves(0.32),
    },
    flow: {
      aorta: makeFlowWaveform(168, 3.0, 5.8, 150, true),
      mpa: makeFlowWaveform(88, 2.2, 7.6, 150),
    },
    strain: {
      glsPct: -14.8,
      gcsPct: -18.4,
      grsPct: 39.2,
      torsionDegCm: 2.88,
      timeToPeakSdMs: 46,
      ...makeStrainCurves(-14.8, -18.4, 39.2),
    },
    anatomy: {
      lvRadiusScaleEd: 0.92,
      lvRadiusScaleEs: 0.49,
      septalThicknessScale: 2.15,
      lateralThicknessScale: 1.15,
      anteriorThicknessScale: 1.35,
      inferiorThicknessScale: 1.15,
      rvScaleEd: 0.95,
      rvScaleEs: 0.61,
      akineticAnglesDeg: null,
      lgeAnglesDeg: [145, 225],
      lgeLayer: 'midwall',
      edemaAnglesDeg: null,
      ironDarkening: 0,
      aorticRegurgJet: false,
      asdDefect: false,
    },
  },

  // 4. ACUTE MYOCARDITIS (LAKE LOUISE CRITERIA +)
  {
    id: 'case-myocarditis',
    code: 'CMR-2026-004',
    labelId: 'Miokarditis Akut (Kriteria Lake Louise Positif)',
    labelEn: 'Acute Myocarditis (Lake Louise Criteria Positive)',
    shortTag: 'MYOCARDITIS',
    pathologyCategory: 'myocarditis',
    patient: {
      id: 'RM-918332',
      name: 'Siti Nurhaliza',
      age: 27,
      sex: 'F',
      heightCm: 161,
      weightKg: 54,
      heartRate: 84,
      hematocrit: 0.38,
      fieldStrength: 1.5,
      studyDate: '2026-12-27',
      institution: 'RSUD Sinjai • Pusat Radiologi Kardiovaskular',
      scanner: 'Siemens MAGNETOM Sola 1.5T',
      indicationId: 'Nyeri dada akut + peningkatan troponin pasca infeksi virus, koroner normal',
      indicationEn: 'Acute chest pain + elevated troponin post-viral prodrome, unobstructed coronaries',
    },
    series: STANDARD_SERIES,
    saxContours: generateSaxContourStack({
      lvEdScale: 0.97,
      lvEsScale: 1.13,
      wallScale: 1.04,
      rvEdScale: 0.93,
      rvEsScale: 0.98,
    }),
    edPhase: 0,
    esPhase: 9,
    phaseCount: 25,
    rvBaseEdvMl: 132,
    rvBaseEsvMl: 56,
    atria: { laArea4ChCm2: 18.4, laArea2ChCm2: 17.9, laLengthCm: 4.8, laMinVolMl: 27, raArea4ChCm2: 16.8, raLengthCm: 4.6 },
    segments: build17Segments((id) => {
      const lateral = [5, 6, 11, 12, 16]
      if (lateral.includes(id)) {
        return {
          wallThicknessEdMm: 9.6,
          wallThicknessEsMm: 12.4,
          wallThickeningPct: 29,
          motionScore: 2,
          lgeTransmuralityPct: 44,
          nativeT1Ms: 1178,
          ecvPct: 38.2,
          t2Ms: 67.5,
          strainCircPct: -13.4,
          strainLongPct: -12.6,
          strainRadPct: 24.5,
          mpri: 1.88,
        }
      }
      return {
        wallThicknessEdMm: 7.8,
        wallThicknessEsMm: 12.6,
        wallThickeningPct: 61,
        motionScore: 1,
        lgeTransmuralityPct: 0,
        nativeT1Ms: 1098,
        ecvPct: 30.8,
        t2Ms: 61.0,
        strainCircPct: -19.2,
        strainLongPct: -18.0,
        strainRadPct: 38.0,
        mpri: 2.12,
      }
    }),
    tissue: {
      lgePattern: 'subepicardial_lateral',
      lgeBaseScarPct: 14.2,
      nativeT1MyoMs: 1142,
      postT1MyoMs: 402,
      nativeT1BloodMs: 1610,
      postT1BloodMs: 326,
      t2MyoMs: 64.2,
      t2StarMs: 33.1,
      t2StarEchoes: makeT2StarEchoes(33.1),
      ...makePerfusionCurves(0.08),
    },
    flow: {
      aorta: makeFlowWaveform(108, 2.8, 5.4, 150),
      mpa: makeFlowWaveform(86, 2.4, 6.8, 150),
    },
    strain: {
      glsPct: -15.4,
      gcsPct: -16.8,
      grsPct: 31.2,
      torsionDegCm: 1.84,
      timeToPeakSdMs: 42,
      ...makeStrainCurves(-15.4, -16.8, 31.2),
    },
    anatomy: {
      lvRadiusScaleEd: 0.98,
      lvRadiusScaleEs: 0.72,
      septalThicknessScale: 1.0,
      lateralThicknessScale: 1.24,
      anteriorThicknessScale: 1.0,
      inferiorThicknessScale: 1.05,
      rvScaleEd: 0.94,
      rvScaleEs: 0.65,
      akineticAnglesDeg: null,
      lgeAnglesDeg: [325, 65],
      lgeLayer: 'subepi',
      edemaAnglesDeg: [315, 75],
      ironDarkening: 0,
      aorticRegurgJet: false,
      asdDefect: false,
    },
  },

  // 5. BETA-THALASSEMIA MAJOR — SEVERE MYOCARDIAL IRON OVERLOAD
  {
    id: 'case-iron',
    code: 'CMR-2026-005',
    labelId: 'Thalassemia Mayor — Beban Besi Berat (T2* 8.4 ms)',
    labelEn: 'Beta-Thalassemia Major — Severe Iron Overload (T2* 8.4 ms)',
    shortTag: 'IRON T2*',
    pathologyCategory: 'iron',
    patient: {
      id: 'RM-510489',
      name: 'Rizky Pratama',
      age: 21,
      sex: 'M',
      heightCm: 166,
      weightKg: 56,
      heartRate: 82,
      hematocrit: 0.29,
      fieldStrength: 1.5,
      studyDate: '2026-12-24',
      institution: 'RSUD Sinjai • Pusat Radiologi Kardiovaskular',
      scanner: 'Siemens MAGNETOM Sola 1.5T',
      indicationId: 'Thalassemia beta mayor transfusi kronis — kuantifikasi besi miokard T2*',
      indicationEn: 'Transfusion-dependent beta-thalassemia major — myocardial T2* iron quantification',
    },
    series: STANDARD_SERIES,
    saxContours: generateSaxContourStack({
      lvEdScale: 1.01,
      lvEsScale: 1.15,
      wallScale: 0.94,
      rvEdScale: 0.98,
      rvEsScale: 1.04,
    }),
    edPhase: 0,
    esPhase: 9,
    phaseCount: 25,
    rvBaseEdvMl: 150,
    rvBaseEsvMl: 69,
    atria: { laArea4ChCm2: 19.2, laArea2ChCm2: 18.4, laLengthCm: 4.8, laMinVolMl: 30, raArea4ChCm2: 17.6, raLengthCm: 4.7 },
    segments: build17Segments(() => ({
      wallThicknessEdMm: 7.9,
      wallThicknessEsMm: 11.7,
      wallThickeningPct: 48,
      motionScore: 1,
      lgeTransmuralityPct: 0,
      nativeT1Ms: 762,
      ecvPct: 28.4,
      t2Ms: 41.2,
      strainCircPct: -17.4,
      strainLongPct: -16.1,
      strainRadPct: 33.4,
      mpri: 1.92,
    })),
    tissue: {
      lgePattern: 'none',
      lgeBaseScarPct: 0,
      nativeT1MyoMs: 762,
      postT1MyoMs: 410,
      nativeT1BloodMs: 1620,
      postT1BloodMs: 342,
      t2MyoMs: 41.2,
      t2StarMs: 8.4,
      t2StarEchoes: makeT2StarEchoes(8.4),
      ...makePerfusionCurves(0.05),
    },
    flow: {
      aorta: makeFlowWaveform(124, 3.0, 5.8, 150),
      mpa: makeFlowWaveform(96, 2.5, 7.4, 150),
    },
    strain: {
      glsPct: -16.1,
      gcsPct: -17.4,
      grsPct: 33.4,
      torsionDegCm: 1.92,
      timeToPeakSdMs: 36,
      ...makeStrainCurves(-16.1, -17.4, 33.4),
    },
    anatomy: {
      lvRadiusScaleEd: 1.02,
      lvRadiusScaleEs: 0.74,
      septalThicknessScale: 0.96,
      lateralThicknessScale: 0.96,
      anteriorThicknessScale: 0.96,
      inferiorThicknessScale: 0.96,
      rvScaleEd: 0.98,
      rvScaleEs: 0.70,
      akineticAnglesDeg: null,
      lgeAnglesDeg: null,
      lgeLayer: 'none',
      edemaAnglesDeg: null,
      ironDarkening: 0.78,
      aorticRegurgJet: false,
      asdDefect: false,
    },
  },

  // 6. SEVERE AORTIC REGURGITATION + SECUNDUM ASD SHUNT (Qp:Qs ~ 1.85)
  {
    id: 'case-flow-shunt',
    code: 'CMR-2026-006',
    labelId: 'Regurgitasi Aorta Berat (RF ~45%) & Shunt ASD (Qp:Qs ~1.85)',
    labelEn: 'Severe Aortic Regurgitation (RF ~45%) & ASD Shunt (Qp:Qs ~1.85)',
    shortTag: 'FLOW / SHUNT',
    pathologyCategory: 'valvular_shunt',
    patient: {
      id: 'RM-442915',
      name: 'Dewi Kartika',
      age: 46,
      sex: 'F',
      heightCm: 163,
      weightKg: 60,
      heartRate: 70,
      hematocrit: 0.40,
      fieldStrength: 1.5,
      studyDate: '2026-12-27',
      institution: 'RSUD Sinjai • Pusat Radiologi Kardiovaskular',
      scanner: 'Siemens MAGNETOM Sola 1.5T',
      indicationId: 'Evaluasi kuantitatif derajat regurgitasi aorta dan rasio shunt Qp:Qs ASD sekundum',
      indicationEn: 'Quantitative evaluation of aortic regurgitation severity & secundum ASD Qp:Qs ratio',
    },
    series: STANDARD_SERIES,
    saxContours: generateSaxContourStack({
      lvEdScale: 1.26,
      lvEsScale: 1.24,
      wallScale: 1.05,
      rvEdScale: 1.28,
      rvEsScale: 1.26,
    }),
    edPhase: 0,
    esPhase: 9,
    phaseCount: 25,
    rvBaseEdvMl: 235,
    rvBaseEsvMl: 102,
    atria: { laArea4ChCm2: 24.5, laArea2ChCm2: 23.0, laLengthCm: 5.2, laMinVolMl: 42, raArea4ChCm2: 28.5, raLengthCm: 5.6 },
    segments: build17Segments(() => ({
      wallThicknessEdMm: 9.0,
      wallThicknessEsMm: 14.0,
      wallThickeningPct: 55,
      motionScore: 1,
      lgeTransmuralityPct: 0,
      nativeT1Ms: 1028,
      ecvPct: 27.6,
      t2Ms: 51.0,
      strainCircPct: -19.2,
      strainLongPct: -17.6,
      strainRadPct: 37.5,
      mpri: 2.02,
    })),
    tissue: {
      lgePattern: 'none',
      lgeBaseScarPct: 0,
      nativeT1MyoMs: 1028,
      postT1MyoMs: 452,
      nativeT1BloodMs: 1585,
      postT1BloodMs: 322,
      t2MyoMs: 51.0,
      t2StarMs: 32.0,
      t2StarEchoes: makeT2StarEchoes(32.0),
      ...makePerfusionCurves(0.04),
    },
    flow: {
      // Forward Ao ~118 mL, Backward ~54 mL -> RF ~46%, Net Qs ~64 mL; Net MPA Qp ~118 mL -> Qp:Qs ~1.84!
      aorta: makeFlowWaveform(186, 58, 7.6, 150, true),
      mpa: makeFlowWaveform(142, 4.2, 10.6, 150),
    },
    strain: {
      glsPct: -17.6,
      gcsPct: -19.2,
      grsPct: 37.5,
      torsionDegCm: 2.15,
      timeToPeakSdMs: 34,
      ...makeStrainCurves(-17.6, -19.2, 37.5),
    },
    anatomy: {
      lvRadiusScaleEd: 1.25,
      lvRadiusScaleEs: 0.78,
      septalThicknessScale: 1.05,
      lateralThicknessScale: 1.05,
      anteriorThicknessScale: 1.05,
      inferiorThicknessScale: 1.05,
      rvScaleEd: 1.32,
      rvScaleEs: 0.88,
      akineticAnglesDeg: null,
      lgeAnglesDeg: null,
      lgeLayer: 'none',
      edemaAnglesDeg: null,
      ironDarkening: 0,
      aorticRegurgJet: true,
      asdDefect: true,
    },
  },
]
