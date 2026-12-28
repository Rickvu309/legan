type Steps = { flush: () => void; save: () => Promise<unknown>; send: () => Promise<unknown> }

export async function answerAfterSave({ flush, save, send }: Steps): Promise<void> {
  flush()
  await save().catch(() => {})
  await send()
}
