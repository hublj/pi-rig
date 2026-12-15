import { Archive, ArrowLeft, Bot, Boxes, ChevronRight, Cpu, Info, LockKeyhole, Settings2, Sun, Terminal, Volume2 } from 'lucide-react'
import { memo, useEffect, useState, type ComponentType } from 'react'
import { errorMessage } from '@/lib/errors'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { detectRendererPlatform } from '@/lib/platform-shortcuts'
import { BrowserGlobe, Modal } from '@/components/ui'
import type { AppMeta, AppSettings, CustomModelProbeRequest, CustomModelProbeResult, CustomProvidersSnapshot, CustomProviderSaveInput, KernelHealth, AgentModelCatalog, ProjectRecord, SessionRecord } from '@/types/api'
import { AboutSettings } from './settings/AboutSettings'
import { AgentSettings } from './settings/AgentSettings'
import { ArchivedChatsSettings } from './settings/ArchivedChatsSettings'
import { AppearanceSettings } from './settings/AppearanceSettings'
import { BrowserSettings } from './settings/BrowserSettings'
import type { SettingsSection, SettingsUpdate } from './settings/contracts'
import { GeneralSettings } from './settings/GeneralSettings'
import { KernelSettings } from './settings/KernelSettings'
import { PrivacySettings } from './settings/PrivacySettings'
import { ProvidersSettings } from './settings/ProviderSettings'
import { TerminalSettings } from './settings/TerminalSettings'
import { VoiceSettings } from './settings/VoiceSettings'

const sections: Array<{ id: SettingsSection; label: MessageKey; icon: ComponentType<{ size?: number }> }> = [
  { id: 'general', label: 'settings.general', icon: Settings2 },
  { id: 'appearance', label: 'settings.appearance', icon: Sun },
  { id: 'agent', label: 'settings.harness', icon: Bot },
  { id: 'kernel', label: 'settings.kernel', icon: Cpu },
  { id: 'voice', label: 'settings.voice', icon: Volume2 },
  { id: 'providers', label: 'settings.providers', icon: Boxes },
  { id: 'browser', label: 'settings.browser', icon: BrowserGlobe },
  { id: 'terminal', label: 'settings.terminal', icon: Terminal },
  { id: 'archived', label: 'settings.archived', icon: Archive },
  { id: 'privacy', label: 'settings.privacy', icon: LockKeyhole },
  { id: 'about', label: 'settings.about', icon: Info },
]

interface SettingsPageProps {
  settings: AppSettings
  meta?: AppMeta | null
  providerCatalog: AgentModelCatalog | null
  onUpdate: SettingsUpdate
  onClose(): void
  onResetBrowser(): Promise<void> | void
  onOpenDocs(): void
  onRefreshProviders(): Promise<void>
  onRefreshHarnesses(): Promise<void>
  /** Read-only kernel reports; absent outside the desktop app. */
  onKernelHealth?(force?: boolean): Promise<KernelHealth[]>
  onSaveProviderApiKey(providerId: string, apiKey: string): Promise<void>
  onLogoutProvider(providerId: string): Promise<void>
  onSetProviderEnabled(providerId: string, enabled: boolean): Promise<void>
  onSetAllProvidersEnabled(): Promise<void>
  onSetAllProvidersDisabled(): Promise<void>
  onSetModelEnabled(modelKey: string, enabled: boolean): Promise<void>
  onStartProviderOAuth(providerId: string): Promise<void>
  onLoadCustomProviders?(): Promise<CustomProvidersSnapshot>
  onSaveCustomProvider?(input: CustomProviderSaveInput): Promise<CustomProvidersSnapshot>
  onDeleteCustomProvider?(providerId: string): Promise<CustomProvidersSnapshot>
  onProbeCustomModels?(request: CustomModelProbeRequest): Promise<CustomModelProbeResult>
  /** Current custom skin image for the Appearance preview; null when the native theme is active. */
  customSkinPreview?: string
  onChooseCustomSkin?(): Promise<void>
  /** Archived chats of the active harness; the catalog already returns them. */
  archivedSessions: SessionRecord[]
  projects: ProjectRecord[]
  onRestoreSession(session: SessionRecord): Promise<void> | void
  initialSection?: SettingsSection
  /** Re-applies initialSection for repeated navigation requests to the same section. */
  initialSectionRequestId?: number
}

