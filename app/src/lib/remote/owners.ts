export const REST = 'task'

export const OWNERS: readonly (readonly [product: string, words: readonly string[]])[] = [
  ["factory",["factory","factory-chat","attempt"]],
]

export const NAMES: Partial<Record<string, string>> = {
  "task": "Task",
  "factory": "the Factory",
  "router": "Router",
  "bot": "Bot"
}
