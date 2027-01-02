import { useEffect, useState } from 'react'
import type { PictureBlock, SpecPin } from '../../../../../shared/index.ts'
import { factoryApi } from '../api.ts'

const NONE: readonly PictureBlock[] = []

export function useDesigns({ id, revision }: SpecPin): readonly PictureBlock[] {
  const key = `${id} ${revision}`
  const [found, setFound] = useState<{ key: string; designs: readonly PictureBlock[] }>({ key, designs: NONE })
  useEffect(() => {
    const controller = new AbortController()
    factoryApi().revision(id, revision, { signal: controller.signal }).then(({ body }) => setFound({ key, designs: body.filter(block => block.type === 'picture') }), () => {})
    return () => controller.abort()
  }, [id, revision, key])
  return found.key === key ? found.designs : NONE
}
