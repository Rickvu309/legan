import './kit.css'

export const RecordCrumb = ({ record: { key, title } }: { record: { key: string; title: string } }) => (
  <span className="fac-crumb"><span className="fac-crumb-title" title={title}>{title}</span> <span className="type-id fac-crumb-key">{key}</span></span>
)
