export const ERASED_ADDRESSES = '(select unnest(addresses) from erasing)'

export const HELD_EMAIL = `account_id is null and channel = 'email' and payload->'parsed'->'from'->>'address' in ${ERASED_ADDRESSES}`
