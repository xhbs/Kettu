import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Add01Icon,
  Alert02Icon,
  ArrowUpRight01Icon,
  BubbleChatIcon,
  Cancel01Icon,
  Folder01Icon,
  FolderOpenIcon,
  Globe02Icon,
  Idea01Icon,
  PlugSocketIcon,
  RoboticIcon,
  Search01Icon,
  UserIcon,
} from '@hugeicons/core-free-icons'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { lazyPart } from '@renderer/components/lazy-part'
import { PartBoundary } from '@renderer/components/part-boundary'
import {
  botChatOfSession,
  botRequestSourceChat,
  type BotMemoryProposal,
  type BotChat,
  type BotView,
} from '@shared/bots'
import type { MemoryEntry } from '@shared/memory'
import { guardBotMemoryMutation, switchBotLayerToBuiltinOnHost } from '@shared/bot-memory-access'
import {
  resolveBotMemoryTotalCount,
  shouldShowBotMemoryLoadMore,
  shouldUseRemoteBotMemorySearch,
} from '@shared/bot-memory-list'
import { BUILTIN_MEMORY_BACKEND_ID } from '@shared/plugin-memory'
import { mapWslPathToWindows } from '@shared/wsl-path'
import { AgentMark } from '@renderer/components/agents/agent-mark'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { toast } from '@renderer/components/ui/toast'
import { useLocalWslDistroForHost } from '@renderer/features/files/wsl-local'
import { openHostSettingsRow } from '@renderer/features/settings/host-sections'
import {
  EXTERNAL_MEMORY_PAGE_SIZE,
  EXTERNAL_MEMORY_SEARCH_DEBOUNCE_MS,
} from '@renderer/features/settings/memory-data'
import {
  backendDisplayName,
  backendDotTone,
  openMemoryBackendPlugin,
  openMemoryPluginsInMarketplace,
  resolveLayerStatus,
} from '@renderer/features/settings/memory-providers'
import { Glyph } from '@renderer/features/shell/glyph'
import { bytes, clockTime, monthDay } from '@renderer/lib/format'
import { errorMessage, hostAt } from '@renderer/lib/host'
import { memoryErrorText } from '@renderer/lib/memory-errors'
import { isMac, isWeb } from '@renderer/lib/platform'
import { useNow } from '@renderer/lib/use-now'
import { cn } from '@renderer/lib/utils'
import { agentName } from '@renderer/stores/agents'
import {
  sendFileSelectionNote,
  useNoteSendAvailability,
} from '@renderer/features/files/file-note-send'
import { fileNoteMessage, fileQuote } from '@renderer/features/files/file-quote'
import { FilePassageTarget } from '@renderer/features/files/file-passage-target'
import { UnsavedPrompt } from '@renderer/features/files/unsaved-prompt'
import {
  closeFileTab,
  notePanel,
  openFile,
  revealFolder,
  useFilesStore,
} from '@renderer/stores/files'
import {
  openBotMemoryDoc,
  takeBotFileFocus,
  takeBotFolderFocus,
  useBotPanelStore,
} from '@renderer/stores/bot-panel'
import { botDraftId, readDraft, writeDraft } from '@renderer/features/session/composer/drafts'
import { appendComposerText } from '@renderer/features/session/composer/use-prompt-box'
import { emitAppEvent } from '@renderer/app/events'
import { buildBotFirstPromptContent } from './bot-first-prompt'
import { botEmptyStartKey, requestsOfBot, useBotsStore } from '@renderer/stores/bots'
import { enqueueMemoryProvidersChange, useMemoryChanges } from '@renderer/stores/memory'
import { useSessionsStore } from '@renderer/stores/sessions'
import { openSettings } from '@renderer/stores/view'
import {
  loadMoreBotMemory,
  refreshBotMemory,
  refreshBotMemoryOverview,
  useBotMemoryStore,
} from './bot-memory-store'
import { refreshSpace, useSpaceStore } from './bot-space-store'
import { readBotMemoryAccess, useBotMemoryAccess } from './use-bot-memory-access'

type T = TFunction<'bots'>

