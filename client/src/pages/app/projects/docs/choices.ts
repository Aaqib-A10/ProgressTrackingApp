/** What the editor's toolbar offers: fonts, sizes, colours, line spacing and paragraph styles. */

/** Fonts every computer has (nothing is downloaded); "Default" is the app's own font. */
export const FONTS: { label: string; value: string | null }[] = [
  { label: 'Default', value: null },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Calibri', value: 'Calibri, Carlito, sans-serif' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Tahoma', value: 'Tahoma, Geneva, sans-serif' },
  { label: 'Trebuchet MS', value: "'Trebuchet MS', sans-serif" },
  { label: 'Times New Roman', value: "'Times New Roman', Times, serif" },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Garamond', value: 'Garamond, serif' },
  { label: 'Courier New', value: "'Courier New', Courier, monospace" },
]

/** In points, as in Word and Google Docs. */
export const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72]
export const DEFAULT_SIZE = 11

export const SPACINGS: { label: string; value: string | null }[] = [
  { label: 'Single', value: '1.15' },
  { label: '1.5', value: '1.5' },
  { label: 'Double', value: '2' },
  { label: 'Default', value: null },
]

/** Text colours: a row of greys, then the same hues from strong to soft. */
export const TEXT_COLORS = [
  '#000000', '#434343', '#666666', '#999999', '#cccccc', '#ffffff',
  '#b91c1c', '#c2410c', '#a16207', '#15803d', '#0f766e', '#1d4ed8',
  '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6',
  '#4f46e5', '#7c3aed', '#be185d', '#fca5a5', '#fdba74', '#93c5fd',
]

/** Highlighter colours (soft, so the words stay readable in light and dark). */
export const HIGHLIGHT_COLORS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#fed7aa', '#ddd6fe', '#e2e8f0', '#fecaca']

/** Table cell backgrounds. */
export const CELL_COLORS = ['#f1f5f9', '#e0e7ff', '#ccfbf1', '#dcfce7', '#fef9c3', '#ffedd5', '#fee2e2', '#fce7f3']

export type BlockStyle = 'paragraph' | 'title' | 'subtitle' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
export const BLOCK_STYLES: { key: BlockStyle; label: string; cls: string }[] = [
  { key: 'paragraph', label: 'Normal text', cls: 'text-[13.5px]' },
  { key: 'title', label: 'Title', cls: 'text-[20px] font-semibold' },
  { key: 'subtitle', label: 'Subtitle', cls: 'text-[15px] text-ink-muted' },
  { key: 'h1', label: 'Heading 1', cls: 'text-[18px] font-semibold' },
  { key: 'h2', label: 'Heading 2', cls: 'text-[16px] font-semibold' },
  { key: 'h3', label: 'Heading 3', cls: 'text-[14.5px] font-semibold' },
  { key: 'h4', label: 'Heading 4', cls: 'text-[13.5px] font-semibold' },
  { key: 'h5', label: 'Heading 5', cls: 'text-[13px] font-semibold text-ink-muted' },
  { key: 'h6', label: 'Heading 6', cls: 'text-[12.5px] font-semibold italic text-ink-muted' },
]

export const ZOOMS = [50, 75, 90, 100, 125, 150, 200]
