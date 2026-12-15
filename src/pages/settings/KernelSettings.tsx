import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/lib/errors'
import { useI18n, type MessageKey } from '@/lib/i18n'
import type { KernelHealth } from '@/types/api'

interface KernelSettingsProps {
  /** Desktop-only bridge call; absent in web previews and tests. */
  onHealth?(force?: boolean): Promise<KernelHealth[]>
}

/**
 * Dedicated kernel section: read-only health reports for every installed
 * harness kernel. Deliberately separate from General/Agent so the crowded
 * sections stay untouched; upgrading kernels stays a manual, external act.
 */
export function KernelSettings({ onHealth }: KernelSettingsProps) {
  const { t } = useI18n()
  const [reports, setReports] = useState<KernelHealth[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async (force: boolean) => {
    if (!onHealth) return
    setLoading(true)
    setError('')
    try {
      setReports(await onHealth(force))
      setLoaded(true)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setLoading(false)
    }
  }, [onHealth])

  useEffect(() => { void load(false) }, [load])

  return (
    <section className="settings-group kernel-settings">
      <h1>{t('kernel.title')}</h1>
      <p className="settings-group__description">{t('kernel.description')}</p>
      {!onHealth ? <p className="settings-note">{t('kernel.desktopOnly')}</p> : (
        <>
          <div className="kernel-settings__bar">
            <button type="button" className="button" disabled={loading} onClick={() => { void load(true) }}>
              <RefreshCw size={13} />{loading ? t('kernel.rechecking') : t('kernel.recheck')}
            </button>
          </div>
          {error ? <p className="settings-error" role="alert">{error}</p> : null}
          {loaded && reports.length === 0 ? <p className="settings-note">{t('kernel.empty')}</p> : null}
          <div className="kernel-list">
            {reports.map((report) => {
              const healthy = report.found && report.checks.every((check) => check.ok)
              return (
                <article className="kernel-card" key={report.id}>
                  <header className="kernel-card__head">
                    <h2>{report.productName}</h2>
                    <span className={`kernel-card__state ${healthy ? 'is-ok' : 'is-bad'}`}>
                      {!report.found ? t('kernel.missing') : healthy ? t('kernel.ready') : t('kernel.attention')}
                    </span>
                  </header>
                  <p className="kernel-card__detail">{report.detail}</p>
                  {report.path ? <code className="kernel-card__path">{report.path}</code> : null}
                  <ul className="kernel-checks">
                    {report.checks.map((check) => (
                      <li key={check.id} className={check.ok ? 'kernel-check' : 'kernel-check is-bad'}>
                        <span className="kernel-check__label">{t(`kernel.check.${check.id}` as MessageKey)}</span>
                        <span className="kernel-check__detail">{check.detail}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}