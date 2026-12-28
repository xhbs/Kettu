import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { BotChat, BotView } from '@shared/bots'
import { lazyPart } from '@renderer/components/lazy-part'
import { PartBoundary } from '@renderer/components/part-boundary'
import { AgentMark } from '@renderer/components/agents/agent-mark'
import { toast } from '@renderer/components/ui/toast'
import {
  sendFileSelectionNote,
  useNoteSendAvailability,
} from '@renderer/features/files/file-note-send'
import { fileNoteMessage, fileQuote } from '@renderer/features/files/file-quote'
import { FilePassageTarget } from '@renderer/features/files/file-passage-target'
import { UnsavedPrompt } from '@renderer/features/files/unsaved-prompt'
import { closeFileTab, notePanel, openFile, revealFolder } from '@renderer/stores/files'
import { takeBotFileFocus, takeBotFolderFocus, useBotPanelStore } from '@renderer/stores/bot-panel'
import { botDraftId, readDraft, writeDraft } from '@renderer/features/session/composer/drafts'
import { appendComposerText } from '@renderer/features/session/composer/use-prompt-box'
import { emitAppEvent } from '@renderer/app/events'
import { buildBotFirstPromptContent } from './bot-first-prompt'
import { botEmptyStartKey, useBotsStore } from '@renderer/stores/bots'

const FilesPanel = lazyPart(() => import('@renderer/features/files/files-panel'))

export function BotFilesPanel({
  bot,
  chat,
  panel,
  projectPath,
  onQuoted,
}: {
  bot: BotView
  chat: BotChat | null
  panel: string
  projectPath: string
  onQuoted?: () => void
}) {
  const { t } = useTranslation(['files', 'bots'])
  const fileFocus = useBotPanelStore((s) => (s.fileFocus?.botId === bot.id ? s.fileFocus : null))
  const folderFocus = useBotPanelStore((s) =>
    s.folderFocus?.botId === bot.id ? s.folderFocus : null,
  )
  useEffect(() => {
    notePanel(panel, projectPath)
    if (fileFocus) {
      takeBotFileFocus()
      openFile(projectPath, fileFocus.path, fileFocus.line, {
        fromPanel: true,
        root: fileFocus.root,
        sessionId: fileFocus.sessionId,
      })
    } else if (folderFocus) {
      takeBotFolderFocus()
      revealFolder(projectPath, folderFocus.path, { fromPanel: true })
    }
  }, [panel, projectPath, fileFocus, folderFocus])
  const sessionId = chat?.sessionId ?? null
  const availability = useNoteSendAvailability(sessionId)
  const pending = useBotsStore((s) =>
    Boolean(chat && (s.pendingChat[chat.id] || (chat.kind === 'main' && s.pendingMain[bot.id]))),
  )
  const home = useBotsStore((s) => s.homes?.[bot.id] ?? null)
  const enabled = chat && !pending && (!sessionId || availability.canSend)
  return (
    <FilePassageTarget
      value={{
        agent: enabled
          ? {
              name: bot.name,
              mark: <AgentMark agent={bot.agentId} size={14} hostId={home} />,
            }
          : null,
        canComment: Boolean(enabled),
        queued: availability.mode === 'queue',
        onComment: async (path, passage, note) => {
          if (!chat || !enabled) throw new Error(t('note.disabled.noSession'))
          if (!sessionId) {
            const { emptyStart, sendChat } = useBotsStore.getState()
            const start = emptyStart[botEmptyStartKey(bot.id, chat.id)]
            const { text, content } = buildBotFirstPromptContent({
              prompt: fileNoteMessage(path, passage, note),
              held: [],
              artifacts: [],
              mentions: [],
            })
            await sendChat(bot.id, chat.id, text, { content, start })
            return
          }
          const result = await sendFileSelectionNote({
            sessionId,
            path,
            passage,
            note,
            optimistic: availability.mode === 'send',
          })
          if (result.outcome === 'queued') toast(t('note.queuedToast'))
        },
        onAsk: (path, passage) => {
          if (!chat || !enabled) return
          const draft =
            sessionId ??
            botDraftId(chat.kind === 'main' ? bot.id : botEmptyStartKey(bot.id, chat.id))
          writeDraft(draft, appendComposerText(readDraft(draft), `${fileQuote(path, passage)}\n\n`))
          onQuoted?.()
          emitAppEvent({ kind: 'draft-written', draft, focus: true })
        },
      }}
    >
      <PartBoundary fallback={<span>{t('bots:space.previewLoading')}</span>}>
        <FilesPanel panel={panel} projectPath={projectPath} />
      </PartBoundary>
      <UnsavedPrompt panel={panel} onClose={(path) => closeFileTab(panel, projectPath, path)} />
    </FilePassageTarget>
  )
}
