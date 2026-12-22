type Named = { id: string; name: string }

export const ONLY_COMPUTER = 'Your computer'

export const computerSaid = (computer: Named, computers: readonly Named[]): string => computers.length > 1 ? computer.name : ONLY_COMPUTER
