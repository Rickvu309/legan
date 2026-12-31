import { Button, Icon, Menu, usePopover } from '../../design-system/index.ts'
import { hrefTo, navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { chatTitle } from './kit/chatName.ts'

type Read = { id: string; title: string }

const SHOWN = 3

function MoreChats({ chats }: { chats: readonly Read[] }) {
  const pop = usePopover<HTMLButtonElement>()
  const label = `${chats.length} more ${chats.length === 1 ? 'chat' : 'chats'}`
  return (
    <>
      <Button ref={pop.ref} size="sm" variant="ghost" aria-haspopup="menu" aria-expanded={pop.open} aria-label={label} onClick={pop.toggle}>{`+${chats.length}`}</Button>
      {pop.open && <Menu anchor={pop.anchor} onClose={pop.close} align="end" width={280} label={label} items={chats.map(chat => ({ id: chat.id, label: chat.title, icon: 'asChat', onSelect: () => navigate(`/work/${chat.id}`) }))} />}
    </>
  )
}

export function ReadChats({ ids }: { ids: readonly string[] | undefined }) {
  const found = useStore(s => ids?.length ? JSON.stringify(ids.flatMap(id => { const chat = s.agentSessions.find(one => one.id === id); return chat ? { id, title: chatTitle(chat) } : [] })) : '[]')
  const chats = JSON.parse(found) as Read[]
  if (!ids?.length) return null
  if (!chats.length) return <p className="ses-rerun">{ids.length === 1 ? 'Read a chat that is deleted now.' : `Read ${ids.length} chats that are deleted now.`}</p>
  const deleted = ids.length - chats.length
  return (
    <div className="ses-read-chats" role="group" aria-label="Chats Legan read">
      <span>{chats.length === 1 ? 'Read another chat:' : 'Read other chats:'}</span>
      {chats.slice(0, SHOWN).map(chat => <a key={chat.id} href={hrefTo(`/work/${chat.id}`)} title={chat.title}><Icon name="asChat" size={12} /><span>{chat.title}</span></a>)}
      {chats.length > SHOWN && <MoreChats chats={chats.slice(SHOWN)} />}
      {deleted > 0 && <span>{deleted === 1 ? 'and one that is deleted now' : `and ${deleted} that are deleted now`}</span>}
    </div>
  )
}
