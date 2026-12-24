import { Fragment } from 'react'
import { ICON_NAMES, Icon } from '../../components/ui/Icon'

function FileName({ name }: { name: string }) {
  const parts = name.split(/(?<=[-])/)
  return (
    <span className="hd-text-small min-w-0 max-w-full text-center break-words [word-break:normal]">
      {parts.map((part, index) => (
        <Fragment key={`${part}-${index}`}>
          {part}
          {index < parts.length - 1 ? <wbr /> : null}
        </Fragment>
      ))}
    </span>
  )
}

export function IconSection() {
  return (
    <section
      data-section="icons"
      aria-labelledby="icons-heading"
      className="flex flex-col gap-6"
    >
      <h2 id="icons-heading" className="hd-text-title">
        图标和装饰
      </h2>
      <div className="grid grid-cols-4 gap-4">
        {ICON_NAMES.map((name) => (
          <div key={name} className="flex min-w-0 flex-col items-center gap-2">
            <div className="flex aspect-square w-full items-center justify-center overflow-hidden">
              <Icon
                name={name}
                className={
                  name === 'divider' ? 'max-w-full' : 'h-auto max-w-full'
                }
              />
            </div>
            <FileName name={name} />
          </div>
        ))}
      </div>
    </section>
  )
}
