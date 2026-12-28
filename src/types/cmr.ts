export type Language = 'id' | 'en'

export type ModuleId =
  | 'viewer'
  | 'function'
  | 'tissue'
  | 'flow'
  | 'strain'
  | 'report'

export type SeriesType =
  | 'SAX_CINE'
  | 'LAX_4CH'
  | 'LAX_2CH'
  | 'LAX_3CH'
  | 'LGE'
  | 'LGE_LAX'
  | 'T1_MAP'
  | 'T2_MAP'
  | 'T2_STAR'
  | 'FLOW_AO'
  | 'FLOW_MPA'
  | 'PERFUSION'
  | 'RVOT'
  | 'ANATOMY'
  | 'LOCALIZER'

export type TissueSubTab = 'lge' | 't1_ecv' | 't2' | 't2_star' | 'perfusion'

export type LgeAlgorithm = 'FWHM' | '2SD' | '3SD' | '5SD' | '6SD'

export type ColorLut = 'grayscale' | 'inferno' | 'turbo' | 'viridis'

export type ViewportTool =
  | 'wl'
  | 'pan_zoom'
  | 'seed_lv'
  | 'seed_rv'
  | 'contour_lv_endo'
  | 'contour_lv_epi'
  | 'contour_rv_endo'
  | 'ruler'
  | 'roi'

export type ContourEditMode =
  | 'point'
  | 'nudge'
  | 'paint_add'
  | 'paint_erase'
  | 'freehand'

export type BullseyeMode =
  | 'thickening'
  | 'thickness'
  | 'lge'
  | 't1'
  | 'ecv'
  | 't2'
  | 'strain_circ'
  | 'strain_long'
  | 'mpri'

export type Sex = 'M' | 'F'

export interface PatientDemographics {
  id: string
  name: string
  age: number
  sex: Sex
  heightCm: number
  weightKg: number
  heartRate: number
  hematocrit: number // 0.20 - 0.65 (fraction, e.g. 0.42 = 42%)
  fieldStrength: 1.5 | 3.0
  studyDate: string
  institution: string
  scanner: string
  indicationId: string
  indicationEn: string
}

export interface Point2D {
  x: number // normalized 0..1 within image canvas
  y: number
}

export interface SliceContours {
  lvEndo: Point2D[]
  lvEpi: Point2D[]
  rvEndo: Point2D[]
}

export interface SlicePhaseContours {
  ed: SliceContours
  es: SliceContours
  /** Whether this slice is included in Simpson volumetric summation (allows excluding basal atrial / apical-cap slices like cvi42) */
  included?: boolean
  /** Detected LV center in normalized image coordinates (0..1) */
  lvCenter?: Point2D
}

export interface AhaSegmentData {
  id: number // 1..17
  ring: 'basal' | 'mid' | 'apical' | 'apex'
  territory: 'LAD' | 'LCx' | 'RCA'
  wallThicknessEdMm: number
  wallThicknessEsMm: number
  wallThickeningPct: number
  motionScore: 1 | 2 | 3 | 4 // 1=Normal, 2=Hypokinetic, 3=Akinetic, 4=Dyskinetic
  lgeTransmuralityPct: number // 0..100
  nativeT1Ms: number
  ecvPct: number
  t2Ms: number
  strainCircPct: number // negative
  strainLongPct: number // negative
  strainRadPct: number // positive
  mpri: number // myocardial perfusion reserve index (normal > 1.5)
}

export interface FlowVesselData {
  vencCmS: number
  areaCm2: number
  /** 25-phase velocity waveform in cm/s */
  velocityCurveCmS: number[]
  /** 25-phase flow waveform in mL/s */
  flowCurveMlS: number[]
  hasAliasing: boolean
}

export interface TissueBaselineData {
  lgePattern:
    | 'none'
    | 'subendocardial_transmural'
    | 'midwall_rv_insertion'
    | 'subepicardial_lateral'
    | 'diffuse_subendocardial'
  lgeBaseScarPct: number
  nativeT1MyoMs: number
  postT1MyoMs: number
  nativeT1BloodMs: number
  postT1BloodMs: number
  t2MyoMs: number
  t2StarMs: number
  t2StarEchoes: { teMs: number; signal: number }[]
  perfusionTimeS: number[]
  perfusionStressSi: number[]
  perfusionRestSi: number[]
  perfusionAifSi: number[]
}

export interface StrainBaselineData {
  glsPct: number
  gcsPct: number
  grsPct: number
  torsionDegCm: number
  timeToPeakSdMs: number
  glsCurve: number[] // 25 phases
  gcsCurve: number[] // 25 phases
  grsCurve: number[] // 25 phases
}

export interface AtrialBaselineData {
  laArea4ChCm2: number
  laArea2ChCm2: number
  laLengthCm: number
  laMinVolMl: number
  raArea4ChCm2: number
  raLengthCm: number
}

