# CMR Dicom Viewer (KardiaCMR)

**Lightweight, Smart, Modern, 100% Client-Side Cardiac MR Workstation & DICOM Viewer**

Live App (GitHub Pages): **https://dottoroike.github.io/CMR-Dicom-Viewer/**

## Fitur Utama / Key Features

- **100% Client-Side DICOM Viewer (`dicom-parser`)**: Drag & drop file `.dcm` lokal langsung di browser tanpa unggah data pasien ke server (*Zero Upload / Privacy-First*), dilengkapi klasifikasi seri CMR otomatis (`SAX Cine`, `4CH`, `2CH`, `3CH`, `LGE`, `T1/T2/T2* Map`, `2D Flow`, `Perfusion`).
- **6 Kasus Klinis Siap Uji**: *Normal Healthy Heart*, *Anterior STEMI / Ischemic CM*, *Asymmetric Septal HCM*, *Acute Myocarditis (Lake Louise +)*, *Beta-Thalassemia Severe Iron Overload (T2\* 8.4 ms)*, dan *Severe Aortic Regurgitation + ASD Shunt (Qp:Qs ~1.85)*.
- **Viewport Interaktif 60fps**: Cine playback tersinkronisasi ECG R-R, mode **1×1 Focus** & **Quad 2×2**, preset Window/Level, Zoom/Pan, Penggaris (mm), ROI Intensitas, **AI Auto-Kontur**, serta edit titik kontur LV Endo / LV Epi / RV Endo secara langsung.
- **Fungsi LV/RV/Atria**: Kalkulasi metode Simpson SAX & biplanar atria real-time (LVEDV, LVESV, LVEF, Massa LV, CO/CI, BSA Mosteller, Z-Score referensi *Healthy Hearts / SCMR*), kurva Volume-Time, dan **Peta Polar AHA 17-Segmen** dengan batas teritori koroner (`LAD` / `LCx` / `RCA`).
- **Karakterisasi Jaringan**: LGE/Skar (`FWHM`, `2SD`, `3SD`, `5SD`, `6SD` + viabilitas), T1 & ECV terkoreksi Hematokrit (1.5T/3.0T + Inferno/Turbo/Viridis LUT), T2 Edema + **Kriteria Lake Louise 2018**, T2\* Besi (kurva multi-echo + rumus Carpenter), serta Perfusi Stress/Rest (MPRI).
- **2D Phase-Contrast Flow & Shunt**: Aorta vs MPA, **Qp:Qs**, Fraksi Regurgitasi (`RF%`), gradien puncak ($\Delta P = 4v^2$), Background Phase Offset Correction, dan **VENC Anti-Aliasing Unwrap**.
- **Feature Tracking Strain 2D**: GLS, GCS, GRS, Torsi LV, Disinkroni Mekanik, kurva deformasi, dan peta polar 17-segmen.
- **Laporan Terstruktur SCMR Bilingual (ID / EN)**: Ringkasan klinis pintar otomatis (dapat diedit), 3 peta polar AHA, salin teks siap paste ke **SIMRS / RIS / EMR**, ekspor JSON, dan cetak PDF rapi.

## Menjalankan Secara Lokal / Local Development

```bash
npm install
npm run dev
```

Build produksi:

```bash
npm run build
```

> **Catatan Klinis / Disclaimer**: Aplikasi ini ditujukan sebagai workstation visualisasi, edukasi, dan alat bantu kuantifikasi CMR berbasis browser. Validasi dan keputusan diagnostik akhir tetap menjadi tanggung jawab dokter spesialis radiologi / kardiologi.
