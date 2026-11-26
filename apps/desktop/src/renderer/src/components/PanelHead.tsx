import type { ReactElement, ReactNode } from 'react'

export default function PanelHead({
  title,
  extra,
}: {
  title: string
  extra?: ReactNode
}): ReactElement {
  return (
    <div className="panel-head">
      <span className="ph-title">{title}</span>
      {extra && <span className="ph-extra">{extra}</span>}
    </div>
  )
}
