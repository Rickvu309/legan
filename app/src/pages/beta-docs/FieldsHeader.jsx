import { Input, Text, Textarea } from '../../design-system'
import { saveField } from './docActions.js'
import { longVietnameseDate } from './docModel.js'

function Field({ doc, field, missing, readOnly, className = '', multiline }) {
  const value = doc.fields?.[field.id] || ''
  const Control = multiline ? Textarea : Input
  return (
    <Control bare autoSize={multiline || undefined} rows={multiline ? 1 : undefined} value={value} readOnly={readOnly}
      aria-label={field.label} aria-invalid={missing.includes(field.id) || undefined}
      placeholder={field.placeholder || field.label} className={'bd-field ' + className + (missing.includes(field.id) ? ' is-missing' : '')}
      onChange={e => saveField(doc.id, field.id, e.target.value)} />
  )
}

// The Công văn header and signature, laid out like the printed page so each field sits where it will print.
export function CongVanTop({ doc, template, missing, readOnly }) {
  const f = id => template.fields.find(x => x.id === id)
  const props = { doc, missing, readOnly }
  return (
    <section className="bd-cv" aria-label="Công văn header">
      <div className="bd-cv-col">
        <Field {...props} field={f('parentOrg')} className="is-center is-caps" />
        <Field {...props} field={f('org')} className="is-center is-caps is-strong" />
        <span className="bd-cv-rule" aria-hidden="true" />
        <span className="bd-cv-pair"><Text tone="muted">Số:</Text><Field {...props} field={f('number')} /></span>
        <Field {...props} field={f('subject')} className="is-center" multiline />
      </div>
      <div className="bd-cv-col">
        <Text className="bd-cv-fixed is-strong">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</Text>
        <Text className="bd-cv-fixed is-strong">Độc lập - Tự do - Hạnh phúc</Text>
        <span className="bd-cv-rule is-wide" aria-hidden="true" />
        <span className="bd-cv-pair is-italic">
          <Field {...props} field={f('place')} className="is-short is-end" />
          <Text tone="muted">,</Text>
          <Field {...props} field={f('date')} className="is-short" />
        </span>
        <Text variant="caption" tone="muted" className="bd-cv-date">{doc.fields?.date ? (doc.fields.place || '…') + ', ' + longVietnameseDate(doc.fields.date) : 'Prints as: Hà Nội, ngày … tháng … năm …'}</Text>
      </div>
      <span className="bd-cv-to"><Text tone="muted">Kính gửi:</Text><Field {...props} field={f('recipient')} /></span>
    </section>
  )
}

export function CongVanBottom({ doc, template, missing, readOnly }) {
  const f = id => template.fields.find(x => x.id === id)
  const props = { doc, missing, readOnly }
  return (
    <section className="bd-cv bd-cv-sign" aria-label="Công văn signature">
      <div className="bd-cv-col is-start">
        <Text className="bd-cv-fixed is-strong is-italic">Nơi nhận:</Text>
        <Field {...props} field={f('cc')} multiline className="is-small" />
      </div>
      <div className="bd-cv-col">
        <Field {...props} field={f('signerTitle')} className="is-center is-caps is-strong" />
        <span className="bd-cv-signature" aria-hidden="true" />
        <Field {...props} field={f('signer')} className="is-center is-strong" />
      </div>
    </section>
  )
}

// Memo templates print their fields as a label and value grid under the heading.
export function MemoFields({ doc, template, missing, readOnly }) {
  return (
    <dl className="bd-memo" aria-label="Memo details">
      {template.fields.map(field => (
        <div key={field.id} className="bd-memo-row">
          <dt><Text variant="caption" tone="muted">{field.label}</Text></dt>
          <dd><Field doc={doc} field={field} missing={missing} readOnly={readOnly} /></dd>
        </div>
      ))}
    </dl>
  )
}
