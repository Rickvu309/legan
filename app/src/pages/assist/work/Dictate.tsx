import { useEffect, useRef, useState, type RefObject } from 'react'
import { Button, Dialog, IconButton, toast } from '../../../design-system/index.ts'

type Recognition = {
  start(): void
  stop(): void
  abort(): void
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onerror: (event: { error: string }) => void
  onend: () => void
}
type Recognizer = new () => Recognition

export function Dictate({ field, onChange }: { field: RefObject<HTMLTextAreaElement | null>; onChange: (text: string) => void }) {
  const browser = window as Window & { SpeechRecognition?: Recognizer; webkitSpeechRecognition?: Recognizer }
  const Engine = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
  const current = useRef<Recognition | null>(null)
  const [listening, setListening] = useState(false)
  const [asking, setAsking] = useState(false)
  useEffect(() => () => {
    const active = current.current
    current.current = null
    active?.abort()
  }, [])
  const start = () => {
    if (!Engine || current.current) return
    setAsking(false)
    let speech: Recognition
    try {
      speech = new Engine()
    } catch {
      toast('Dictation isn’t available in this browser.')
      return
    }
    current.current = speech
    speech.onresult = event => {
      const input = field.current
      const words = event.results[0]?.[0]?.transcript
      if (current.current !== speech || !input || !words) return
      input.setRangeText(words, input.selectionStart, input.selectionEnd, 'end')
      onChange(input.value)
      input.focus()
    }
    speech.onend = () => {
      if (current.current !== speech) return
      current.current = null
      setListening(false)
    }
    speech.onerror = event => {
      if (current.current !== speech) return
      if (event.error !== 'aborted') toast(event.error === 'not-allowed' ? 'Allow microphone access to dictate.' : 'Couldn’t hear you. Try again or type your message.')
      speech.onend()
    }
    try {
      speech.start()
      setListening(true)
    } catch {
      speech.onend()
      toast('Dictation couldn’t start. Check your microphone.')
    }
  }
  return <>
    <IconButton className="as-dictate" icon="asDictate" label={listening ? 'Stop dictation' : 'Dictate'} pressed={listening} onClick={() => listening ? current.current?.stop() : setAsking(true)} />
    {asking && <Dialog title="Dictate" width={400} onClose={() => setAsking(false)}
      footer={<><Button onClick={() => setAsking(false)}>{Engine ? 'Cancel' : 'Close'}</Button>{Engine && <Button kind="primary" onClick={start}>Start dictation</Button>}</>}>
      <div className="dialog-body">{Engine ? 'Your browser may send audio to its speech service. You can edit the text before sending.' : 'This browser doesn’t support dictation. Use your device’s voice typing in the message field.'}</div>
    </Dialog>}
  </>
}