export const SettingsPage = memo(function SettingsPage({ settings, meta, providerCatalog, onClose, onUpdate, onResetBrowser, onOpenDocs, onRefreshProviders, onRefreshHarnesses, onKernelHealth, onSaveProviderApiKey, onLogoutProvider, onSetProviderEnabled, onSetAllProvidersEnabled, onSetAllProvidersDisabled, onSetModelEnabled, onStartProviderOAuth, onLoadCustomProviders, onSaveCustomProvider, onDeleteCustomProvider, onProbeCustomModels, customSkinPreview, onChooseCustomSkin, archivedSessions, projects, onRestoreSession, initialSection = 'general', initialSectionRequestId = 0 }: SettingsPageProps) {
  const [section, setSection] = useState<SettingsSection>(initialSection)
  const [confirmReset, setConfirmReset] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [resetError, setResetError] = useState('')
  const { t } = useI18n()
  const platform = meta?.platform ?? detectRendererPlatform()

  useEffect(() => { setSection(initialSection) }, [initialSection, initialSectionRequestId])

  const resetBrowser = async () => {
    setResetting(true)
    setResetError('')
    try {
      await onResetBrowser()
      setConfirmReset(false)
    } catch (error) {
      setResetError(errorMessage(error))
    } finally {
      setResetting(false)
    }
  }

  const content = (() => {
    switch (section) {
      case 'general': return <GeneralSettings settings={settings} onUpdate={onUpdate} platform={platform} />
      case 'appearance': return <AppearanceSettings settings={settings} onUpdate={onUpdate} customSkinPreview={customSkinPreview} onChooseCustomSkin={onChooseCustomSkin} />
      case 'agent': return <AgentSettings settings={settings} meta={meta} onUpdate={onUpdate} onRefreshHarnesses={onRefreshHarnesses} />
      case 'kernel': return <KernelSettings onHealth={onKernelHealth} />
      case 'voice': return <VoiceSettings settings={settings} onUpdate={onUpdate} />
      case 'providers': return <ProvidersSettings harness={settings.activeHarness} catalog={providerCatalog} onRefresh={onRefreshProviders} onSaveApiKey={onSaveProviderApiKey} onLogout={onLogoutProvider} onSetEnabled={onSetProviderEnabled} onSetAllEnabled={onSetAllProvidersEnabled} onSetAllDisabled={onSetAllProvidersDisabled} onSetModelEnabled={onSetModelEnabled} onStartOAuth={onStartProviderOAuth} onOpenDocs={onOpenDocs} onLoadCustom={onLoadCustomProviders} onSaveCustom={onSaveCustomProvider} onDeleteCustom={onDeleteCustomProvider} onProbeCustom={onProbeCustomModels} onAfterCustomChange={onRefreshProviders} />
      case 'browser': return <BrowserSettings settings={settings} onUpdate={onUpdate} onRequestReset={() => { setResetError(''); setConfirmReset(true) }} />
      case 'terminal': return <TerminalSettings settings={settings} onUpdate={onUpdate} platform={platform} />
      case 'archived': return <ArchivedChatsSettings archived={archivedSessions} projects={projects} onRestore={onRestoreSession} />
      case 'privacy': return <PrivacySettings settings={settings} onUpdate={onUpdate} />
      case 'about': return <AboutSettings meta={meta} onOpenDocs={onOpenDocs} />
    }
  })()

  return (
    <div className="settings-page">
      <nav className="settings-nav" aria-label={t('settings.sections')}>
        <button type="button" className="settings-nav__close" onClick={onClose}><ArrowLeft size={14} /><span>{t('settings.page.backToSession')}</span></button>
        {sections.map((item) => {
          const Icon = item.icon
          return (
            <button type="button" key={item.id} className={section === item.id ? 'is-active' : ''} onClick={() => setSection(item.id)}>
              <Icon size={14} /><span>{t(item.label)}</span><ChevronRight size={12} />
            </button>
          )
        })}
      </nav>
      <div className="settings-content scroll-area"><div className="settings-content__inner">{content}</div></div>
      {confirmReset ? (
        <Modal
          title={t('settings.page.clearBrowserTitle')}
          onClose={() => { if (!resetting) setConfirmReset(false) }}
          footer={(
            <>
              <button type="button" className="button" disabled={resetting} onClick={() => setConfirmReset(false)}>{t('common.cancel')}</button>
              <button type="button" className="button button--danger" disabled={resetting} onClick={() => { void resetBrowser() }}>{resetting ? t('settings.page.clearing') : t('settings.page.clearBrowserAction')}</button>
            </>
          )}
        >
          <p>{t('settings.page.clearBrowserBody')}</p>
          {resetError ? <p className="settings-error" role="alert">{resetError}</p> : null}
        </Modal>
      ) : null}
    </div>
  )
})
