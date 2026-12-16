import { useLayoutEffect, useRef, useState } from 'react'
import { Text } from '../../design-system'
import { listNumbers, longVietnameseDate } from './docModel.js'

const MM = 96 / 25.4

function Body({ blocks, format }) {
  const numbers = listNumbers(blocks)
  const para = { textAlign: format.align === 'justify' ? 'justify' : 'left', lineHeight: format.line, marginBottom: format.after + 'pt' }
  return blocks.map((b, i) => {
    if (b.type === 'table') {
      return (
        <table key={b.id} className="bd-sheet-table" style={{ marginBottom: format.after + 'pt', fontSize: format.size - 1 + 'pt' }}>
          <tbody>{b.rows.map((row, r) => <tr key={r}>{row.map((c, k) => r === 0 ? <th key={k}>{c}</th> : <td key={k}>{c}</td>)}</tr>)}</tbody>
        </table>
      )
    }
    if (b.type === 'h') return <p key={b.id} style={{ ...para, fontWeight: 700, marginTop: '8pt' }}>{b.text}</p>
    if (b.type === 'li' || b.type === 'ol') {
      return (
        <p key={b.id} style={{ ...para, paddingLeft: 6 + format.indent + 'mm', textIndent: '-6mm' }}>
          <span className="bd-sheet-mark">{b.type === 'ol' ? numbers[i] + '.' : '-'}</span>{b.text}
        </p>
      )
    }
    return <p key={b.id} style={{ ...para, textIndent: format.indent + 'mm' }}>{b.text || ' '}</p>
  })
}

function CongVan({ doc, format }) {
  const f = doc.fields || {}
  const cc = String(f.cc || '').split('\n').filter(Boolean)
  return (
    <>
      <div className="bd-sheet-cols">
        <div style={{ width: '40%' }} className="is-center">
          {f.parentOrg && <p className="is-caps" style={{ fontSize: '13pt' }}>{f.parentOrg}</p>}
          <p className="is-caps" style={{ fontSize: '13pt', fontWeight: 700 }}>{f.org || '…'}</p>
          <span className="bd-sheet-rule" style={{ width: '40%' }} />
          <p style={{ fontSize: '13pt', marginTop: '6pt' }}>Số: {f.number || '…'}</p>
          <p style={{ fontSize: '12pt', marginTop: '3pt' }}>{f.subject}</p>
        </div>
        <div style={{ width: '60%' }} className="is-center">
          <p style={{ fontSize: '12pt', fontWeight: 700 }}>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</p>
          <p style={{ fontSize: '13pt', fontWeight: 700 }}>Độc lập - Tự do - Hạnh phúc</p>
          <span className="bd-sheet-rule" style={{ width: '55%' }} />
          <p style={{ fontSize: '14pt', fontStyle: 'italic', marginTop: '6pt' }}>{f.place || '…'}, {longVietnameseDate(f.date) || 'ngày … tháng … năm …'}</p>
        </div>
      </div>
      <p className="is-center" style={{ margin: '12pt 0' }}>Kính gửi: {f.recipient || '…'}</p>
      <Body blocks={doc.blocks} format={format} />
      <div className="bd-sheet-cols" style={{ marginTop: '6pt' }}>
        <div style={{ width: '45%' }}>
          <p style={{ fontSize: '12pt', fontWeight: 700, fontStyle: 'italic' }}>Nơi nhận:</p>
          {cc.map((c, i) => <p key={i} style={{ fontSize: '11pt' }}>- {c}</p>)}
        </div>
        <div style={{ width: '55%' }} className="is-center">
          <p className="is-caps" style={{ fontWeight: 700 }}>{f.signerTitle || '…'}</p>
          <p style={{ height: '60pt' }} />
          <p style={{ fontWeight: 700 }}>{f.signer || '…'}</p>
        </div>
      </div>
    </>
  )
}

