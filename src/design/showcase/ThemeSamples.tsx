import { Fragment, useState } from 'react'
import type { Marker, Paper } from '../../../shared/logic/theme'
import { Button } from '../../components/ui/Button'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { Switch } from '../../components/ui/Switch'

const MARKERS: readonly Marker[] = ['yellow', 'pink', 'blue', 'green']
const MARKER_NAMES: Record<Marker, string> = {
  yellow: '黄',
  pink: '粉',
  blue: '蓝',
  green: '绿',
}
const PAPER_NAMES: Record<Paper, string> = {
  light: '浅色',
  dark: '夜间',
}

function SampleCard({ marker, paper }: { marker: Marker; paper: Paper }) {
  const [selected, setSelected] = useState('a')
  const [checked, setChecked] = useState(true)
  const label = `${MARKER_NAMES[marker]} · ${PAPER_NAMES[paper]}`

  return (
    <div
      className="hd-paper hd-sketch flex min-w-0 flex-col gap-4 p-4"
      data-paper={paper}
      data-marker={marker}
      data-sample={`${marker}-${paper}`}
    >
      <div className="hd-text-headline min-w-0">
        <span className="hd-marker">小日子</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary">主要</Button>
      </div>
      <div className="min-w-0">
        <RadioOptions
          label={`${label} 选项`}
          options={[
            { value: 'a', label: '甲' },
            { value: 'b', label: '乙' },
          ]}
          value={selected}
          onValueChange={setSelected}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          aria-label={`${label} 开关`}
          checked={checked}
          onCheckedChange={setChecked}
        />
      </div>
    </div>
  )
}

export function ThemeSamples() {
  return (
    <section
      data-section="samples"
      aria-labelledby="samples-heading"
      className="flex flex-col gap-6"
    >
      <h2 id="samples-heading" className="hd-text-title">
        组合小样
      </h2>
      <div className="grid grid-cols-2 gap-6">
        {MARKERS.map((marker) => (
          <Fragment key={marker}>
            {(['light', 'dark'] as const).map((paper) => (
              <div key={paper} className="flex min-w-0 flex-col gap-2">
                <span className="hd-text-small text-ink-2">
                  {MARKER_NAMES[marker]} · {PAPER_NAMES[paper]}
                </span>
                <SampleCard marker={marker} paper={paper} />
              </div>
            ))}
          </Fragment>
        ))}
      </div>
    </section>
  )
}
