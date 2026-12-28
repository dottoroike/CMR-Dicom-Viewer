import React, { useRef } from 'react'
import {
  Activity,
  FileText,
  FolderUp,
  Gauge,
  Globe,
  HeartPulse,
  Layers,
  ScanEye,
  Waves,
} from 'lucide-react'
import type { CmrCase, Language, ModuleId } from '../types/cmr'
import { getTranslations } from '../i18n/translations'

interface TopBarProps {
  cases: CmrCase[]
  activeCase: CmrCase
  onSelectCase: (caseId: string) => void
  activeModule: ModuleId
  onSelectModule: (mod: ModuleId) => void
  lang: Language
  onToggleLang: () => void
  onUploadDicomFiles: (files: FileList | File[]) => void
}

const MODULE_ICONS: Record<ModuleId, React.ComponentType<{ className?: string }>> = {
  viewer: ScanEye,
  function: HeartPulse,
  tissue: Layers,
  flow: Waves,
  strain: Gauge,
  report: FileText,
}

export const TopBar: React.FC<TopBarProps> = ({
  cases,
  activeCase,
  onSelectCase,
  activeModule,
  onSelectModule,
  lang,
  onToggleLang,
  onUploadDicomFiles,
}) => {
  const t = getTranslations(lang)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const folderInputRef = useRef<HTMLInputElement | null>(null)

  const modules: ModuleId[] = ['viewer', 'function', 'tissue', 'flow', 'strain', 'report']

  return (
    <header className="no-print h-13 bg-[#0C1016] border-b border-slate-800/90 px-3 flex items-center justify-between gap-2 shrink-0 z-30">
      {/* Left: Brand Identity + Case Selector */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-teal-500/15 border border-teal-500/35 flex items-center justify-center">
            <Activity className="w-4 h-4 text-teal-400" />
          </div>
          <div className="leading-none">
            <h1 className="text-sm font-bold tracking-tight text-slate-100">
              Kardia<span className="text-teal-400">CMR</span>
            </h1>
            <div className="text-[9.5px] text-slate-500 hidden sm:block">{t.appTagline}</div>
          </div>
        </div>

        <div className="h-5 w-px bg-slate-800 hidden md:block" />

        {/* Case Switcher */}
        <div className="flex items-center gap-1.5 min-w-0">
          <select
            id="case-selector"
            value={activeCase.id}
            onChange={(e) => onSelectCase(e.target.value)}
            aria-label={t.topbar.selectCase}
            className="max-w-[180px] lg:max-w-[260px] truncate bg-[#131922] border border-slate-700/80 hover:border-slate-600 rounded-md px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-teal-500 cursor-pointer"
          >
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                [{c.shortTag}] {lang === 'id' ? c.labelId : c.labelEn}
              </option>
            ))}
          </select>

          <button
            id="btn-load-dicom"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[#151C26] hover:bg-slate-800 border border-slate-700/80 text-slate-200 transition-colors cursor-pointer shrink-0"
            title={lang === 'id' ? 'Pilih file DICOM (tanpa ekstensi / .dcm / .ima / .zip)' : 'Select DICOM files (extensionless / .dcm / .ima / .zip)'}
          >
            <FolderUp className="w-3.5 h-3.5 text-teal-400" />
            <span className="hidden sm:inline">{t.topbar.loadDicom}</span>
          </button>
          <button
            id="btn-load-dicom-folder"
            onClick={() => folderInputRef.current?.click()}
            className="flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium bg-[#151C26] hover:bg-slate-800 border border-slate-700/80 text-slate-300 transition-colors cursor-pointer shrink-0"
            title={lang === 'id' ? 'Pilih seluruh folder studi DICOM (PACS / CD MRI)' : 'Select entire DICOM study folder (PACS / MRI CD)'}
          >
            <span className="hidden xl:inline">{lang === 'id' ? 'Folder' : 'Folder'}</span>
            <span className="xl:hidden text-[11px]">📁</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadDicomFiles(e.target.files)
                e.target.value = ''
              }
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadDicomFiles(e.target.files)
                e.target.value = ''
              }
            }}
          />
        </div>
      </div>

      {/* Center: 6 Unified CMR Module Tabs */}
      <nav aria-label="CMR Modules" className="flex items-center gap-0.5 bg-[#090C10] p-1 rounded-lg border border-slate-800/80 overflow-x-auto">
        {modules.map((mod) => {
          const Icon = MODULE_ICONS[mod]
          const active = activeModule === mod
          return (
            <button
              key={mod}
              id={`nav-module-${mod}`}
              onClick={() => onSelectModule(mod)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-500/35'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">{t.modules[mod]}</span>
            </button>
          )
        })}
      </nav>

      {/* Right: Bilingual Switch */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          id="btn-toggle-lang"
          onClick={onToggleLang}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-[#151C26] hover:bg-slate-800 border border-slate-700/80 text-slate-200 cursor-pointer"
          title="Switch Bahasa Indonesia / English"
        >
          <Globe className="w-3.5 h-3.5 text-teal-400" />
          <span className="font-mono-num">{lang === 'id' ? 'ID' : 'EN'}</span>
        </button>
      </div>
    </header>
  )
}
