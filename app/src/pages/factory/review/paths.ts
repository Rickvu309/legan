export const reviewPath = (key: string, attempt?: number): string => `/work-order/${encodeURIComponent(key)}/review${attempt === undefined ? '' : `?attempt=${attempt}`}`

export const orderPath = (key: string): string => `/work-order/${encodeURIComponent(key)}`
