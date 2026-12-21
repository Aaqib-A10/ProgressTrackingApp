/**
 * A photo sent in chat is made smaller first, as WhatsApp does: a phone photo of 3 to 6 MB becomes about half a
 * megabyte at 2560 pixels on its longest side, which looks the same on any screen and goes up many times faster.
 * Only JPEG photos over 1 MB are touched; a PNG (a screenshot, with sharp text), a WebP (it may be see-through or
 * moving), a GIF, a video or any other file is sent as it is, and so is a photo when the smaller copy would not be
 * clearly smaller.
 */
const FROM_BYTES = 1024 * 1024
const LONGEST = 2560
const QUALITY = 0.85

export async function shrinkPhoto(file: File): Promise<File> {
  if (file.size <= FROM_BYTES || !/^image\/jpe?g$/i.test(file.type)) return file
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file
  let bitmap: ImageBitmap | null = null
  let canvas: HTMLCanvasElement | null = null
  try {
    // "from-image" turns the photo the way the phone held it (its EXIF orientation).
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const c = document.createElement('canvas')
    canvas = c
    c.width = w
    c.height = h
    const ctx = c.getContext('2d')
    if (!ctx) return file
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, w, h)
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', QUALITY))
    if (!blob || blob.size > file.size * 0.8) return file
    const name = file.name.replace(/\.jpe?g$/i, '') + '.jpg'
    return new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified })
  } catch {
    return file
  } finally {
    bitmap?.close()
    // Phones (Safari) keep a limited room for pictures drawn in the page: give it back at once.
    if (canvas) { canvas.width = 0; canvas.height = 0 }
  }
}