export interface SyntheticAnatomyProfile {
  lvRadiusScaleEd: number
  lvRadiusScaleEs: number
  septalThicknessScale: number
  lateralThicknessScale: number
  anteriorThicknessScale: number
  inferiorThicknessScale: number
  rvScaleEd: number
  rvScaleEs: number
  akineticAnglesDeg: [number, number] | null
  lgeAnglesDeg: [number, number] | null
  lgeLayer: 'none' | 'subendo' | 'transmural' | 'midwall' | 'subepi'
  edemaAnglesDeg: [number, number] | null
  ironDarkening: number // 0..1
  aorticRegurgJet: boolean
  asdDefect: boolean
}

export interface ParsedDicomImage {
  id: string
  instanceNumber: number
  sliceLocation: number
  triggerTime: number
  rows: number
  columns: number
  pixelSpacingMm: [number, number]
  sliceThicknessMm: number
  windowCenter: number
  windowWidth: number
  rescaleSlope: number
  rescaleIntercept: number
  pixelData: Float32Array
  minPixel: number
  maxPixel: number
  invert?: boolean
  transferSyntax?: string
  /** 3D DICOM ImagePositionPatient (0020,0032) in mm */
  ipp?: [number, number, number]
  /** 3D DICOM ImageOrientationPatient (0020,0037): [rowX, rowY, rowZ, colX, colY, colZ] */
  iop?: [number, number, number, number, number, number]
}

export interface DicomSeries {
  id: string
  type: SeriesType
  title: string
  protocol: string
  seriesNumber?: number
  sliceCount: number
  phaseCount: number
  sliceThicknessMm: number
  sliceGapMm: number
  fovMm: number
  isRealDicom?: boolean
  dicomImages?: ParsedDicomImage[]
  /** Optional 2D [sliceIndex][phaseIndex] matrix for true SAX Cine slice + phase scrubbing */
  dicomGrid?: ParsedDicomImage[][]
  /** Optional per-series contours (e.g. for 3-slice Perfusion, LGE, T1/T2/T2* with different FOV/slice count than SAX Cine) */
  contours?: SlicePhaseContours[]
  /** Rendered miniature preview thumbnail for cvi42-style series filmstrip */
  thumbnailDataUrl?: string
}

export interface CmrCase {
  id: string
  code: string
  labelId: string
  labelEn: string
  shortTag: string
  pathologyCategory:
    | 'normal'
    | 'ischemic'
    | 'hcm'
    | 'myocarditis'
    | 'iron'
    | 'valvular_shunt'
    | 'custom_dicom'
  patient: PatientDemographics
  series: DicomSeries[]
  /** 10 SAX slices (0 = basal .. 9 = apical) with editable ED & ES contours */
  saxContours: SlicePhaseContours[]
  edPhase: number
  esPhase: number
  phaseCount: number
  rvBaseEdvMl: number
  rvBaseEsvMl: number
  atria: AtrialBaselineData
  segments: AhaSegmentData[]
  tissue: TissueBaselineData
  flow: {
    aorta: FlowVesselData
    mpa: FlowVesselData
  }
  strain: StrainBaselineData
  anatomy: SyntheticAnatomyProfile
  isCustomDicom?: boolean
}

export interface AnnotationItem {
  id: string
  type: 'ruler' | 'roi'
  seriesId: string
  sliceIndex: number
  p1: Point2D
  p2: Point2D
  valueText: string
}

export interface ReferenceRange {
  mean: number
  sd: number
  low: number
  high: number
  unit: string
}

export type MetricStatus = 'normal' | 'borderline' | 'abnormal'

export interface ComputedFunctionMetrics {
  bsaM2: number
  lvedvMl: number
  lvedvi: number
  lvesvMl: number
  lvesvi: number
  lvsvMl: number
  lvsvi: number
  lvefPct: number
  lvMassG: number
  lvMassi: number
  cardiacOutputLMin: number
  cardiacIndex: number
  rvedvMl: number
  rvedvi: number
  rvesvMl: number
  rvesvi: number
  rvsvMl: number
  rvefPct: number
  lavMaxMl: number
  lavi: number
  laefPct: number
  ravMaxMl: number
  ravi: number
  maxWallThicknessMm: number
  lvVolumeCurveMl: number[]
  rvVolumeCurveMl: number[]
}

export interface ComputedFlowMetrics {
  aoForwardMl: number
  aoBackwardMl: number
  aoNetMl: number
  aoRegurgFractionPct: number
  aoPeakVelCmS: number
  aoPeakGradientMmHg: number
  mpaForwardMl: number
  mpaBackwardMl: number
  mpaNetMl: number
  mpaRegurgFractionPct: number
  mpaPeakVelCmS: number
  mpaPeakGradientMmHg: number
  qpQsRatio: number
  aoAdjustedFlowCurve: number[]
  mpaAdjustedFlowCurve: number[]
  aoAdjustedVelCurve: number[]
  mpaAdjustedVelCurve: number[]
}

export interface ComputedTissueMetrics {
  lgeScarPct: number
  lgeScarMassG: number
  viableSegmentsCount: number
  nonViableSegmentsCount: number
  ecvPct: number
  nativeT1Ms: number
  t2Ms: number
  t2StarMs: number
  myocardialIronMgG: number
  lakeLouiseT1Positive: boolean
  lakeLouiseT2Positive: boolean
  lakeLouiseMet: boolean
  globalMpri: number
}
