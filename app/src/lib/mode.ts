import { APP_HOST } from './appHost.ts'

export const remoteMode = (): boolean => import.meta.env?.VITE_LEGAN_REMOTE === '1'
export const shownHost = (): string => (remoteMode() ? location.host : APP_HOST)
