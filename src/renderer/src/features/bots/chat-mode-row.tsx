import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BotView, BotChanges } from '@shared/bots'
import { isFullAccessMode } from '@shared/agents'
import { isSelect } from '@renderer/features/session/composer/options'
import { readFirstOptions } from '@renderer/features/session/new-session/prepared'
import { useStartConfig } from '@renderer/features/session/new-session/use-start-config'
import {
  agentKey,
  optionsLoaded,
  optionsOn,
  useAgentOptionsStore,
} from '@renderer/stores/agent-options'
import { SetButton, SettingSelect } from '@renderer/features/settings/controls'
import { PlainRow } from './entry-rows'

export function ChatModeRow({
  bot,
  home,
  save,
}: {
  bot: BotView
  home: string | null
  save: (changes: BotChanges) => Promise<BotView | null>
}) {
  const { t } = useTranslation('bots')
  const [saving, setSaving] = useState(false)
  const entry = useAgentOptionsStore((s) => optionsOn(s, home)[bot.agentId])
  const loaded = useAgentOptionsStore((s) => optionsLoaded(s, home))
  const read = useAgentOptionsStore((s) => s.firstReads[agentKey(home, bot.agentId)])
  const known = !!entry && !entry.provisional
  useEffect(() => {
    if (loaded && !known) void readFirstOptions(home, bot.agentId)
  }, [home, bot.agentId, loaded, known])
  const config = useStartConfig(bot.agentId, undefined, home)
  const mode = config?.find((option) => option.category === 'mode' && isSelect(option))
  const choices = mode && isSelect(mode) ? mode.choices : []
  const stored = bot.chatMode ?? ''
  const loading = !loaded || read?.reading === true
  return (
    <PlainRow name={t('manage.chatMode')} line={t('manage.chatModeHint')}>
      <SettingSelect
        label={t('manage.chatMode')}
        value={stored}
        disabled={saving || loading || (choices.length === 0 && !stored)}
        options={[
          { value: '', label: loading ? t('manage.chatModeLoading') : t('manage.chatModeDefault') },
          ...choices.map((choice) => ({
            value: choice.value,
            label: choice.name,
            hint: choice.description,
            danger: isFullAccessMode(choice.value),
          })),
          ...(stored && !choices.some((choice) => choice.value === stored)
            ? [{ value: stored, label: stored, danger: isFullAccessMode(stored) }]
            : []),
        ]}
        onChange={(chatMode) => {
          setSaving(true)
          void save({ chatMode: chatMode || null }).finally(() => setSaving(false))
        }}
      />
      {!loading && choices.length === 0 && (
        <span role="status" className="text-tertiary">
          {t('manage.chatModeUnavailable')}
        </span>
      )}
      {read?.error && (
        <SetButton onClick={() => void readFirstOptions(home, bot.agentId, true)}>
          {t('manage.chatModeRetry')}
        </SetButton>
      )}
    </PlainRow>
  )
}
