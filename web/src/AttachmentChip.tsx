import { Icon } from './Icon.tsx'
import type { Attachment, UploadView } from './model.ts'

const UPLOAD_LIMIT = 20 * 1024 * 1024

export function hasFiles(event: React.DragEvent): boolean {
  return [...event.dataTransfer.types].includes('Files')
}

export function attachFiles(
  files: readonly File[],
  onAttachments: (update: (current: Attachment[]) => Attachment[]) => void,
  upload: (file: File) => Promise<UploadView>,
): void {
  const change = (key: string, update: Partial<Attachment>) =>
    onAttachments(current => current.map(item => (item.key === key ? { ...item, ...update } : item)))

  for (const file of files) {
    const key = crypto.randomUUID()
    const name = file.name === '' ? 'знімок.png' : file.name
    const isTooLarge = file.size > UPLOAD_LIMIT

    onAttachments(current => [
      ...current,
      {
        key,
        name,
        status: isTooLarge ? 'failed' : 'uploading',
        path: null,
        url: null,
        isImage: file.type.startsWith('image/'),
        error: isTooLarge ? 'більше 20 МБ' : null,
      },
    ])

    if (!isTooLarge) {
      upload(file)
        .then(done => change(key, { status: 'ready', name: done.name, path: done.path, url: done.url, isImage: done.isImage }))
        .catch((failure: Error) =>
          change(key, { status: 'failed', error: failure.message === 'too_large' ? 'більше 20 МБ' : 'не завантажився' }),
        )
    }
  }
}

export function AttachmentChip({ item, onRemove }: { item: Attachment; onRemove: () => void }) {
  const extension = item.name.split('.').at(-1)?.toUpperCase() ?? ''

  return (
    <div className={`attachment ${item.status}`} title={item.error ?? item.name}>
      {item.isImage && item.url !== null ? (
        <img className="attachment-thumb" src={item.url} alt="" />
      ) : (
        <span className="attachment-type mono">{extension.slice(0, 4)}</span>
      )}
      <span className="attachment-label">
        <span className="ellipsis small">{item.name}</span>
        {item.status === 'uploading' && <span className="small muted">завантаження…</span>}
        {item.status === 'failed' && <span className="small text-fail">{item.error}</span>}
      </span>
      <button type="button" className="ghost attachment-remove" aria-label={`Прибрати ${item.name}`} onClick={onRemove}>
        <Icon name="close" />
      </button>
    </div>
  )
}
