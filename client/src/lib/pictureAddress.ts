/** The address of the picture itself, when `src` is one of our small copies; else null. */
export function fullPictureOf(src: string, base: string): string | null {
  try {
    const u = new URL(src, base)
    if (u.origin !== new URL(base).origin || !u.pathname.startsWith('/api/') || u.searchParams.get('inline') !== '1' || !u.searchParams.has('w')) return null
    u.searchParams.delete('w')
    return u.href
  } catch { return null }
}
