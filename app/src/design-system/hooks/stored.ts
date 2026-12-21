export const clampSize = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(value)))
export const loadStored = <T>(key: string, fallback: T): T => { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v) } catch { return fallback } }
export const saveStored = (key: string, value: unknown): void => { try { localStorage.setItem(key, JSON.stringify(value)) } catch {} }
