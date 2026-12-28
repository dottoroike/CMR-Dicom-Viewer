import React from 'react'
import { AlertCircle, CheckCircle2, Sparkles } from 'lucide-react'
import type { ClinicalInsight } from '../engine/clinicalIntelligence'
import type { Language } from '../types/cmr'
import { getTranslations } from '../i18n/translations'

interface SmartInsightCardProps {
  insight: ClinicalInsight
  lang: Language
}

export const SmartInsightCard: React.FC<SmartInsightCardProps> = ({ insight, lang }) => {
  const t = getTranslations(lang)

  const toneStyles =
    insight.severity === 'critical'
      ? 'bg-rose-950/30 border-rose-500/35'
      : insight.severity === 'warning'
        ? 'bg-amber-950/25 border-amber-500/35'
        : 'bg-emerald-950/25 border-emerald-500/30'

  const accentText =
    insight.severity === 'critical'
      ? 'text-rose-300'
      : insight.severity === 'warning'
        ? 'text-amber-300'
        : 'text-emerald-300'

  return (
    <div className={`rounded-lg border p-3 ${toneStyles}`}>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-teal-400" />
          {t.smartInsight.title}
        </span>
        <span className="text-[9.5px] font-mono-num text-teal-400 bg-teal-500/10 px-1.5 py-0.5 rounded">
          {t.smartInsight.liveSync}
        </span>
      </div>

      <div className={`text-xs font-semibold flex items-start gap-1.5 ${accentText}`}>
        {insight.severity === 'normal' ? (
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
        ) : (
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
        )}
        <span>{insight.headline}</span>
      </div>

      <ul className="mt-2 space-y-1 text-[11px] text-slate-300 list-disc pl-4">
        {insight.bullets.slice(0, 3).map((b, i) => (
          <li key={i} className="leading-snug">
            {b}
          </li>
        ))}
      </ul>
    </div>
  )
}
