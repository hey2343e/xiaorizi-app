const LEVELS = [
  {
    name: 'display',
    label: '页面大标题',
    size: '34px / 2.125rem',
    className: 'hd-text-display',
  },
  {
    name: 'title',
    label: '页面标题',
    size: '20px / 1.25rem',
    className: 'hd-text-title',
  },
  {
    name: 'headline',
    label: '小节标题',
    size: '17px / 1.0625rem',
    className: 'hd-text-headline',
  },
  {
    name: 'body-strong',
    label: '列表主文字、按钮',
    size: '16px / 1rem',
    className: 'hd-text-strong',
  },
  {
    name: 'body',
    label: '正文段落、聊天、备注',
    size: '16px / 1rem',
    className: 'hd-text-body',
  },
  {
    name: 'label',
    label: '选项按钮、警告条、撤销提示',
    size: '14px / 0.875rem',
    className: 'text-label',
  },
  {
    name: 'date',
    label: '日历日期数字',
    size: '15px / 0.9375rem（行高 17px）',
    className: 'text-date hd-num',
  },
  {
    name: 'sub',
    label: '次要文字、时间、标签',
    size: '13px / 0.8125rem',
    className: 'hd-text-sub',
  },
  {
    name: 'small',
    label: '星期、导航文字、图例',
    size: '12px / 0.75rem',
    className: 'hd-text-small',
  },
  {
    name: 'micro',
    label: '日历格内农历、色条文字',
    size: '10px / 0.625rem（行高 13px）',
    className: 'text-micro hd-num',
  },
] as const

export function TypographySection() {
  return (
    <section
      data-section="typography"
      aria-labelledby="typography-heading"
      className="flex flex-col gap-6"
    >
      <h2 id="typography-heading" className="hd-text-title">
        字号层级
      </h2>
      <div className="flex flex-col gap-6">
        {LEVELS.map((level) => (
          <div key={level.name} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="hd-text-strong">{level.name}</span>
              <span className="hd-text-small">{level.label}</span>
              <span className="hd-text-small hd-num">{level.size}</span>
            </div>
            <div className={`${level.className} min-w-0 break-words`}>
              {level.name === 'display' ? '小日子 2026' : '小日子 2026-12-22 08:30'}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
