import { createContext } from 'react'
import type { FilePassage } from './file-quote'
import type { PassageAgent } from './passage-actions'

/** Embedded file panes can send selections to a chat without a regular session composer. */
export const FilePassageTarget = createContext<{
  agent: PassageAgent | null
  canComment: boolean
  queued: boolean
  onComment(path: string, passage: FilePassage, note: string): Promise<void>
  onAsk(path: string, passage: FilePassage): void
} | null>(null)
