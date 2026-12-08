import { Check, ExternalLink, ImagePlus, Send, X } from 'lucide-react'
import { useRef, useState } from 'react'
import type { FeedbackAttachment, FeedbackCategory, FeedbackResult } from '@shared/types'
import { call } from '../../lib/api'
import { fileSize } from '../../lib/format'
import { errorText, useApp } from '../../lib/state'
import { Button, Card, Checkbox, Field, IconButton, Input, Notice, Segmented, Select, Textarea } from '../ui'

interface PendingImage extends FeedbackAttachment {
  id: string
  previewUrl: string
}

const MAX_IMAGES = 5
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const ALLOWED_MIME = /^image\/(png|jpeg|jpg|webp|gif)$/i

function readImageFile(file: File): Promise<PendingImage> {
  return new Promise((resolve, reject) => {
    if (!ALLOWED_MIME.test(file.type)) {
      reject(new Error(`"${file.name || 'File'}" is not a supported image (use PNG, JPEG, WebP, or GIF).`))
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      reject(new Error(`"${file.name || 'Image'}" is larger than 10 MB.`))
      return
    }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`Could not read "${file.name || 'image'}".`))
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '')
      const comma = dataUrl.indexOf(',')
      const dataBase64 = comma === -1 ? '' : dataUrl.slice(comma + 1)
      resolve({
        id: crypto.randomUUID(),
        filename: file.name || `screenshot-${Date.now()}.png`,
        contentType: file.type || 'image/png',
        dataBase64,
        size: file.size,
        previewUrl: dataUrl
      })
    }
    reader.readAsDataURL(file)
  })
}

