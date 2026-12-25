import { z } from 'zod'

export const reportedTime: z.ZodType<string> = z.iso.datetime().refine(value => !value.startsWith('0000'), 'No such year.')
