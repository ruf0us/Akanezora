/** 読書設定（テーマ・フォント・文字サイズ）の型と永続化 */
import { getAppState, setAppState } from './db'

export type ThemePreference = 'auto' | 'light' | 'dark'
export type FontKey = 'mincho' | 'gothic' | 'rounded'

export interface ReaderSettings {
  theme: ThemePreference
  font: FontKey
  fontSize: number
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  theme: 'auto',
  font: 'mincho',
  fontSize: 16,
}

export const MIN_FONT_SIZE = 13
export const MAX_FONT_SIZE = 24
export const LINE_HEIGHT = 1.9

export const FONT_OPTIONS: { key: FontKey; label: string; stack: string }[] = [
  {
    key: 'mincho',
    label: '明朝',
    stack:
      "'Hiragino Mincho ProN', 'Hiragino Mincho Pro', 'Yu Mincho', 'YuMincho', 'Noto Serif JP', 'Noto Serif CJK JP', serif",
  },
  {
    key: 'gothic',
    label: '角ゴ',
    stack:
      "'Hiragino Kaku Gothic ProN', 'Hiragino Sans', 'Yu Gothic', 'YuGothic', 'Noto Sans JP', 'Noto Sans CJK JP', sans-serif",
  },
  {
    key: 'rounded',
    label: '丸ゴ',
    stack:
      "'Hiragino Maru Gothic ProN', 'Hiragino Maru Gothic Pro', 'Hiragino Sans', 'Yu Gothic', 'YuGothic', 'Noto Sans JP', sans-serif",
  },
]

export function fontStack(key: FontKey): string {
  return (FONT_OPTIONS.find((option) => option.key === key) ?? FONT_OPTIONS[0]).stack
}

const SETTINGS_KEY = 'readerSettings'

function sanitize(value: unknown): ReaderSettings {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Partial<ReaderSettings>
  const theme: ThemePreference =
    raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'auto'
      ? raw.theme
      : DEFAULT_SETTINGS.theme
  const font: FontKey =
    raw.font === 'mincho' || raw.font === 'gothic' || raw.font === 'rounded'
      ? raw.font
      : DEFAULT_SETTINGS.font
  const fontSize =
    typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)
      ? Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(raw.fontSize)))
      : DEFAULT_SETTINGS.fontSize
  return { theme, font, fontSize }
}

export async function loadSettings(): Promise<ReaderSettings> {
  const stored = await getAppState<unknown>(SETTINGS_KEY, null)
  return sanitize(stored)
}

export async function saveSettings(settings: ReaderSettings): Promise<void> {
  await setAppState(SETTINGS_KEY, settings)
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): 'light' | 'dark' {
  if (preference === 'auto') return systemDark ? 'dark' : 'light'
  return preference
}
