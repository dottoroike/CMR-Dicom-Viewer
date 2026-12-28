import React, { useRef, useState } from 'react'
import { FolderOpen, ShieldCheck, UploadCloud, User } from 'lucide-react'
import type { CmrCase, DicomSeries, Language, PatientDemographics, SeriesType } from '../types/cmr'
import { getTranslations } from '../i18n/translations'
import { computeBsa } from '../engine/referenceRanges'
import { extractFilesFromDataTransfer } from '../engine/dicomLoader'

interface SeriesSidebarProps {
  cmrCase: CmrCase
  activeSeriesId: string
  onSelectSeries: (series: DicomSeries) => void
  onUpdatePatient: (patch: Partial<PatientDemographics>) => void
  onDropDicomFiles: (files: FileList | File[]) => void
  lang: Language
}

const SERIES_BADGE: Record<SeriesType, { label: string; color: string }> = {
  SAX_CINE: { label: 'SAX', color: 'bg-red-500/20 text-red-300 border-red-500/30' },
  LAX_4CH: { label: '4CH', color: 'bg-sky-500/20 text-sky-300 border-sky-500/30' },
  LAX_2CH: { label: '2CH', color: 'bg-sky-500/20 text-sky-300 border-sky-500/30' },
  LAX_3CH: { label: '3CH', color: 'bg-sky-500/20 text-sky-300 border-sky-500/30' },
  LGE: { label: 'LGE', color: 'bg-orange-500/20 text-orange-300 border-orange-500/30' },
  T1_MAP: { label: 'T1', color: 'bg-amber-500/20 text-amber-300 border-amber-500/30' },
  T2_MAP: { label: 'T2', color: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30' },
  T2_STAR: { label: 'T2*', color: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' },
  FLOW_AO: { label: 'AO', color: 'bg-teal-500/20 text-teal-300 border-teal-500/30' },
  FLOW_MPA: { label: 'MPA', color: 'bg-rose-500/20 text-rose-300 border-rose-500/30' },
  PERFUSION: { label: 'PERF', color: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' },
}

export const SeriesSidebar: React.FC<SeriesSidebarProps> = ({
  cmrCase,
  activeSeriesId,
  onSelectSeries,
  onUpdatePatient,
  onDropDicomFiles,
  lang,
}) => {
  const t = getTranslations(lang)
  const [dragging, setDragging] = useState(false)
  const sidebarFileRef = useRef<HTMLInputElement | null>(null)
  const sidebarFolderRef = useRef<HTMLInputElement | null>(null)
  const p = cmrCase.patient
  const bsa = computeBsa(p.heightCm, p.weightKg)

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragging(false)
    const files = await extractFilesFromDataTransfer(e.dataTransfer)
    if (files.length > 0) {
      onDropDicomFiles(files)
    }
  }

  return (
    <aside
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={`no-print w-56 xl:w-60 shrink-0 bg-[#0D1117] border-r border-slate-800/90 flex flex-col overflow-hidden transition-colors ${
        dragging ? 'ring-2 ring-inset ring-teal-400 bg-teal-950/20' : ''
      }`}
    >
      {/* Series Stack List */}
      <div className="px-3 py-2 border-b border-slate-800/80 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {t.sidebar.seriesTitle}
        </span>
        <span className="text-[10px] font-mono-num text-slate-500">{cmrCase.series.length}</span>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {cmrCase.series.map((ser) => {
          const active = ser.id === activeSeriesId
          const badge = SERIES_BADGE[ser.type]
          return (
            <button
              key={ser.id}
              id={`series-item-${ser.type.toLowerCase()}`}
              onClick={() => onSelectSeries(ser)}
              className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer flex items-center gap-2.5 ${
                active
                  ? 'bg-[#17212B] border-teal-500/45 text-slate-100'
                  : 'bg-transparent border-transparent hover:bg-[#131922] text-slate-300'
              }`}
            >
              <span
                className={`text-[9.5px] font-mono-num font-bold px-1.5 py-1 rounded border shrink-0 w-10 text-center ${badge.color}`}
              >
                {badge.label}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium truncate">{ser.title}</div>
                <div className="text-[10px] font-mono-num text-slate-500 truncate">
                  {ser.sliceCount} {t.sidebar.slices} • {ser.phaseCount} {t.sidebar.phases}
                </div>
              </div>
            </button>
          )
        })}
      </div>

      {/* Local DICOM Dropzone + Quick Pickers */}
      <div className="px-2.5 py-2 border-t border-slate-800/80">
        <div className="rounded-lg border border-dashed border-slate-700/90 hover:border-teal-500/60 bg-[#0A0E14] p-2 text-center transition-colors">
          <UploadCloud className="w-4 h-4 text-teal-400 mx-auto mb-1" />
          <div className="text-[10px] text-slate-400 leading-snug">
            {lang === 'id'
              ? 'Tarik file, folder DICOM, atau .zip ke mana saja di layar'
              : 'Drop DICOM files, folder, or .zip anywhere on screen'}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => sidebarFileRef.current?.click()}
              className="px-1.5 py-1 rounded bg-slate-800/90 hover:bg-slate-700 text-[10px] font-medium text-slate-200 cursor-pointer"
            >
              {lang === 'id' ? 'File / ZIP' : 'Files / ZIP'}
            </button>
            <button
              type="button"
              onClick={() => sidebarFolderRef.current?.click()}
              className="px-1.5 py-1 rounded bg-teal-600/20 hover:bg-teal-600/30 border border-teal-500/35 text-[10px] font-medium text-teal-200 flex items-center justify-center gap-1 cursor-pointer"
            >
              <FolderOpen className="w-3 h-3" />
              Folder
            </button>
          </div>
          <input
            ref={sidebarFileRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onDropDicomFiles(e.target.files)
                e.target.value = ''
              }
            }}
          />
          <input
            ref={sidebarFolderRef}
            type="file"
            multiple
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onDropDicomFiles(e.target.files)
                e.target.value = ''
              }
            }}
          />
          <div className="mt-1.5 flex items-center justify-center gap-1 text-[9.5px] text-emerald-400 font-medium">
            <ShieldCheck className="w-3 h-3" />
            {t.sidebar.localPrivacy}
          </div>
        </div>
      </div>

      {/* Live Editable Patient Demographics & Biometrics */}
      <div className="border-t border-slate-800/90 p-2.5 bg-[#0A0D12] space-y-2">
        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
          <span className="flex items-center gap-1.5">
            <User className="w-3.5 h-3.5 text-teal-400" />
            {t.sidebar.patientTitle}
          </span>
          <span className="font-mono-num text-[10px] text-teal-400">BSA {bsa.toFixed(2)} m²</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          <label className="flex flex-col gap-0.5">
            <span className="text-[9.5px] text-slate-500">{t.sidebar.age}</span>
            <input
              type="number"
              min={5}
              max={105}
              value={p.age}
              onChange={(e) => onUpdatePatient({ age: Math.max(5, Number(e.target.value) || 30) })}
              className="bg-[#121720] border border-slate-800 rounded px-2 py-1 font-mono-num text-slate-200 outline-none focus:border-teal-500"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[9.5px] text-slate-500">{t.sidebar.sex}</span>
            <select
              value={p.sex}
              onChange={(e) => onUpdatePatient({ sex: e.target.value as 'M' | 'F' })}
              className="bg-[#121720] border border-slate-800 rounded px-1.5 py-1 text-slate-200 outline-none focus:border-teal-500"
            >
              <option value="M">{t.sidebar.male}</option>
              <option value="F">{t.sidebar.female}</option>
            </select>
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[9.5px] text-slate-500">{t.sidebar.height} (cm)</span>
            <input
              type="number"
              min={100}
              max={230}
              value={p.heightCm}
              onChange={(e) => onUpdatePatient({ heightCm: Math.max(100, Number(e.target.value) || 170) })}
              className="bg-[#121720] border border-slate-800 rounded px-2 py-1 font-mono-num text-slate-200 outline-none focus:border-teal-500"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[9.5px] text-slate-500">{t.sidebar.weight} (kg)</span>
            <input
              type="number"
              min={20}
              max={200}
              value={p.weightKg}
              onChange={(e) => onUpdatePatient({ weightKg: Math.max(20, Number(e.target.value) || 65) })}
              className="bg-[#121720] border border-slate-800 rounded px-2 py-1 font-mono-num text-slate-200 outline-none focus:border-teal-500"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[9.5px] text-slate-500">{t.sidebar.hr} (bpm)</span>
            <input
              type="number"
              min={35}
              max={160}
              value={p.heartRate}
              onChange={(e) => onUpdatePatient({ heartRate: Math.max(35, Number(e.target.value) || 70) })}
              className="bg-[#121720] border border-slate-800 rounded px-2 py-1 font-mono-num text-slate-200 outline-none focus:border-teal-500"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[9.5px] text-slate-500">{t.sidebar.hct} (%)</span>
            <input
              type="number"
              min={20}
              max={65}
              value={Math.round(p.hematocrit * 100)}
              onChange={(e) =>
                onUpdatePatient({ hematocrit: Math.max(0.2, Math.min(0.65, (Number(e.target.value) || 42) / 100)) })
              }
              className="bg-[#121720] border border-slate-800 rounded px-2 py-1 font-mono-num text-slate-200 outline-none focus:border-teal-500"
            />
          </label>
        </div>
      </div>
    </aside>
  )
}
