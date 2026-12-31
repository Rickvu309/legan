export type Silence = 'asleep' | 'restarted' | 'not_running' | 'no_internet' | 'not_heard' | 'stopped' | 'turned_off'

export type OnStretch = { from: string; to: string | null; ended: Silence | null }

export type OnTimes = { since: string; computer: OnStretch[]; hub: OnStretch[] }
