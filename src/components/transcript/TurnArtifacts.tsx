import { useMemo, useState } from 'react'
import { Archive, ExternalLink, FileCode2, FileImage, FileSpreadsheet, FileText, PackageOpen } from 'lucide-react'
import type { MessagePart } from '@/types/api'
import { useI18n } from '@/lib/i18n'
import { collectTurnArtifacts, type TurnArtifactKind } from '@/lib/turn-artifacts'
import { useTranscriptActions } from './actions'

const ICONS: Record<TurnArtifactKind, typeof FileText> = {
  image: FileImage,
  archive: Archive,
  table: FileSpreadsheet,
  document: FileText,
  code: FileCode2,
  file: FileText,
}

interface TurnArtifactsProps {
  parts: readonly MessagePart[]
  streaming?: boolean
}

/**
 * A compact end-of-turn deliverable list. It deliberately waits for the turn
 * to finish so a streaming tool call does not repeatedly move the list under
 * the user's cursor.
 */
export function TurnArtifacts({ parts, streaming = false }: TurnArtifactsProps) {
  const { t } = useI18n()
  const actions = useTranscriptActions()
  const [expanded, setExpanded] = useState(false)
  const artifacts = useMemo(() => collectTurnArtifacts(parts), [parts])
  if (streaming || !artifacts.length || !actions?.openPath) return null

  const visible = expanded ? artifacts : artifacts.slice(0, 6)
  return <section className="turn-artifacts" aria-label={t('transcript.artifacts.title')}>
    <header className="turn-artifacts__head">
      <PackageOpen size={13} aria-hidden="true" />
      <span>{t('transcript.artifacts.title')}</span>
      <span className="turn-artifacts__count">{t('transcript.artifacts.count', { count: artifacts.length })}</span>
    </header>
    <div className="turn-artifacts__list">
      {visible.map((artifact) => {
        const Icon = ICONS[artifact.kind]
        return <button
          key={artifact.path}
          type="button"
          className="turn-artifact"
          title={artifact.path}
          aria-label={t('transcript.artifacts.open', { name: artifact.name })}
          onClick={() => actions.openPath?.(artifact.path)}
        >
          <span className={`turn-artifact__icon turn-artifact__icon--${artifact.kind}`} aria-hidden="true"><Icon size={14} /></span>
          <span className="turn-artifact__text"><span className="turn-artifact__name">{artifact.name}</span><span className="turn-artifact__meta">{artifact.extension.toUpperCase()}</span></span>
          <ExternalLink className="turn-artifact__open" size={11} aria-hidden="true" />
        </button>
      })}
    </div>
    {artifacts.length > 6 ? <button type="button" className="turn-artifacts__more" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
      {expanded ? t('transcript.artifacts.showLess') : t('transcript.artifacts.showAll', { count: artifacts.length - 6 })}
    </button> : null}
  </section>
}
