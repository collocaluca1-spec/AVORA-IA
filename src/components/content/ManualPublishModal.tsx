import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, ClipboardCopy, Download, ExternalLink, Share2 } from 'lucide-react'
import { FORMAT_SPECS } from '@shared/content'
import { transitionContent, type ContentWithAssets } from '@/lib/api/content'
import { signedUrls } from '@/lib/api/assets'
import { friendlyError } from '@/lib/supabase'
import { topicKey } from '@/lib/text'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { useToast } from '../ui/Toast'
import { MediaView } from './MediaThumb'

/** Texto listo para pegar en Instagram: descripción + hashtags. */
export function captionForInstagram(item: Pick<ContentWithAssets, 'caption' | 'hashtags'>): string {
  const tags = item.hashtags.map((h) => '#' + h.replace(/^#/, '')).join(' ')
  return [item.caption.trim(), tags].filter(Boolean).join('\n\n')
}

function extFor(mime: string, path: string): string {
  const fromPath = path.split('.').pop()?.toLowerCase()
  if (fromPath && fromPath.length <= 4) return fromPath
  return mime.split('/')[1]?.replace('jpeg', 'jpg') ?? 'bin'
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

/**
 * Modo manual: todo lo necesario para publicar a mano en Instagram
 * (copiar texto, bajar fotos/videos) y después marcarlo como publicado.
 */
export function ManualPublishModal({
  item,
  open,
  onClose,
  onPublished,
}: {
  item: ContentWithAssets
  open: boolean
  onClose: () => void
  onPublished: () => void
}) {
  const toast = useToast()
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<null | 'download' | 'share' | 'publish'>(null)
  const [copied, setCopied] = useState(false)
  const [downloaded, setDownloaded] = useState(false)

  const assets = useMemo(() => [...item.content_assets].sort((a, b) => a.position - b.position), [item.content_assets])
  const text = captionForInstagram(item)
  const base = topicKey(item.title)?.slice(0, 40) || 'avora'
  const names = assets.map((a, i) => `avora-${base}${assets.length > 1 ? `-${i + 1}` : ''}.${extFor(a.mime_type, a.storage_path)}`)
  // Solo en celulares/tablets: el menú de compartir permite "Guardar imagen" o mandarlo a Instagram
  const canShareFiles =
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    window.matchMedia?.('(pointer: coarse)').matches

  useEffect(() => {
    if (!open || !assets.length) return
    signedUrls(assets.map((a) => a.storage_path))
      .then(setUrls)
      .catch((e) => toast.error(friendlyError(e)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.id])

  async function onCopy() {
    if (await copyText(text)) {
      setCopied(true)
      toast.success('Texto copiado. Pegalo en Instagram.')
    } else toast.error('No se pudo copiar. Mantené apretado el texto para copiarlo a mano.')
  }

  async function blobs(): Promise<File[]> {
    const fresh = await signedUrls(assets.map((a) => a.storage_path))
    return Promise.all(
      assets.map(async (a, i) => {
        const res = await fetch(fresh[a.storage_path])
        if (!res.ok) throw new Error('No se pudo bajar el archivo.')
        return new File([await res.blob()], names[i], { type: a.mime_type })
      }),
    )
  }

  async function onDownload() {
    setBusy('download')
    try {
      const files = await blobs()
      for (const f of files) {
        const href = URL.createObjectURL(f)
        const a = document.createElement('a')
        a.href = href
        a.download = f.name
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(href), 60_000)
        await new Promise((r) => setTimeout(r, 350))
      }
      setDownloaded(true)
      toast.success(files.length > 1 ? `${files.length} archivos descargados.` : 'Archivo descargado.')
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(null)
    }
  }

  /** En el celular: abre el menú para "Guardar imagen" o mandarlo directo a Instagram. */
  async function onShare() {
    setBusy('share')
    try {
      const files = await blobs()
      if (!navigator.canShare?.({ files })) {
        setBusy(null)
        return onDownload()
      }
      await copyText(text).then((ok) => ok && setCopied(true))
      await navigator.share({ files })
      setDownloaded(true)
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') toast.error(friendlyError(e))
    } finally {
      setBusy(null)
    }
  }

  async function onMarkPublished() {
    setBusy('publish')
    try {
      await transitionContent(item.id, 'published')
      toast.success('Marcado como publicado.')
      onPublished()
      onClose()
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(null)
    }
  }

  const spec = FORMAT_SPECS[item.format]

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="Publicar a mano en Instagram"
      title={item.title}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cerrar
          </Button>
          <Button
            variant="gold"
            loading={busy === 'publish'}
            icon={<CheckCircle2 className="size-4" strokeWidth={1.75} />}
            onClick={onMarkPublished}
          >
            Ya lo publiqué · Marcar como publicado
          </Button>
        </>
      }
    >
      <ol className="space-y-6">
        <li>
          <Step n={1} done={copied} title="Copiá el texto" />
          <div className="mt-3 rounded-2xl bg-cream-100 p-4 ring-1 ring-cream-200">
            <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed text-cocoa-800">{text || 'Sin texto.'}</p>
          </div>
          <Button className="mt-3" variant="secondary" icon={<ClipboardCopy className="size-4" strokeWidth={1.75} />} onClick={onCopy}>
            {copied ? 'Copiado ✓' : 'Copiar texto y hashtags'}
          </Button>
        </li>

        <li>
          <Step
            n={2}
            done={downloaded}
            title={assets.length > 1 ? `Bajá las ${assets.length} fotos / videos` : 'Bajá la foto o el video'}
          />
          {assets.length === 0 ? (
            <p className="mt-2 text-sm text-rose-600">Este contenido no tiene imagen ni video. Agregalo en el Estudio antes de publicar.</p>
          ) : (
            <>
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {assets.map((a) => (
                  <div key={a.id} className="w-24 shrink-0 overflow-hidden rounded-xl ring-1 ring-cream-200" style={{ aspectRatio: spec ? `${spec.width} / ${spec.height}` : '4 / 5' }}>
                    <MediaView asset={a} src={urls[a.storage_path]} className="size-full object-cover" />
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {canShareFiles && (
                  <Button variant="primary" loading={busy === 'share'} icon={<Share2 className="size-4" strokeWidth={1.75} />} onClick={onShare}>
                    Guardar en el celular
                  </Button>
                )}
                <Button
                  variant={canShareFiles ? 'secondary' : 'primary'}
                  loading={busy === 'download'}
                  icon={<Download className="size-4" strokeWidth={1.75} />}
                  onClick={onDownload}
                >
                  Descargar {assets.length > 1 ? 'todo' : ''}
                </Button>
              </div>
              {canShareFiles && (
                <p className="mt-2 text-xs text-cocoa-500">En el celular elegí “Guardar imagen” (o “Guardar video”), o mandalo directo a Instagram.</p>
              )}
            </>
          )}
        </li>

        <li>
          <Step n={3} title="Publicalo en Instagram y volvé acá" />
          <p className="mt-2 text-sm text-cocoa-600">
            Abrí Instagram, creá {spec?.label?.toLowerCase() ?? 'la publicación'}, elegí lo que bajaste y pegá el texto. Cuando esté
            publicado, tocá <span className="text-cocoa-900">“Marcar como publicado”</span> para que el calendario quede al día.
          </p>
          <a
            href="https://www.instagram.com/"
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1.5 text-sm text-gold-600 underline-offset-4 hover:underline"
          >
            Abrir Instagram <ExternalLink className="size-3.5" />
          </a>
        </li>
      </ol>
    </Modal>
  )
}

function Step({ n, title, done }: { n: number; title: string; done?: boolean }) {
  return (
    <p className="flex items-center gap-3 font-display text-lg text-cocoa-900">
      <span
        className={
          done
            ? 'grid size-7 place-items-center rounded-full bg-sage-600 text-xs text-cream-50'
            : 'grid size-7 place-items-center rounded-full bg-champagne-200 text-xs text-cocoa-900'
        }
      >
        {done ? '✓' : n}
      </span>
      {title}
    </p>
  )
}