export function FeedbackTab() {
  const accounts = useApp((state) => state.accounts)
  const updateState = useApp((state) => state.update)
  const toast = useApp((state) => state.toast)
  const realAccounts = accounts.filter((account) => account.provider !== 'demo')

  const [category, setCategory] = useState<FeedbackCategory>('bug')
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [accountId, setAccountId] = useState<string>(realAccounts[0]?.id ?? '')
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true)
  const [images, setImages] = useState<PendingImage[]>([])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<FeedbackResult | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const addFiles = async (fileList: FileList | File[]): Promise<void> => {
    const incoming = [...fileList]
    if (incoming.length === 0) return
    setError(null)
    const remaining = MAX_IMAGES - images.length
    if (remaining <= 0) {
      setError(`You can attach up to ${MAX_IMAGES} images.`)
      return
    }
    const accepted: PendingImage[] = []
    for (const file of incoming.slice(0, remaining)) {
      try {
        accepted.push(await readImageFile(file))
      } catch (failure) {
        setError(errorText(failure))
      }
    }
    if (accepted.length > 0) {
      setImages((current) => [...current, ...accepted])
    }
  }

  const onPaste = (event: React.ClipboardEvent): void => {
    const pastedImages: File[] = []
    for (const item of event.clipboardData.items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) pastedImages.push(file)
      }
    }
    if (pastedImages.length > 0) {
      event.preventDefault()
      void addFiles(pastedImages)
    }
  }

  const onDrop = (event: React.DragEvent): void => {
    event.preventDefault()
    setDragging(false)
    if (event.dataTransfer.files.length > 0) {
      void addFiles(event.dataTransfer.files)
    }
  }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!message.trim()) {
      setError('Write a short message describing your feedback.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await call('feedback.send', {
        category,
        title,
        message,
        accountId: accountId || undefined,
        includeDiagnostics,
        attachments: images.map(({ filename, contentType, dataBase64, size }) => ({
          filename,
          contentType,
          dataBase64,
          size
        }))
      })
      setSent(result)
      setTitle('')
      setMessage('')
      setImages([])
      toast(result.delivered === 'email' ? `Feedback sent to ${result.recipient}.` : 'Opened GitHub issue draft in your browser.')
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  const openGitHub = (): void => {
    const params = new URLSearchParams({
      title: title.trim() || `[${category === 'bug' ? 'Bug' : category === 'feature' ? 'Feature' : 'Feedback'}] `,
      body: message.trim()
    })
    void call('shell.openExternal', `https://github.com/ketiyohannes/good-client/issues/new?${params.toString()}`)
  }

  return (
    <div onPaste={onPaste}>
      <p className="py-3 text-sm text-muted">
        Send bug reports, feature ideas, or screenshots directly to the Good Client maintainer.
        {realAccounts.length > 0
          ? ' Your message and any attached screenshots are emailed straight to ketiyohannes@gmail.com.'
          : ' Connect an email account under Accounts to send directly with images, or submit via GitHub Issues.'}
      </p>

      {sent && (
        <Card className="mb-4 flex items-center gap-3 !border-ok/40">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ok/15 text-ok">
            <Check size={14} strokeWidth={2.5} />
          </span>
          <div className="min-w-0 flex-1 text-sm">
            {sent.delivered === 'email'
              ? `Thanks! Your feedback was sent to ${sent.recipient}.`
              : 'Opened a pre-filled GitHub issue in your browser.'}
          </div>
          <IconButton icon={X} label="Dismiss confirmation" onClick={() => setSent(null)} />
        </Card>
      )}

      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented
            value={category}
            onChange={setCategory}
            options={[
              { value: 'bug', label: 'Bug report' },
              { value: 'feature', label: 'Feature request' },
              { value: 'general', label: 'General' }
            ]}
          />
          {realAccounts.length > 1 && (
            <div className="flex items-center gap-2 text-sm text-muted">
              <span>From</span>
              <Select aria-label="Send feedback from account" value={accountId} onChange={(event) => setAccountId(event.target.value)} className="w-[210px]">
                {realAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.email}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>

        <Field label="Summary">
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={category === 'bug' ? 'What went wrong?' : category === 'feature' ? 'What would you like to see?' : 'Short subject'}
            autoFocus
          />
        </Field>

        <Field label="Details" hint="You can paste screenshots directly here (⌘V) or drag and drop images below.">
          <Textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            rows={5}
            placeholder={
              category === 'bug'
                ? 'Steps to reproduce, what you expected, and what happened instead…'
                : 'Share as much context as you like…'
            }
          />
        </Field>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-sm text-muted">Screenshots ({images.length}/{MAX_IMAGES})</span>
            <Button
              size="sm"
              icon={ImagePlus}
              disabled={images.length >= MAX_IMAGES}
              onClick={() => fileInput.current?.click()}
            >
              Attach images
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              className="hidden"
              onChange={(event) => {
                if (event.target.files) void addFiles(event.target.files)
                event.target.value = ''
              }}
            />
          </div>

          <div
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`rounded-lg border border-dashed p-3 transition-colors ${
              dragging ? 'border-accent bg-accent/10' : 'border-line bg-panel'
            }`}
          >
            {images.length === 0 ? (
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-1 py-4 text-center text-sm text-faint hover:text-muted"
              >
                <ImagePlus size={18} />
                <span>Drop screenshots here, paste with ⌘V, or click to browse</span>
                <span className="font-mono text-2xs">PNG, JPG, WebP, GIF · up to 10 MB each</span>
              </button>
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                {images.map((image) => (
                  <div key={image.id} className="group relative overflow-hidden rounded-md border border-line bg-bg">
                    <img src={image.previewUrl} alt={image.filename} className="h-24 w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setImages((current) => current.filter((item) => item.id !== image.id))}
                      aria-label={`Remove ${image.filename}`}
                      className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-black/70 text-white opacity-90 transition-opacity hover:opacity-100"
                    >
                      <X size={11} />
                    </button>
                    <div className="flex items-center justify-between gap-1 border-t border-line/60 px-2 py-1 font-mono text-2xs text-faint">
                      <span className="truncate">{image.filename}</span>
                      <span className="shrink-0">{fileSize(image.size)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <Checkbox checked={includeDiagnostics} onChange={setIncludeDiagnostics}>
          Include app version &amp; OS info{updateState ? ` (v${updateState.currentVersion})` : ''}
        </Checkbox>

        {error && <Notice>{error}</Notice>}

        <div className="flex items-center gap-2 pt-1">
          <Button type="submit" variant="primary" icon={Send} busy={busy} disabled={!message.trim()}>
            {busy ? 'Sending…' : realAccounts.length > 0 ? 'Send feedback' : 'Send via GitHub'}
          </Button>
          {realAccounts.length > 0 && (
            <Button variant="ghost" icon={ExternalLink} onClick={openGitHub}>
              Open on GitHub instead
            </Button>
          )}
        </div>
      </form>
    </div>
  )
}
