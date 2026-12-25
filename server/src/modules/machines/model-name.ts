import { z } from 'zod'

export const modelName: z.ZodType<string> = z.string().regex(/^(?=.{1,100}$)[a-z0-9][a-z0-9._:-]*(?:\/[a-z0-9][a-z0-9._:-]*)*$/i)
