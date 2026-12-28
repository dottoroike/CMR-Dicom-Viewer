import type {
  CmrCase,
  ComputedFlowMetrics,
  ComputedFunctionMetrics,
  ComputedTissueMetrics,
  Language,
  LgeAlgorithm,
} from '../types/cmr'
import { getCmrReferenceRanges } from './referenceRanges'

export interface ClinicalInsight {
  severity: 'normal' | 'warning' | 'critical'
  headline: string
  bullets: string[]
  recommendations: string[]
}

export function synthesizeClinicalIntelligence(
  cmrCase: CmrCase,
  fn: ComputedFunctionMetrics,
  tissue: ComputedTissueMetrics,
  flow: ComputedFlowMetrics,
  lang: Language,
  lgeAlgo: LgeAlgorithm
): ClinicalInsight {
  const refs = getCmrReferenceRanges(cmrCase.patient)
  const bullets: string[] = []
  const recommendations: string[] = []
  let severity: ClinicalInsight['severity'] = 'normal'

  const escalate = (level: 'warning' | 'critical') => {
    if (level === 'critical') severity = 'critical'
    else if (severity === 'normal') severity = 'warning'
  }

  // 1. LV Systolic Function & Size
  if (fn.lvefPct < 40) {
    escalate('critical')
    bullets.push(
      lang === 'id'
        ? `Disfungsi sistolik LV berat (LVEF ${fn.lvefPct.toFixed(1)}%, LVEDVi ${fn.lvedvi.toFixed(0)} mL/m²).`
        : `Severely reduced LV systolic function (LVEF ${fn.lvefPct.toFixed(1)}%, LVEDVi ${fn.lvedvi.toFixed(0)} mL/m²).`
    )
    if (fn.lvefPct <= 35) {
      recommendations.push(
        lang === 'id'
          ? 'LVEF ≤ 35%: Pertimbangkan evaluasi terapi GDMT optimal dan indikasi pencegahan primer ICD sesuai pedoman ESC/AHA.'
          : 'LVEF ≤ 35%: Evaluate for optimal GDMT and primary-prevention ICD candidacy per ESC/AHA guidelines.'
      )
    }
  } else if (fn.lvefPct < refs.lvef.low) {
    escalate('warning')
    bullets.push(
      lang === 'id'
        ? `Fungsi sistolik LV menurun ringan–sedang (LVEF ${fn.lvefPct.toFixed(1)}%, normal ${refs.lvef.low}–${refs.lvef.high}%).`
        : `Mildly to moderately reduced LV systolic function (LVEF ${fn.lvefPct.toFixed(1)}%, normal ${refs.lvef.low}–${refs.lvef.high}%).`
    )
  } else if (fn.lvefPct > refs.lvef.high) {
    bullets.push(
      lang === 'id'
        ? `Fungsi sistolik LV hiperdinamik (LVEF ${fn.lvefPct.toFixed(1)}%).`
        : `Hyperdynamic LV systolic function (LVEF ${fn.lvefPct.toFixed(1)}%).`
    )
  } else {
    bullets.push(
      lang === 'id'
        ? `Ukuran dan fungsi sistolik LV normal (LVEF ${fn.lvefPct.toFixed(1)}%, LVEDVi ${fn.lvedvi.toFixed(0)} mL/m²).`
        : `Normal LV cavity size and systolic function (LVEF ${fn.lvefPct.toFixed(1)}%, LVEDVi ${fn.lvedvi.toFixed(0)} mL/m²).`
    )
  }

  // 2. LV Hypertrophy / HCM check
  if (fn.maxWallThicknessMm >= 15 || fn.lvMassi > refs.lvMassi.high) {
    escalate(fn.maxWallThicknessMm >= 15 ? 'critical' : 'warning')
    bullets.push(
      lang === 'id'
        ? `Hipertrofi miokardium LV signifikan (ketebalan dinding maks ${fn.maxWallThicknessMm.toFixed(1)} mm, LVMi ${fn.lvMassi.toFixed(0)} g/m²).`
        : `Significant LV myocardial hypertrophy (max wall thickness ${fn.maxWallThicknessMm.toFixed(1)} mm, LVMi ${fn.lvMassi.toFixed(0)} g/m²).`
    )
    if (fn.maxWallThicknessMm >= 15 && tissue.lgeScarPct >= 10) {
      recommendations.push(
        lang === 'id'
          ? `Beban LGE ${tissue.lgeScarPct.toFixed(1)}% pada fenotipe HCM: evaluasi skor risiko SCD (ESC HCM Risk-SCD) & skrining keluarga.`
          : `LGE burden ${tissue.lgeScarPct.toFixed(1)}% in HCM phenotype: perform ESC HCM Risk-SCD stratification & family cascade screening.`
      )
    }
  }

  // 3. LGE Scar & Viability
  if (tissue.lgeScarPct > 0) {
    escalate(tissue.lgeScarPct >= 15 ? 'critical' : 'warning')
    const patternText =
      cmrCase.tissue.lgePattern === 'subendocardial_transmural'
        ? lang === 'id'
          ? 'pola iskemik subendokardial–transmural (teritori LAD)'
          : 'ischemic subendocardial-to-transmural pattern (LAD territory)'
        : cmrCase.tissue.lgePattern === 'subepicardial_lateral'
          ? lang === 'id'
            ? 'pola non-iskemik subepikardial dinding lateral'
            : 'non-ischemic lateral wall subepicardial pattern'
          : lang === 'id'
            ? 'pola mid-wall / RV insertion point'
            : 'mid-wall / RV insertion point pattern'

    bullets.push(
      lang === 'id'
        ? `LGE positif (${lgeAlgo}): ${tissue.lgeScarPct.toFixed(1)}% massa LV (${tissue.lgeScarMassG.toFixed(1)} g), ${patternText}.`
        : `Positive LGE (${lgeAlgo}): ${tissue.lgeScarPct.toFixed(1)}% of LV mass (${tissue.lgeScarMassG.toFixed(1)} g), ${patternText}.`
    )
    if (tissue.nonViableSegmentsCount > 0) {
      recommendations.push(
        lang === 'id'
          ? `${tissue.nonViableSegmentsCount} segmen non-viabel (transmuralitas >50%), ${tissue.viableSegmentsCount} segmen viabel — jadikan panduan keputusan revaskularisasi.`
          : `${tissue.nonViableSegmentsCount} non-viable segments (>50% transmurality), ${tissue.viableSegmentsCount} viable — guide revascularization strategy accordingly.`
      )
    }
  }

  // 4. Lake Louise Criteria (Myocarditis)
  if (tissue.lakeLouiseMet) {
    escalate('critical')
    bullets.push(
      lang === 'id'
        ? `Memenuhi Kriteria Lake Louise 2018: edema miokardium (T2 ${tissue.t2Ms} ms) + cedera non-iskemik (Native T1 ${tissue.nativeT1Ms} ms, ECV ${tissue.ecvPct}%).`
        : `Meets 2018 Lake Louise Criteria: myocardial edema (T2 ${tissue.t2Ms} ms) + non-ischemic injury (Native T1 ${tissue.nativeT1Ms} ms, ECV ${tissue.ecvPct}%).`
    )
    recommendations.push(
      lang === 'id'
        ? 'Anjurkan restriksi olahraga kompetitif 3–6 bulan dan evaluasi CMR kontrol untuk resolusi inflamasi.'
        : 'Advise exercise restriction for 3–6 months and consider follow-up CMR to confirm inflammatory resolution.'
    )
  }

  // 5. Myocardial Iron Overload (T2*)
  if (tissue.t2StarMs < 20) {
    escalate(tissue.t2StarMs < 10 ? 'critical' : 'warning')
    bullets.push(
      lang === 'id'
        ? `Beban besi miokardium ${tissue.t2StarMs < 10 ? 'BERAT' : 'ringan–sedang'}: T2* ${tissue.t2StarMs.toFixed(1)} ms (estimasi [Fe] ${tissue.myocardialIronMgG} mg/g berat kering).`
        : `${tissue.t2StarMs < 10 ? 'SEVERE' : 'Mild-to-moderate'} myocardial iron overload: T2* ${tissue.t2StarMs.toFixed(1)} ms (est. [Fe] ${tissue.myocardialIronMgG} mg/g dry weight).`
    )
    if (tissue.t2StarMs < 10) {
      recommendations.push(
        lang === 'id'
          ? 'T2* < 10 ms berisiko tinggi gagal jantung: intensifikasi terapi kelasi besi segera dan ulangi T2* CMR dalam 6 bulan.'
          : 'T2* < 10 ms carries high heart failure risk: urgent iron chelation intensification and repeat T2* CMR in 6 months.'
      )
    }
  }

  // 6. Valvular Regurgitation & Shunt (2D Flow)
  if (flow.aoRegurgFractionPct >= 30) {
    escalate('critical')
    bullets.push(
      lang === 'id'
        ? `Regurgitasi aorta ${flow.aoRegurgFractionPct >= 40 ? 'berat' : 'sedang–berat'} (RF ${flow.aoRegurgFractionPct}%, volume regurgitasi ${flow.aoBackwardMl} mL/denyut).`
        : `${flow.aoRegurgFractionPct >= 40 ? 'Severe' : 'Moderate-to-severe'} aortic regurgitation (RF ${flow.aoRegurgFractionPct}%, regurgitant volume ${flow.aoBackwardMl} mL/beat).`
    )
    recommendations.push(
      lang === 'id'
        ? 'Korelasikan derajat regurgitasi aorta & dilatasi LV dengan gejala klinis untuk timing intervensi katup aorta.'
        : 'Correlate AR severity and LV dilation with symptoms to determine optimal timing for aortic valve intervention.'
    )
  }

  if (flow.qpQsRatio >= 1.5) {
    escalate('critical')
    bullets.push(
      lang === 'id'
        ? `Shunt kiri-ke-kanan bermakna secara hemodinamik (Qp:Qs = ${flow.qpQsRatio}, dilatasi ruang kanan RVEDVi ${fn.rvedvi.toFixed(0)} mL/m²).`
        : `Hemodynamically significant left-to-right shunt (Qp:Qs = ${flow.qpQsRatio}, RV volume overload RVEDVi ${fn.rvedvi.toFixed(0)} mL/m²).`
    )
    recommendations.push(
      lang === 'id'
        ? 'Qp:Qs ≥ 1.5 disertai overload RV: pertimbangkan penutupan defek (perkutaneus/bedah) sesuai evaluasi anatomi rim.'
        : 'Qp:Qs ≥ 1.5 with RV volume overload: evaluate suitability for percutaneous or surgical defect closure.'
    )
  }

  // 7. Subclinical Strain check
  if (cmrCase.strain.glsPct > -16.5) {
    bullets.push(
      lang === 'id'
        ? `Deformasi longitudinal terganggu (GLS ${cmrCase.strain.glsPct.toFixed(1)}%, normal < -16.5%).`
        : `Impaired longitudinal deformation (GLS ${cmrCase.strain.glsPct.toFixed(1)}%, normal < -16.5%).`
    )
  }

  // Headline synthesis
  let headline: string
  if (severity === 'normal') {
    headline =
      lang === 'id'
        ? 'Fungsi Biventrikular, Aliran & Karakterisasi Jaringan Normal'
        : 'Normal Biventricular Function, Flow & Tissue Characterization'
  } else if (tissue.t2StarMs < 10) {
    headline =
      lang === 'id'
        ? 'Beban Besi Miokardium Berat (T2* < 10 ms)'
        : 'Severe Myocardial Iron Overload (T2* < 10 ms)'
  } else if (tissue.lakeLouiseMet) {
    headline =
      lang === 'id'
        ? 'Miokarditis Akut (Kriteria Lake Louise 2018 Positif)'
        : 'Acute Myocarditis (2018 Lake Louise Criteria Positive)'
  } else if (flow.aoRegurgFractionPct >= 30 && flow.qpQsRatio >= 1.5) {
    headline =
      lang === 'id'
        ? 'Regurgitasi Aorta Berat & Shunt Kiri-ke-Kanan Signifikan'
        : 'Severe Aortic Regurgitation & Significant L→R Shunt'
  } else if (fn.maxWallThicknessMm >= 15) {
    headline =
      lang === 'id'
        ? 'Kardiomiopati Hipertrofik (HCM) dengan Fibrosis LGE'
        : 'Hypertrophic Cardiomyopathy (HCM) with LGE Fibrosis'
  } else if (fn.lvefPct < 45 && tissue.lgeScarPct > 5) {
    headline =
      lang === 'id'
        ? 'Kardiomiopati Iskemik dengan Skar Transmural & Penurunan LVEF'
        : 'Ischemic Cardiomyopathy with Transmural Scar & Reduced LVEF'
  } else {
    headline =
      lang === 'id'
        ? 'Temuan Abnormal Terdeteksi — Lihat Rincian Kuantitatif'
        : 'Abnormal CMR Findings Detected — Review Quantitative Details'
  }

  if (recommendations.length === 0) {
    recommendations.push(
      lang === 'id'
        ? 'Tidak ditemukan kelainan struktural atau jaringan signifikan; korelasikan dengan klinis pasien.'
        : 'No significant structural or myocardial tissue abnormality identified; correlate clinically.'
    )
  }

  return { severity, headline, bullets, recommendations }
}

