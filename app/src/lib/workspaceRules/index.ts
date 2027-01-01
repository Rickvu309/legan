import { slugShaped } from '../address.ts'

export const NAME_MAX = 64
export const NAME_LONG = `Use a name of ${NAME_MAX} characters or fewer.`
export const SLUG_SHAPE = 'Use 3 to 32 lowercase letters, numbers or hyphens, starting and ending with a letter or number.'

const VISIBLE = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\u2800\ufff9-\ufffb]/u

export function nameProblem(name: string): string {
  if (!VISIBLE.test(name)) return 'Enter a workspace name'
  return name.length > NAME_MAX ? NAME_LONG : ''
}

export const slugProblem = (slug: string): string => (slugShaped(slug) ? '' : SLUG_SHAPE)
