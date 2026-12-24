export const Head = ({ title, who }: { title: string; who?: string }) => (
  <div className="fac-rv-head is-said">
    <h2 className="type-section">{title}</h2>
    {who && <p className="fac-rv-who">{who}</p>}
  </div>
)
