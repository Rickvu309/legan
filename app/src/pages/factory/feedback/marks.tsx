import type { FeedbackType } from '../../../../../shared/index.ts'
import { Tag } from '../../../design-system/index.ts'
import { PLACE, TYPE, typeOf, type Place } from './model.ts'

export const PlaceTag = ({ place }: { place: Place }) => <Tag tone={PLACE[place].tone} icon={PLACE[place].icon}>{PLACE[place].words}</Tag>

export const TypeTag = ({ type }: { type: FeedbackType }) => <Tag tone={TYPE[typeOf(type)].tone}>{TYPE[typeOf(type)].words}</Tag>
