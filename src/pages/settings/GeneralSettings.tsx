import { useI18n, type MessageKey } from '@/lib/i18n'
import { COMPACT_TOKEN_CAP_OPTIONS, type AppSettings } from '@/types/api'
import type { SettingsSectionProps } from './contracts'
import { SettingsToggle } from './SettingsToggle'

// Option tables carry keys so the English text stays in the catalog only.
const checkoutStrategies: Array<{ value: AppSettings['checkoutStrategy']; label: MessageKey }> = [
  { value: 'worktree', label: 'settings.general.checkout.worktrees' },
  { value: 'branch', label: 'settings.general.checkout.branches' },
]

const inspectorTabs: Array<{ value: AppSettings['defaultInspectorTab']; label: MessageKey }> = [
  { value: 'summary', label: 'settings.general.inspectorTab.summary' },
  { value: 'tasks', label: 'settings.general.inspectorTab.tasks' },
  { value: 'changes', label: 'settings.general.inspectorTab.changes' },
  { value: 'browser', label: 'settings.general.inspectorTab.browser' },
  { value: 'files', label: 'settings.general.inspectorTab.files' },
  { value: 'images', label: 'settings.general.inspectorTab.images' },
]

const residentSessionOptions = [0, 1, 2, 3, 4, 6, 8] as const
const compactThresholdOptions = [0, 70, 80, 90] as const
const compactKeepTurnOptions = [0, 1, 2, 3] as const

export function GeneralSettings({ settings, onUpdate, platform }: SettingsSectionProps & { platform: NodeJS.Platform }) {
  const { t } = useI18n()
  return (
    <>
      <header><h1>{t('settings.general')}</h1><p>{t('settings.general.description')}</p></header>
      <section className="settings-group">
        <h2>{t('settings.general.window.title')}</h2>
        <SettingsToggle checked={settings.sidebarOpen} onChange={(sidebarOpen) => { void onUpdate({ sidebarOpen }) }} label={t('settings.general.sidebar.label')} description={t('settings.general.sidebar.description')} />
        <SettingsToggle checked={settings.inspectorOpen} onChange={(inspectorOpen) => { void onUpdate({ inspectorOpen }) }} label={t('settings.general.inspector.label')} description={t('settings.general.inspector.description')} />
        <SettingsToggle checked={settings.showFileChangesPopup} onChange={(showFileChangesPopup) => { void onUpdate({ showFileChangesPopup }) }} label={t('settings.general.fileChanges.label')} description={t('settings.general.fileChanges.description')} />
      </section>
      <section className="settings-group">
        <h2>{t('settings.general.notifications.title')}</h2>
        <SettingsToggle checked={settings.turnNotifications} onChange={(turnNotifications) => { void onUpdate({ turnNotifications }) }} label={t('settings.general.notifications.label')} description={t('settings.general.notifications.description')} />
      </section>
      <section className="settings-group">
        <h2>{t('settings.general.residency.title')}</h2>
        <label className="settings-row">
          <span><strong>{t('settings.general.residency.label')}</strong><small>{t('settings.general.residency.description')}</small></span>
          <select value={String(settings.residentSessions)} onChange={(event) => { void onUpdate({ residentSessions: Number(event.target.value) }) }}>
            {residentSessionOptions.map((count) => (
              <option key={count} value={count}>
                {count === 0 ? t('settings.general.residency.off') : t('settings.general.residency.count', { count })}
              </option>
            ))}
          </select>
        </label>
        <SettingsToggle checked={settings.releaseInactiveHarness} onChange={(releaseInactiveHarness) => { void onUpdate({ releaseInactiveHarness }) }} label={t('settings.general.residency.release.label')} description={t('settings.general.residency.release.description')} />
      </section>
      <section className="settings-group">
        <h2>{t('settings.general.compact.title')}</h2>
        <label className="settings-row">
          <span><strong>{t('settings.general.compact.threshold.label')}</strong><small>{t('settings.general.compact.threshold.description')}</small></span>
          <select value={String(settings.compactThreshold)} onChange={(event) => { void onUpdate({ compactThreshold: Number(event.target.value) }) }}>
            {compactThresholdOptions.map((value) => (
              <option key={value} value={value}>{value === 0 ? t('settings.general.compact.threshold.off') : `${value}%`}</option>
            ))}
          </select>
        </label>
        <label className="settings-row">
          <span><strong>{t('settings.general.compact.keep.label')}</strong><small>{t('settings.general.compact.keep.description')}</small></span>
          <select value={String(settings.compactKeepTurns)} onChange={(event) => { void onUpdate({ compactKeepTurns: Number(event.target.value) }) }}>
            {compactKeepTurnOptions.map((value) => (
              <option key={value} value={value}>{value === 0 ? t('settings.general.compact.keep.none') : t('settings.general.compact.keep.turns', { count: value })}</option>
            ))}
          </select>
        </label>
        <label className="settings-row">
          <span><strong>{t('settings.general.compact.cap.label')}</strong><small>{t('settings.general.compact.cap.description')}</small></span>
          <select
            value={String(settings.compactTokenCap)}
            disabled={settings.compactKeepTurns === 0}
            onChange={(event) => { void onUpdate({ compactTokenCap: Number(event.target.value) }) }}
          >
            {COMPACT_TOKEN_CAP_OPTIONS.map((value) => (
              <option key={value} value={value}>{value / 1000}K</option>
            ))}
          </select>
        </label>
      </section>
      {platform === 'darwin' ? (
        <section className="settings-group">
          <h2>{t('settings.general.startup.title')}</h2>
          <SettingsToggle checked={settings.keepRunningInBackground} onChange={(keepRunningInBackground) => { void onUpdate({ keepRunningInBackground }) }} label={t('settings.general.background.label')} description={t('settings.general.background.description')} />
          <SettingsToggle checked={settings.launchAtLogin} onChange={(launchAtLogin) => { void onUpdate({ launchAtLogin }) }} label={t('settings.general.launchAtLogin.label')} description={t('settings.general.launchAtLogin.description')} />
        </section>
      ) : null}
      <section className="settings-group">
        <h2>{t('settings.general.sessions.title')}</h2>
        <label className="settings-row">
          <span><strong>{t('settings.general.checkout.label')}</strong><small>{t('settings.general.checkout.description')}</small></span>
          <select value={settings.checkoutStrategy} onChange={(event) => {
            const checkoutStrategy = event.target.value
            if (checkoutStrategy === 'worktree' || checkoutStrategy === 'branch') void onUpdate({ checkoutStrategy })
          }}>
            {checkoutStrategies.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
          </select>
        </label>
        <label className="settings-row">
          <span><strong>{t('settings.general.inspectorTab.label')}</strong><small>{t('settings.general.inspectorTab.description')}</small></span>
          <select value={settings.defaultInspectorTab} onChange={(event) => { void onUpdate({ defaultInspectorTab: event.target.value as AppSettings['defaultInspectorTab'] }) }}>
            {inspectorTabs.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
          </select>
        </label>
      </section>
    </>
  )
}
