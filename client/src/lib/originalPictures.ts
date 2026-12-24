import { fullPictureOf } from './pictureAddress'

/**
 * Pictures in lists, grids and the chat are small copies (`?w=`, server/src/lib/thumbs.ts), so a page opens fast. The
 * browser's "Save image as" takes what the picture on the page points at, which was the small copy (24 Dec 2026). So a
 * right click (or a long press, where the browser tells the page of it) points it at the picture itself first: it looks
 * the same, and what is saved is the file as it was uploaded, under its own name.
 */

export function watchPictures(): () => void {
  const small = new WeakMap<HTMLImageElement, string>()
  const swap = (e: Event) => {
    const img = e.target
    if (!(img instanceof HTMLImageElement)) return
    // A picture held here (components/ui/FullPicture.tsx) has no name of its own to be saved under: it says where it is from.
    const from = img.getAttribute('src') ?? ''
    const full = from.startsWith('blob:') ? img.dataset.original : fullPictureOf(from, window.location.href)
    if (!full) return
    small.set(img, from)
    img.src = full
  }
  const onDown = (e: PointerEvent) => { if (e.button === 2 || (e.button === 0 && e.ctrlKey)) swap(e) }
  // The picture itself could not be fetched: back to the small copy, and the page is not told that the file is gone.
  const onError = (e: Event) => {
    const img = e.target
    const was = img instanceof HTMLImageElement ? small.get(img) : undefined
    if (!was) return
    e.stopPropagation()
    small.delete(img as HTMLImageElement)
    ;(img as HTMLImageElement).src = was
  }
  const onLoad = (e: Event) => { if (e.target instanceof HTMLImageElement) small.delete(e.target) }
  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('contextmenu', swap, true)
  document.addEventListener('error', onError, true)
  document.addEventListener('load', onLoad, true)
  return () => {
    document.removeEventListener('pointerdown', onDown, true)
    document.removeEventListener('contextmenu', swap, true)
    document.removeEventListener('error', onError, true)
    document.removeEventListener('load', onLoad, true)
  }
}
