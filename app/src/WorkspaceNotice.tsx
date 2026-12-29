import { useState } from 'react'
import { Button, ConfirmDialog, DesignSystemProvider, Dialog, Inline, Stack, Text } from './design-system/index.ts'
import { createAuthApi } from './lib/remote/auth.ts'

const { notices } = createAuthApi()

function Piece({ id, text, vi }: { id: string; text: string; vi: boolean }) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied('yes')
    } catch {
      setCopied('no')
    }
  }
  return <Stack gap={2}>
    <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }}>{text}</div>
    {copied === 'no' && <Text role="alert">{vi ? 'Không sao chép được. Hãy tự chọn nội dung.' : 'Couldn’t copy. Select the text instead.'}</Text>}
    <Inline gap={2}>
      <Button onClick={() => void copy()}>{copied === 'yes' ? (vi ? 'Đã sao chép' : 'Copied') : (vi ? 'Sao chép' : 'Copy')}</Button>
      <Button kind="ghost" onClick={() => notices.remove(id)}>{vi ? 'Xóa' : 'Delete'}</Button>
    </Inline>
  </Stack>
}

export default function WorkspaceNotice({ vi }: { vi: boolean }) {
  const { words } = notices.current()
  const link = notices.link(vi)
  const [asking, ask] = useState(false)
  const title = vi ? 'Nội dung bạn chưa gửi' : 'Text you didn’t send'
  if (!words.length && !link) return null
  return <DesignSystemProvider>
    {link ? <Dialog title={link.title} onClose={link.onClose}>
      <div className="dialog-body" role="alert">{link.message}</div>
    </Dialog> : <Dialog title={title} onClose={() => ask(true)} footer={
      <Button kind="primary" onClick={() => notices.remove()}>{words.length > 1 ? (vi ? 'Xóa tất cả' : 'Delete all') : (vi ? 'Xóa và đóng' : 'Delete and close')}</Button>
    }>
      <div className="dialog-body">
        <Stack gap={4}>
          <Text as="p">{vi ? 'Bạn đã nhập nội dung này trên thiết bị này và không thể gửi được nữa. Hãy sao chép những gì bạn muốn giữ. Nội dung sẽ bị xóa khỏi thiết bị này khi bạn đóng phần này, đăng xuất hoặc có người khác đăng nhập.' : 'You typed this on this device, and it can’t be sent anymore. Copy what you want to keep. It’s deleted from this device when you close this view, log out or someone else logs in.'}</Text>
          {words.some(piece => piece.files) && <Text as="p">{vi ? 'Các tệp bạn đã đính kèm nhưng chưa gửi không được giữ lại.' : 'Files you attached but didn’t send aren’t kept.'}</Text>}
          {words.map(piece => <Piece key={piece.key} id={piece.key} text={piece.text} vi={vi} />)}
        </Stack>
      </div>
    </Dialog>}
    {asking && <ConfirmDialog title={vi ? 'Xóa nội dung này?' : 'Delete this text?'} tone="danger" confirm={vi ? 'Xóa' : 'Delete'} cancel={vi ? 'Giữ lại' : 'Keep it'} onClose={yes => { ask(false); if (yes) notices.remove() }} />}
  </DesignSystemProvider>
}