/** Generate clean SCMR-compliant plain-text report ready to paste into SIMRS / RIS / EMR */
export function buildPlainTextScmrReport(
  cmrCase: CmrCase,
  fn: ComputedFunctionMetrics,
  tissue: ComputedTissueMetrics,
  flow: ComputedFlowMetrics,
  insight: ClinicalInsight,
  customImpression: string,
  lang: Language,
  lgeAlgo: LgeAlgorithm
): string {
  const p = cmrCase.patient
  if (lang === 'id') {
    return [
      `====================================================================`,
      `LAPORAN TERSTRUKTUR CARDIAC MRI (STANDAR SCMR) — KardiaCMR`,
      `====================================================================`,
      `Pasien        : ${p.name} (No. RM: ${p.id})`,
      `Usia / Gender : ${p.age} thn / ${p.sex === 'M' ? 'Laki-laki' : 'Perempuan'}`,
      `Antropometri  : TB ${p.heightCm} cm | BB ${p.weightKg} kg | BSA ${fn.bsaM2.toFixed(2)} m² | HR ${p.heartRate} bpm | Hct ${Math.round(p.hematocrit * 100)}%`,
      `Tanggal / Alat: ${p.studyDate} | ${p.scanner} (${p.fieldStrength.toFixed(1)}T)`,
      `Indikasi      : ${p.indicationId}`,
      ``,
      `1. FUNGSI & VOLUMETRI VENTRIKEL (SAX SIMPSON & BIPLANAR ATRIA)`,
      `   - LVEDV / LVEDVi : ${fn.lvedvMl.toFixed(0)} mL / ${fn.lvedvi.toFixed(1)} mL/m²`,
      `   - LVESV / LVESVi : ${fn.lvesvMl.toFixed(0)} mL / ${fn.lvesvi.toFixed(1)} mL/m²`,
      `   - LVSV  / LVEF   : ${fn.lvsvMl.toFixed(0)} mL / ${fn.lvefPct.toFixed(1)} %`,
      `   - Massa LV / LVMi: ${fn.lvMassG.toFixed(0)} g / ${fn.lvMassi.toFixed(1)} g/m² (Dinding maks: ${fn.maxWallThicknessMm.toFixed(1)} mm)`,
      `   - RVEDV / RVEDVi : ${fn.rvedvMl.toFixed(0)} mL / ${fn.rvedvi.toFixed(1)} mL/m² | RVEF: ${fn.rvefPct.toFixed(1)} %`,
      `   - LAVi / LAEF    : ${fn.lavi.toFixed(1)} mL/m² / ${fn.laefPct.toFixed(1)} % | RAVi: ${fn.ravi.toFixed(1)} mL/m²`,
      ``,
      `2. KARAKTERISASI JARINGAN MIOKARDIUM`,
      `   - LGE (${lgeAlgo})  : Skar ${tissue.lgeScarPct.toFixed(1)}% LV (${tissue.lgeScarMassG.toFixed(1)} g) | Viabel: ${tissue.viableSegmentsCount}/17 segmen`,
      `   - T1 / ECV Map   : Native T1 ${tissue.nativeT1Ms} ms | ECV ${tissue.ecvPct.toFixed(1)}% (Hct ${Math.round(p.hematocrit * 100)}%)`,
      `   - T2 Edema       : ${tissue.t2Ms} ms | Lake Louise 2018: ${tissue.lakeLouiseMet ? 'POSITIF' : 'Negatif'}`,
      `   - T2* Besi       : ${tissue.t2StarMs.toFixed(1)} ms (Estimasi [Fe] ${tissue.myocardialIronMgG} mg/g)`,
      `   - Perfusi Global : MPRI ${tissue.globalMpri}`,
      ``,
      `3. ALIRAN 2D PHASE-CONTRAST & SHUNT`,
      `   - Aorta Asendens : Forward ${flow.aoForwardMl} mL | Regurgitasi ${flow.aoBackwardMl} mL (RF ${flow.aoRegurgFractionPct}%) | Vmax ${flow.aoPeakVelCmS} cm/s (ΔP ${flow.aoPeakGradientMmHg} mmHg)`,
      `   - MPA (Pulmonal) : Forward ${flow.mpaForwardMl} mL | Net ${flow.mpaNetMl} mL (RF ${flow.mpaRegurgFractionPct}%) | Vmax ${flow.mpaPeakVelCmS} cm/s`,
      `   - Rasio Qp : Qs  : ${flow.qpQsRatio}`,
      ``,
      `4. FEATURE TRACKING STRAIN 2D`,
      `   - GLS: ${cmrCase.strain.glsPct.toFixed(1)}% | GCS: ${cmrCase.strain.gcsPct.toFixed(1)}% | GRS: +${cmrCase.strain.grsPct.toFixed(1)}% | Torsi: ${cmrCase.strain.torsionDegCm} °/cm`,
      ``,
      `5. KESAN KLINIS & REKOMENDASI`,
      `   KESAN UTAMA: ${insight.headline}`,
      ...customImpression.split('\n').map((line) => `   ${line}`),
      `====================================================================`,
    ].join('\n')
  }

  return [
    `====================================================================`,
    `STRUCTURED CARDIAC MRI REPORT (SCMR STANDARD) — KardiaCMR`,
    `====================================================================`,
    `Patient       : ${p.name} (MRN: ${p.id})`,
    `Age / Sex     : ${p.age} yrs / ${p.sex === 'M' ? 'Male' : 'Female'}`,
    `Biometrics    : Ht ${p.heightCm} cm | Wt ${p.weightKg} kg | BSA ${fn.bsaM2.toFixed(2)} m² | HR ${p.heartRate} bpm | Hct ${Math.round(p.hematocrit * 100)}%`,
    `Date / System : ${p.studyDate} | ${p.scanner} (${p.fieldStrength.toFixed(1)}T)`,
    `Indication    : ${p.indicationEn}`,
    ``,
    `1. VENTRICULAR & ATRIAL FUNCTION (SAX SIMPSON + BIPLANAR LAX)`,
    `   - LVEDV / LVEDVi : ${fn.lvedvMl.toFixed(0)} mL / ${fn.lvedvi.toFixed(1)} mL/m²`,
    `   - LVESV / LVESVi : ${fn.lvesvMl.toFixed(0)} mL / ${fn.lvesvi.toFixed(1)} mL/m²`,
    `   - LVSV  / LVEF   : ${fn.lvsvMl.toFixed(0)} mL / ${fn.lvefPct.toFixed(1)} %`,
    `   - LV Mass / LVMi : ${fn.lvMassG.toFixed(0)} g / ${fn.lvMassi.toFixed(1)} g/m² (Max wall: ${fn.maxWallThicknessMm.toFixed(1)} mm)`,
    `   - RVEDV / RVEDVi : ${fn.rvedvMl.toFixed(0)} mL / ${fn.rvedvi.toFixed(1)} mL/m² | RVEF: ${fn.rvefPct.toFixed(1)} %`,
    `   - LAVi / LAEF    : ${fn.lavi.toFixed(1)} mL/m² / ${fn.laefPct.toFixed(1)} % | RAVi: ${fn.ravi.toFixed(1)} mL/m²`,
    ``,
    `2. MYOCARDIAL TISSUE CHARACTERIZATION`,
    `   - LGE (${lgeAlgo})  : Scar ${tissue.lgeScarPct.toFixed(1)}% LV (${tissue.lgeScarMassG.toFixed(1)} g) | Viable: ${tissue.viableSegmentsCount}/17 segments`,
    `   - T1 / ECV Map   : Native T1 ${tissue.nativeT1Ms} ms | ECV ${tissue.ecvPct.toFixed(1)}% (Hct ${Math.round(p.hematocrit * 100)}%)`,
    `   - T2 Edema       : ${tissue.t2Ms} ms | 2018 Lake Louise: ${tissue.lakeLouiseMet ? 'POSITIVE' : 'Negative'}`,
    `   - T2* Iron       : ${tissue.t2StarMs.toFixed(1)} ms (Est. [Fe] ${tissue.myocardialIronMgG} mg/g dry wt)`,
    `   - Global Perfusion: MPRI ${tissue.globalMpri}`,
    ``,
    `3. 2D PHASE-CONTRAST FLOW & SHUNT`,
    `   - Ascending Aorta: Forward ${flow.aoForwardMl} mL | Regurg ${flow.aoBackwardMl} mL (RF ${flow.aoRegurgFractionPct}%) | Vmax ${flow.aoPeakVelCmS} cm/s (ΔP ${flow.aoPeakGradientMmHg} mmHg)`,
    `   - Main Pulm Art  : Forward ${flow.mpaForwardMl} mL | Net ${flow.mpaNetMl} mL (RF ${flow.mpaRegurgFractionPct}%) | Vmax ${flow.mpaPeakVelCmS} cm/s`,
    `   - Qp : Qs Ratio  : ${flow.qpQsRatio}`,
    ``,
    `4. 2D FEATURE TRACKING STRAIN`,
    `   - GLS: ${cmrCase.strain.glsPct.toFixed(1)}% | GCS: ${cmrCase.strain.gcsPct.toFixed(1)}% | GRS: +${cmrCase.strain.grsPct.toFixed(1)}% | Torsion: ${cmrCase.strain.torsionDegCm} °/cm`,
    ``,
    `5. CLINICAL IMPRESSION & RECOMMENDATIONS`,
    `   PRIMARY IMPRESSION: ${insight.headline}`,
    ...customImpression.split('\n').map((line) => `   ${line}`),
    `====================================================================`,
  ].join('\n')
}