function MemoGrid({ rows, format }) {
  return (
    <>
      <table className="bd-sheet-fields"><tbody>
        {rows.map(([label, value]) => <tr key={label}><th style={{ width: '28mm' }}>{label}</th><td>{value || '…'}</td></tr>)}
      </tbody></table>
      <span className="bd-sheet-rule is-full" style={{ marginBottom: format.after * 2 + 'pt' }} />
    </>
  )
}

function Content({ doc, template }) {
  const format = template.format
  const f = doc.fields || {}
  if (template.id === 'cong-van') return <CongVan doc={doc} format={format} />
  if (template.id === 'legal-memo') {
    return (
      <>
        <p className="is-center" style={{ fontSize: format.size + 2 + 'pt', fontWeight: 700 }}>BẢN GHI NHỚ PHÁP LÝ</p>
        {doc.guidelines?.includes('confidential') && <p className="is-center" style={{ fontStyle: 'italic', marginBottom: '12pt' }}>Bảo mật, đặc quyền luật sư và khách hàng</p>}
        <MemoGrid format={format} rows={[['Gửi:', f.to], ['Từ:', f.from], ['Ngày:', f.date], ['V/v:', f.re]]} />
        <Body blocks={doc.blocks} format={format} />
      </>
    )
  }
  if (template.id === 'consulting-memo') {
    return (
      <>
        <p style={{ fontSize: format.size - 1 + 'pt', fontWeight: 700 }}>GHI NHỚ</p>
        <p style={{ fontSize: format.size + 5 + 'pt', fontWeight: 700, margin: '3pt 0 10pt' }}>{doc.title}</p>
        <MemoGrid format={format} rows={[['Gửi:', f.to], ['Từ:', f.from], ['Ngày:', f.date]]} />
        <Body blocks={doc.blocks} format={format} />
      </>
    )
  }
  return (
    <>
      <p style={{ fontSize: format.size + 7 + 'pt', fontWeight: 700, marginBottom: '12pt' }}>{doc.title || 'Untitled'}</p>
      <Body blocks={doc.blocks} format={format} />
    </>
  )
}

// A print preview at the template's paper size, margins and type. Word repaginates the export, so breaks here are approximate.
export function PageView({ doc, template }) {
  const format = template.format
  const frame = useRef(null)
  const sheet = useRef(null)
  const [zoom, setZoom] = useState(1)
  const [pages, setPages] = useState(1)
  const width = format.width * MM, height = format.height * MM
  useLayoutEffect(() => {
    const measure = () => {
      setZoom(Math.min(1, (frame.current.clientWidth - 48) / width))
      const m = format.margins
      const content = sheet.current.querySelector('.bd-sheet-content').offsetHeight
      setPages(Math.max(1, Math.ceil(content / ((format.height - m.top - m.bottom) * MM))))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame.current)
    observer.observe(sheet.current)
    return () => observer.disconnect()
  }, [doc, template, width, format])
  const m = format.margins
  return (
    <div className="bd-pages" ref={frame}>
      <Text as="p" variant="caption" tone="muted" className="bd-pages-meta">
        {`${format.paper}, ${format.font} ${format.size} pt, margins ${m.top}, ${m.right}, ${m.bottom}, ${m.left} mm. About ${pages} ${pages === 1 ? 'page' : 'pages'}.`}
      </Text>
      <div className="bd-sheet-zoom" style={{ zoom }}>
        <div ref={sheet} className="bd-sheet" aria-label="Page preview" role="document"
          style={{ width, minHeight: height * pages, fontFamily: `'${format.font}', ${format.font === 'Arial' ? 'sans-serif' : 'serif'}`, fontSize: format.size + 'pt' }}>
          {Array.from({ length: pages - 1 }, (_, i) => (
            <span key={i} className="bd-sheet-break" style={{ top: height * (i + 1) }}><span>Page {i + 2}</span></span>
          ))}
          <div className="bd-sheet-content" style={{ padding: `${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm` }}>
            <Content doc={doc} template={template} />
          </div>
        </div>
      </div>
    </div>
  )
}