function startOfDay(at: number): number {
  const date = new Date(at)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/** Formats a list timestamp as Today / Yesterday / month-day (or clock time when requested). */
function memoryListTime(at: number, now: number, t: T): string {
  const today = startOfDay(now)
  if (at >= today) return clockTime(at)
  if (at >= startOfDay(today - 1)) return t('tasks.groups.yesterday')
  return monthDay(at)
}

/** Extracts a concise single-paragraph summary fallback from markdown body text. */
function bodySnippet(body: string): string {
  for (const line of body.split(/\r?\n/)) {
    const clean = line
      .trim()
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_`~]/g, '')
      .trim()
    if (clean) return clean
  }
  return ''
}

/** Resolves a chat or channel display name for a session owned by `bot`. */
function useChatNameOf(bot: BotView): (sessionId: string | null) => string | null {
  const { t } = useTranslation('bots')
  const botRequests = useBotsStore(useShallow((s) => requestsOfBot(s.requestsById, bot.id)))
  return useMemo(() => {
    return (sessionId: string | null): string | null => {
      if (!sessionId) return null
      const chat = botChatOfSession(bot, sessionId)
      if (chat) return chat.title || (chat.kind === 'main' ? t('chats.main') : t('chats.untitled'))
      const request = botRequests.find((item) => item.sessionId === sessionId)
      if (request) {
        if (request.source.kind === 'channel' && request.source.channelTitle) {
          return request.source.channelTitle
        }
        const owner = botRequestSourceChat(bot, request)
        if (owner) {
          return owner.title || (owner.kind === 'main' ? t('chats.main') : t('chats.untitled'))
        }
      }
      const summary = useSessionsStore.getState().byId[sessionId]
      return summary?.title ?? null
    }
  }, [bot, botRequests, t])
}

function ColumnSearch({
  value,
  onChange,
  placeholder,
  clearLabel,
  badge,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  clearLabel: string
  badge?: string
}) {
  return (
    <label className="kbp-search kbp-search--panel">
      <Glyph icon={Search01Icon} size={14} />
      <input
        type="search"
        value={value}
        aria-label={placeholder}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
      {value && (
        <button
          type="button"
          className="kbp-search__clear"
          aria-label={clearLabel}
          onClick={() => onChange('')}
        >
          <Glyph icon={Cancel01Icon} size={12} />
        </button>
      )}
      {badge && (
        <Badge variant="neutral" className="h-4.5 px-1.5" aria-hidden>
          {badge}
        </Badge>
      )}
    </label>
  )
}

/** Memory section body inside the Bot column: source indicator, search, proposals, and remembered entries. */
export function BotMemorySection({
  bot,
  proposals,
  offlineHost = null,
}: {
  bot: BotView
  proposals: BotMemoryProposal[]
  offlineHost?: string | null
}) {
  const { t } = useTranslation(['bots', 'settings'])
  const memoryAccess = useBotMemoryAccess(bot.id, { offlineHint: Boolean(offlineHost) })
  const home = memoryAccess.homeHostId
  const { canAccessHost, canMutateHost } = memoryAccess
  const answer = useBotsStore((s) => s.answerMemoryProposal)
  const memoryChanges = useMemoryChanges(home)
  const chatName = useChatNameOf(bot)
  const now = useNow()
  const hostOverview = useBotMemoryStore((s) => s.overviewByHost[home ?? ''])
  const botStatus = hostOverview?.botLayer ?? resolveLayerStatus(null, 'bot')
  const backends = hostOverview?.backends ?? []
  const providers = hostOverview?.providers ?? { defaultBackend: BUILTIN_MEMORY_BACKEND_ID }
  const isExternal = botStatus.backendId !== BUILTIN_MEMORY_BACKEND_ID
  const isReady = botStatus.state === 'ready'
  const canWrite = canMutateHost && isReady && (botStatus.capabilities?.write ?? true)
  const hasSemantic = canAccessHost && isReady && Boolean(botStatus.capabilities?.semanticSearch)
  const providerName = backendDisplayName(
    botStatus.backendId,
    backends,
    t('settings:memory.providers.builtinOption'),
  )
  const offlineTitle = offlineHost
    ? t('state.offlineTitle', { host: offlineHost })
    : t('profile.offline')
  const offlineBody = offlineHost
    ? t('state.offlineBody', { host: offlineHost, name: bot.name })
    : t('manage.homeOffline')

  // Persistent SWR cache avoids empty flashes when switching between Tasks / Memory / Files.
  const entries = useBotMemoryStore((s) => s.entries[bot.id])
  const pageMeta = useBotMemoryStore((s) => s.meta[bot.id])
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [searchResult, setSearchResult] = useState<{
    key: string
    items: MemoryEntry[]
    hasMore: boolean
    total?: number
    error: string | null
  } | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const searchSeqRef = useRef(0)

  useEffect(() => {
    if (!canAccessHost) return
    void refreshBotMemoryOverview(home).catch(() => {})
  }, [canAccessHost, home, memoryChanges])

  useEffect(() => {
    if (!canAccessHost) return
    if (isExternal && !isReady) return
    void refreshBotMemory(bot.id, { home }).catch(() => {
      if (useBotMemoryStore.getState().entries[bot.id] === undefined) {
        useBotMemoryStore.setState((s) => ({
          entries: { ...s.entries, [bot.id]: [] as MemoryEntry[] },
        }))
      }
    })
  }, [bot.id, canAccessHost, home, memoryChanges, isExternal, isReady])

  const trimmedQuery = query.trim()
  const handleQueryChange = useCallback((next: string) => {
    setQuery(next)
    if (next.trim() === '') {
      setDebouncedQuery('')
    }
  }, [])
  const useRemoteSearch = shouldUseRemoteBotMemorySearch({
    canAccessHost,
    isReady,
    isExternal,
    hasMore: Boolean(pageMeta?.hasMore),
    loadedCount: entries?.length ?? 0,
    total: pageMeta?.total,
  })
  useEffect(() => {
    if (!useRemoteSearch) return
    if (trimmedQuery === debouncedQuery || trimmedQuery === '') return
    const timer = window.setTimeout(
      () => setDebouncedQuery(trimmedQuery),
      EXTERNAL_MEMORY_SEARCH_DEBOUNCE_MS,
    )
    return () => window.clearTimeout(timer)
  }, [trimmedQuery, debouncedQuery, useRemoteSearch])

  const effectiveRemoteQuery = trimmedQuery === '' ? '' : debouncedQuery
  const pendingDebounce = useRemoteSearch && trimmedQuery !== '' && trimmedQuery !== debouncedQuery
  const searchKey =
    useRemoteSearch && effectiveRemoteQuery !== ''
      ? `${bot.id}\n${memoryChanges}\n${effectiveRemoteQuery}`
      : null

  useEffect(() => {
    if (searchKey === null) return
    const liveAccess = readBotMemoryAccess(bot.id, { offlineHint: Boolean(offlineHost) })
    if (!liveAccess.canAccessHost) return
    const seq = ++searchSeqRef.current
    hostAt(liveAccess.homeHostId, 'memory.query', {
      scope: { layer: 'bot', botId: bot.id },
      query: effectiveRemoteQuery,
      offset: 0,
      limit: EXTERNAL_MEMORY_PAGE_SIZE,
    }).then(
      (page) => {
        if (searchSeqRef.current !== seq) return
        setSearchResult({
          key: searchKey,
          items: page.items,
          hasMore: page.hasMore,
          total: page.total,
          error: null,
        })
      },
      (reason: unknown) => {
        if (searchSeqRef.current !== seq) return
        setSearchResult({
          key: searchKey,
          items: [],
          hasMore: false,
          error: memoryErrorText(reason),
        })
      },
    )
    return () => {
      searchSeqRef.current += 1
    }
  }, [bot.id, effectiveRemoteQuery, offlineHost, searchKey])

  const sorted = useMemo(
    () =>
      isExternal ? (entries ?? []) : [...(entries ?? [])].sort((a, b) => b.updatedAt - a.updatedAt),
    [entries, isExternal],
  )
  const activeSearchResult =
    searchKey !== null && searchResult?.key === searchKey ? searchResult : null
  const searching = pendingDebounce || (searchKey !== null && activeSearchResult === null)
  const shown = useMemo(() => {
    if (useRemoteSearch) {
      if (trimmedQuery !== '') return activeSearchResult?.items ?? []
      return sorted
    }
    const q = trimmedQuery.toLowerCase()
    if (!q) return sorted
    return sorted.filter((entry) =>
      [entry.title, entry.description, entry.body].some((text) => text.toLowerCase().includes(q)),
    )
  }, [useRemoteSearch, activeSearchResult, sorted, trimmedQuery])

  const activeHasMore = shouldShowBotMemoryLoadMore({
    canAccessHost,
    isReady,
    hasQuery: trimmedQuery !== '',
    useRemoteSearch,
    searching,
    listHasMore: Boolean(pageMeta?.hasMore),
    searchHasMore: Boolean(activeSearchResult?.hasMore),
  })

  const handleLoadMore = async () => {
    if (loadingMore || !activeHasMore) return
    const liveAccess = readBotMemoryAccess(bot.id, { offlineHint: Boolean(offlineHost) })
    if (!liveAccess.canAccessHost) return
    setLoadingMore(true)
    try {
      if (searchKey !== null) {
        const currentItems = activeSearchResult?.items ?? []
        const page = await hostAt(liveAccess.homeHostId, 'memory.query', {
          scope: { layer: 'bot', botId: bot.id },
          query: effectiveRemoteQuery,
          offset: currentItems.length,
          limit: EXTERNAL_MEMORY_PAGE_SIZE,
        })
        setSearchResult((prev) => {
          if (!prev || prev.key !== searchKey) return prev
          const seen = new Set(prev.items.map((item) => item.id))
          return {
            ...prev,
            items: [...prev.items, ...page.items.filter((item) => !seen.has(item.id))],
            hasMore: page.hasMore,
            total: page.total ?? prev.total,
            error: null,
          }
        })
      } else {
        await loadMoreBotMemory(bot.id, liveAccess.homeHostId)
      }
    } catch (caught) {
      toast(memoryErrorText(caught), undefined, { tone: 'warning' })
    } finally {
      setLoadingMore(false)
    }
  }

  const switchBotLayerToBuiltin = async () => {
    if (resetting) return
    const liveAccess = readBotMemoryAccess(bot.id, { offlineHint: Boolean(offlineHost) })
    if (!liveAccess.canMutateHost) return
    setResetting(true)
    try {
      const result = await switchBotLayerToBuiltinOnHost({
        access: liveAccess,
        providers,
        backends,
        enqueueChange: enqueueMemoryProvidersChange,
        setProviders: (hostId, update) => hostAt(hostId, 'memory.setProviders', update),
        refreshOverview: refreshBotMemoryOverview,
      })
      if (!result.executed) return
      toast(
        t('settings:memory.degraded.switchedBuiltinToast', {
          layer: t('settings:memory.providers.layerShort.bot'),
        }),
        undefined,
        { tone: 'success' },
      )
    } catch (caught) {
      toast(memoryErrorText(caught), undefined, { tone: 'warning' })
    } finally {
      setResetting(false)
    }
  }

  const reload = async () => {
    const liveAccess = readBotMemoryAccess(bot.id, { offlineHint: Boolean(offlineHost) })
    if (!liveAccess.canAccessHost) return
    await refreshBotMemory(bot.id, { home: liveAccess.homeHostId, force: true }).catch(
      () => entries ?? [],
    )
    await useBotsStore
      .getState()
      .load(liveAccess.homeHostId)
      .catch(() => {})
  }

  const decide = async (proposal: BotMemoryProposal, decision: 'remember' | 'skip') => {
    const liveAccess = readBotMemoryAccess(bot.id, { offlineHint: Boolean(offlineHost) })
    if (!liveAccess.canMutateHost) return
    setBusy(proposal.entryId)
    try {
      const result = await guardBotMemoryMutation(liveAccess, () =>
        answer(bot.id, proposal, decision),
      )
      if (!result.executed) return
      if (decision === 'remember') await reload()
    } catch (error) {
      toast(memoryErrorText(error), undefined, { tone: 'warning' })
    } finally {
      setBusy(null)
    }
  }

  const openCreateDoc = () => {
    if (!canWrite) return
    const liveAccess = readBotMemoryAccess(bot.id, { offlineHint: Boolean(offlineHost) })
    if (!liveAccess.canMutateHost) return
    openBotMemoryDoc({ botId: bot.id, mode: 'create', from: 'chat' })
  }

  const openEditDoc = (entryId: string) => {
    openBotMemoryDoc({ botId: bot.id, mode: 'edit', entryId, from: 'chat' })
  }

  const openSourceTarget = () => {
    const liveAccess = readBotMemoryAccess(bot.id, { offlineHint: Boolean(offlineHost) })
    if (!liveAccess.canAccessHost) return
    if (botStatus.state === 'missing') {
      openHostSettingsRow(liveAccess.homeHostId, 'memory', null, 'providers')
    } else {
      openMemoryBackendPlugin(botStatus.backendId, liveAccess.homeHostId, {
        setup: botStatus.state === 'needs_setup',
      })
    }
  }

  const openProviderSettings = () => {
    const liveAccess = readBotMemoryAccess(bot.id, { offlineHint: Boolean(offlineHost) })
    if (!liveAccess.canAccessHost) return
    openHostSettingsRow(liveAccess.homeHostId, 'memory', null, 'providers')
  }

  const openDegradedPluginAction = () => {
    const liveAccess = readBotMemoryAccess(bot.id, { offlineHint: Boolean(offlineHost) })
    if (!liveAccess.canAccessHost) return
    if (botStatus.state === 'missing') {
      openMemoryPluginsInMarketplace(liveAccess.homeHostId)
    } else {
      openMemoryBackendPlugin(botStatus.backendId, liveAccess.homeHostId, {
        setup: botStatus.state === 'needs_setup',
      })
    }
  }

  const loaded = entries !== undefined
  const isEmpty = loaded && entries.length === 0 && proposals.length === 0 && trimmedQuery === ''
  const showOfflineEmpty = !canAccessHost && !loaded && proposals.length === 0
  const totalCount = resolveBotMemoryTotalCount({
    total: pageMeta?.total,
    loadedCount: sorted.length,
  })

  const degradedTitleKey =
    botStatus.state === 'needs_setup'
      ? 'settings:memory.degraded.needsSetupTitle'
      : botStatus.state === 'disabled'
        ? 'settings:memory.degraded.disabledTitle'
        : botStatus.state === 'missing'
          ? 'settings:memory.degraded.missingTitle'
          : 'settings:memory.degraded.errorTitle'
  const degradedBodyKey =
    botStatus.state === 'needs_setup'
      ? 'settings:memory.degraded.needsSetupBody'
      : botStatus.state === 'disabled'
        ? 'settings:memory.degraded.disabledBody'
        : botStatus.state === 'missing'
          ? 'settings:memory.degraded.missingBody'
          : 'settings:memory.degraded.errorBody'

  return (
    <>
      {isExternal && (
        <div className="kbp-mem-source">
          <Badge
            variant="outline"
            className={cn(
              'max-w-full min-w-0 gap-1.25 font-medium text-secondary',
              canAccessHost
                ? 'cursor-pointer hover:border-strong hover:bg-hover hover:text-primary'
                : 'cursor-not-allowed opacity-60',
            )}
            render={
              <button
                type="button"
                title={providerName}
                disabled={!canAccessHost}
                onClick={openSourceTarget}
              />
            }
          >
            <span className="ks-dot" data-tone={backendDotTone(botStatus.state)} aria-hidden />
            <span className="truncate">{providerName}</span>
            <Glyph icon={ArrowUpRight01Icon} size={11} />
          </Badge>
          <button
            type="button"
            className="kbp-mem-source__link"
            disabled={!canAccessHost}
            onClick={openProviderSettings}
          >
            {t('memory.providerSettings')}
          </button>
        </div>
      )}

      {isExternal && !isReady ? (
        <div className="kbp-empty-card" role="status">
          <Glyph
            icon={botStatus.state === 'missing' ? PlugSocketIcon : Alert02Icon}
            size={18}
            className="kbp-empty-card__muted"
          />
          <b>{t(degradedTitleKey, { provider: providerName })}</b>
          <span>{t(degradedBodyKey, { provider: providerName })}</span>
          {botStatus.state === 'error' && botStatus.error && (
            <span className="kbp-empty-card__detail">{botStatus.error}</span>
          )}
          {!canMutateHost && <span className="kbp-empty-card__detail">{offlineTitle}</span>}
          <div className="kbp-empty-card__acts">
            <Button
              type="button"
              size="sm"
              disabled={!canAccessHost}
              onClick={openDegradedPluginAction}
            >
              {botStatus.state === 'missing'
                ? t('settings:memory.providers.browsePlugins')
                : t('settings:memory.degraded.openPluginSettings')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={resetting || !canMutateHost}
              onClick={() => void switchBotLayerToBuiltin()}
            >
              {t('settings:memory.degraded.switchToBuiltin')}
            </Button>
          </div>
        </div>
      ) : showOfflineEmpty ? (
        <div className="kbp-empty-card" role="status">
          <Glyph icon={Idea01Icon} size={18} className="kbp-empty-card__muted" />
          <b>{offlineTitle}</b>
          <span>{offlineBody}</span>
        </div>
      ) : (
        <>
          <ColumnSearch
            value={query}
            onChange={handleQueryChange}
            placeholder={
              hasSemantic
                ? t('memory.semanticSearchPlaceholder', { name: bot.name })
                : t('memory.searchPlaceholder', { name: bot.name })
            }
            clearLabel={t('memory.clearSearch')}
            badge={hasSemantic ? t('settings:memory.search.semanticBadge') : undefined}
          />

          {proposals.length > 0 && (
            <div className="kbp-grp-v">
              <div className="kbp-grp-v__h" data-tone="fox">
                <span>{t('memory.pendingGroup')}</span>
                <em>{proposals.length}</em>
              </div>
              {proposals.map((proposal) => {
                const from = chatName(proposal.sessionId) ?? t('memory.outside')
                const desc = proposal.description
                  ? `${proposal.description} ${t('memory.proposalNote')}`
                  : t('memory.proposalFromNote', { from })
                return (
                  <div key={`${proposal.sessionId}:${proposal.entryId}`} className="kbp-ask">
                    <span className="kbp-it__tile" aria-hidden>
                      <Glyph icon={BubbleChatIcon} size={15} />
                    </span>
                    <div className="kbp-it__main">
                      <span className="kbp-it__t" title={proposal.title}>
                        {proposal.title}
                      </span>
                      <span className="kbp-it__d">{desc}</span>
                      <div className="kbp-ask__acts">
                        <Button
                          type="button"
                          size="xs"
                          disabled={busy === proposal.entryId || !canWrite}
                          onClick={() => void decide(proposal, 'remember')}
                        >
                          {t('memory.remember')}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={busy === proposal.entryId || !canMutateHost}
                          onClick={() => void decide(proposal, 'skip')}
                        >
                          {t('memory.skip')}
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {isEmpty ? (
            <div className="kbp-empty-card">
              <Glyph icon={Idea01Icon} size={18} className="kbp-empty-card__muted" />
              <b>{t('memory.emptyTitle')}</b>
              <span>{t('memory.empty')}</span>
              {canWrite && (
                <Button type="button" size="sm" className="mt-2" onClick={openCreateDoc}>
                  <Glyph icon={Add01Icon} size={14} data-icon="inline-start" />
                  {t('memory.addFirst')}
                </Button>
              )}
            </div>
          ) : loaded ? (
            <div className="kbp-grp-v">
              <div className="kbp-grp-v__h">
                <span>
                  {trimmedQuery
                    ? t('memory.matchCount', {
                        count: activeSearchResult?.total ?? shown.length,
                      })
                    : t('memory.savedGroup')}
                </span>
                {!trimmedQuery && <em>{totalCount}</em>}
                {canWrite && (
                  <button type="button" className="kbp-grp-v__link" onClick={openCreateDoc}>
                    <Glyph icon={Add01Icon} size={13} />
                    <span>{t('memory.add')}</span>
                  </button>
                )}
              </div>

              {activeSearchResult?.error && (
                <div className="kbp-none-v">
                  <p>{activeSearchResult.error}</p>
                </div>
              )}

              {!searching && !activeSearchResult?.error && shown.length === 0 && trimmedQuery && (
                <div className="kbp-none-v">
                  <p>{t('memory.noMatchQuery', { query: trimmedQuery })}</p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleQueryChange('')}
                  >
                    {t('memory.clearSearch')}
                  </Button>
                </div>
              )}

              {shown.map((entry) => {
                const byUser = entry.source.agentId === null && entry.source.sessionId === null
                const fromChat = entry.source.sessionId ? chatName(entry.source.sessionId) : null
                const byAgent = entry.source.agentId !== null
                let tile: ReactNode
                let sourceText: string
                if (byUser) {
                  tile = <Glyph icon={UserIcon} size={15} />
                  sourceText = t('memory.byYou')
                } else if (fromChat) {
                  tile = <Glyph icon={BubbleChatIcon} size={15} />
                  sourceText = fromChat
                } else if (byAgent && entry.source.agentId !== null) {
                  tile = <AgentMark agent={entry.source.agentId} size={15} hostId={home} />
                  sourceText = agentName(entry.source.agentId, home)
                } else {
                  tile = <Glyph icon={BubbleChatIcon} size={15} />
                  sourceText = t('memory.outside')
                }
                const desc = entry.description || bodySnippet(entry.body)
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className="kbp-it kbp-it--btn"
                    onClick={() => openEditDoc(entry.id)}
                  >
                    <span className="kbp-it__tile" aria-hidden>
                      {tile}
                    </span>
                    <span className="kbp-it__main">
                      <span className="kbp-it__t" title={entry.title}>
                        {entry.title}
                      </span>
                      {desc && <span className="kbp-it__d kbp-clamp-2">{desc}</span>}
                      <span className="kbp-it__m">
                        <span className="truncate">{sourceText}</span>
                        <span className="kbp-sep-dot">·</span>
                        <span>{memoryListTime(entry.updatedAt, now, t)}</span>
                      </span>
                    </span>
                  </button>
                )
              })}

              {activeHasMore && (
                <button
                  type="button"
                  className="kbp-mem-more"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                >
                  {t('settings:memory.loadMore')}
                </button>
              )}
            </div>
          ) : null}
        </>
      )}
    </>
  )
}

/** Memory footer: shared-by-chats summary and clickable three-layer priority popover. */
export function BotMemoryFooter({ botName, count }: { botName: string; count: number }) {
  const { t } = useTranslation('bots')
  const [open, setOpen] = useState(false)

  return (
    <div className="kbp-foot-v">
      <span className="truncate">{t('memory.sharedByChats')}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              className="kbp-foot-v__link"
              aria-expanded={open}
              data-open={open ? '' : undefined}
            />
          }
        >
          <span>{t('memory.layersShort', { name: botName })}</span>
        </PopoverTrigger>
        <PopoverContent side="top" align="end" sideOffset={8} className="kbm-layers-pop">
          <div className="kbm-layers-pop__head">{t('memory.layersTitle')}</div>
          <p className="kbm-layers-pop__sub">{t('memory.layersDesc')}</p>
          <div className="kbm-layer-list">
            <div className="kbm-layer-item">
              <span className="kbm-layer-item__rank">1</span>
              <Glyph icon={Folder01Icon} size={13} />
              <span className="kbm-layer-item__name">{t('memory.layerProject')}</span>
              <span className="kbm-layer-item__desc">{t('memory.layerProjectHint')}</span>
            </div>
            <div className="kbm-layer-item" data-current="">
              <span className="kbm-layer-item__rank">2</span>
              <Glyph icon={RoboticIcon} size={13} />
              <span className="kbm-layer-item__name">
                {t('memory.layerBot', { name: botName })}
              </span>
              <span className="kbm-layer-item__desc">{t('memory.layerBotHint', { count })}</span>
            </div>
            <div className="kbm-layer-item">
              <span className="kbm-layer-item__rank">3</span>
              <Glyph icon={Globe02Icon} size={13} />
              <span className="kbm-layer-item__name">{t('memory.layerGlobal')}</span>
              <span className="kbm-layer-item__desc">{t('memory.layerGlobalHint')}</span>
            </div>
          </div>
          <div className="kbm-layers-pop__foot">
            <button
              type="button"
              className="kbm-layers-pop__link"
              onClick={() => {
                setOpen(false)
                openSettings('memory')
              }}
            >
              <span>{t('memory.manageAll')}</span>
              <Glyph icon={ArrowUpRight01Icon} size={13} />
            </button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

const FilesPanel = lazyPart(() => import('@renderer/features/files/files-panel'))

export function BotSpaceSection({
  bot,
  chat,
  panel,
  projectPath,
  onQuoted,
}: {
  bot: BotView
  chat: BotChat | null
  panel: string
  projectPath: string | null
  onQuoted?: () => void
}) {
  const { t } = useTranslation(['files', 'bots'])
  const fileFocus = useBotPanelStore((s) => (s.fileFocus?.botId === bot.id ? s.fileFocus : null))
  const folderFocus = useBotPanelStore((s) =>
    s.folderFocus?.botId === bot.id ? s.folderFocus : null,
  )
  useEffect(() => {
    if (!projectPath) return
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
  if (!projectPath) return <span>{t('bots:space.previewLoading')}</span>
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

export function BotSpaceFooter({
  botId,
  projectPath,
}: {
  botId: string
  projectPath: string | null
}) {
  const { t } = useTranslation('bots')
  const home = useBotsStore((s) => s.homes?.[botId] ?? null)
  const list = useSpaceStore((s) => s.lists[botId])
  const revealWorkspace = useBotsStore((s) => s.revealWorkspace)
  const listSpace = useBotsStore((s) => s.listSpace)
  const wslDistro = useLocalWslDistroForHost(home)
  const canReveal = !isWeb && (home === null || wslDistro !== null)
  const files = useFilesStore((s) => (projectPath ? s.byProject[projectPath] : undefined))
  const totalCount = files?.paths.length ?? 0
  useEffect(() => {
    if (!files || files.error) return
    const timer = setTimeout(() => void refreshSpace(botId).catch(() => {}), 300)
    return () => clearTimeout(timer)
  }, [botId, files])

  const reveal = () => {
    if (!canReveal) return
    if (home !== null && wslDistro) {
      void (async () => {
        const displayPath = list?.displayPath ?? (await listSpace(botId)).displayPath
        if (!displayPath) {
          toast(t('space.revealFailed'), undefined, { tone: 'warning' })
          return
        }
        const mappedRoot = mapWslPathToWindows(displayPath, wslDistro)
        if (!mappedRoot) {
          toast(t('space.revealFailed'), undefined, { tone: 'warning' })
          return
        }
        await window.kettu.shell.showItem(mappedRoot, mappedRoot)
      })().catch((error: unknown) => toast(errorMessage(error), undefined, { tone: 'warning' }))
      return
    }
    revealWorkspace(botId)
      .then((res) => {
        if (!res.ok) toast(t('space.revealFailed'), undefined, { tone: 'warning' })
      })
      .catch((error: unknown) => toast(errorMessage(error), undefined, { tone: 'warning' }))
  }

  return (
    <div className="kbp-foot-v">
      <span className="truncate">
        {list ? t('space.footSummary', { count: totalCount, size: bytes(list.totalBytes) }) : ''}
      </span>
      {canReveal && (
        <button type="button" className="kbp-foot-v__link" onClick={reveal}>
          <Glyph icon={FolderOpenIcon} size={13} />
          <span>{isMac ? t('space.openFinder') : t('space.openFolder')}</span>
        </button>
      )}
    </div>
  )
}
