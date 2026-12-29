export const NOT_OPEN = 'Building isn’t open for your account yet.'

export const NOT_KNOWN = 'Legan doesn’t know yet whether building is open for your account.'

export const accessReason = (mayBuild: boolean | null): string | null => mayBuild ? null : mayBuild === null ? NOT_KNOWN : NOT_OPEN
