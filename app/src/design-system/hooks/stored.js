export const clampSize = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)))
export const loadStored = (key, fallback) => { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v) } catch { return fallback } }
export const saveStored = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch {} }
