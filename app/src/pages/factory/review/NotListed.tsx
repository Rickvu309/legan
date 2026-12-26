export const NotListed = ({ n = 0 }: { n?: number | undefined }) => (n > 0 ? <p className="fac-rv-packages">And {n.toLocaleString('en-US')} more, not listed here.</p> : null)
