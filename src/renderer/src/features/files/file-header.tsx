import { useState, type ReactNode } from 'react'
import { Copy01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { SegmentedControl } from '@renderer/components/affect/segmented-control'
import { Switch } from '@renderer/components/ui/switch'
import { copyOrTell } from '@renderer/lib/clipboard'
import { PaneIcon } from '@renderer/features/shell/panel-button'
import type { MarkdownMode } from '@renderer/stores/files'

/** Between a Markdown or SVG file drawn as it shows and its text in the editor. */
export function PreviewEditToggle({
  value,
  onChange,
}: {
  value: 'preview' | 'edit'
  onChange: (value: 'preview' | 'edit') => void
}) {
  const { t } = useTranslation('files')
  return (
    <SegmentedControl
      aria-label={t('preview.view')}
      variant="tray"
      size="md"
      value={value}
      onChange={onChange}
      options={[
        { value: 'preview', label: t('preview.preview') },
        { value: 'edit', label: t('preview.edit') },
      ]}
    />
  )
}

/** Between a Markdown document's rendered view, visual editing and its source. */
export function MarkdownModeToggle({
  value,
  editable,
  onChange,
}: {
  value: MarkdownMode
  editable: boolean
  onChange: (value: MarkdownMode) => void
}) {
  const { t } = useTranslation('files')
  const source = value === 'source'
  return (
    <div className="inline-flex h-8 items-center gap-2 px-1.5">
      <span className="text-xs text-secondary">
        {source ? t('preview.source') : editable ? t('preview.edit') : t('preview.read')}
      </span>
      <Switch
        size="sm"
        checked={source}
        aria-label={t('preview.view')}
        onCheckedChange={(checked) => onChange(checked ? 'source' : 'visual')}
      />
    </div>
  )
}

/** A file's path in a bar, which copies itself when clicked; a long one keeps its end in view. */
export function PathCopy({
  path,
  shown = path,
  children,
}: {
  path: string
  shown?: string
  /** What stands for the path in the bar, which its tooltip still has. */
  children?: ReactNode
}) {
  const { t } = useTranslation(['files', 'common'])
  const [copied, setCopied] = useState(false)
  const label = copied ? t('common:actions.copied') : t('preview.copyPath')
  return (
    <button
      type="button"
      className="kp-doc__path"
      title={`${shown} · ${label}`}
      aria-label={`${shown}, ${label}`}
      data-copied={copied || undefined}
      onClick={() =>
        void copyOrTell(path, () => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }
    >
      {/* The bidi isolate keeps a path's slashes in place in the right-to-left box. */}
      {children ?? (
        <span>
          <bdi>{shown}</bdi>
        </span>
      )}
      <PaneIcon icon={copied ? Tick02Icon : Copy01Icon} size={12} />
    </button>
  )
}
