import { EditorState, Text } from '@codemirror/state'
import { findFile, getBuffer, putBuffer, setDirty } from '@renderer/stores/files'
import { createLineBreaksExtension, serializeEditorState } from './code-editor-line-breaks'
import { splitEditorText } from './editor-text'

/** Share visual edits with the source editor and the Files pane's save path. */
export function updateMarkdownText(projectPath: string, path: string, text: string): void {
  const file = findFile(projectPath, path)
  const content = file?.content
  if (!file || file.agent || content?.kind !== 'text' || !content.editable) return

  let buffer = getBuffer(projectPath, path)
  if (!buffer) {
    const parsed = splitEditorText(content.text)
    const base = Text.of(parsed.lines)
    buffer = {
      path,
      version: content.version,
      encoding: content.encoding?.used,
      base,
      state: EditorState.create({ doc: base, extensions: [createLineBreaksExtension(parsed)] }),
      serialize: serializeEditorState,
      scroll: null,
      jumped: -1,
      needsSetup: true,
    }
    putBuffer(projectPath, buffer)
  }

  const normalized = text.replace(/\r\n|\r/g, '\n')
  if (buffer.state.doc.toString() === normalized) return
  buffer.state = buffer.state.update({
    changes: { from: 0, to: buffer.state.doc.length, insert: normalized },
  }).state
  const dirty = buffer.isDirty?.(buffer.state, buffer.base) ?? !buffer.state.doc.eq(buffer.base)
  setDirty(projectPath, path, dirty)
}
