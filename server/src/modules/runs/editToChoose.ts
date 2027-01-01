export const EDIT_TO_CHOOSE = 'Edit the message to choose another model.'

export const awayFromPage = (reason: string): string => reason
  .replace(EDIT_TO_CHOOSE, 'To choose another model, open this chat in Legan and edit the message.')
  .replace(/Send this to (“[^”]+”), or edit the message to choose another model\.$/, 'To send this to $1 or choose another model, open this chat in Legan.')
  .replace(/, or edit the message to choose another model\.$/, '. To choose another model, open this chat in Legan and edit the message.')
