import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useLocation } from 'react-router'
import { resolvePaper } from '../../shared/logic/theme'
import type { Base, Marker } from '../../shared/logic/theme'
import { BottomSheet } from '../components/ui/BottomSheet'
import { Button } from '../components/ui/Button'
import { DateField } from '../components/ui/DateField'
import { Input } from '../components/ui/Input'
import { TimeField } from '../components/ui/TimeField'
import { todayShanghai } from '../../shared/logic/dateTime'
import type { CustomDate } from '../../shared/logic/dateTime'
import type { StrikeKind } from './assets/strike'
import type { PagerKind } from './assets/monthPager'
import {
  cancelFlowerTransition,
  playFlowerTransition,
  preloadFlowers,
} from './assets/flowers/flowerTransition'
import flowersPink from './assets/flowers/flowers-pink.webp'
import flowersYellow from './assets/flowers/flowers-yellow.webp'
import { PaletteSection } from './showcase/PaletteSection'
import { SheetSection } from './showcase/SheetSection'
import { CalendarSection } from './showcase/CalendarSection'
import { ComponentsSection } from './showcase/ComponentsSection'
import { FlowerSection } from './showcase/FlowerSection'
import { ExamplesSection } from './showcase/ExamplesSection'
import { FeedbackSection } from './showcase/FeedbackSection'
import { IconSection } from './showcase/IconSection'
import { PeriodLogSection } from './showcase/PeriodLogSection'
import { ThemeSamples } from './showcase/ThemeSamples'
import { ThemeSwitcher } from './showcase/ThemeSwitcher'
import { TypographySection } from './showcase/TypographySection'
import { usePrefs } from '../modules/prefs/prefs-context'
import {
  applyPreviewTheme,
  getSystemDark,
  resolvePreviewTheme,
  restoreStoredTheme,
  setFlowerMode,
} from './themes'
import type { PreviewTheme } from './themes'

export function DesignPage() {
  const location = useLocation()
  const { theme: userTheme } = usePrefs()
  const userThemeRef = useRef(userTheme)
  userThemeRef.current = userTheme
  const manualPreviewRef = useRef(false)
  const lastUserThemeRef = useRef(userTheme)
  const [systemDark, setSystemDark] = useState<boolean>(getSystemDark)
  const [preview, setPreview] = useState<PreviewTheme>(() =>
    resolvePreviewTheme(location.search, userTheme),
  )
  const [sheetOpen, setSheetOpen] = useState(false)
  const [customTimes, setCustomTimes] = useState<string[]>([])
  const [customDates, setCustomDates] = useState<CustomDate[]>([])
  const [pagerKind, setPagerKind] = useState<PagerKind>('turn')
  const [strikeKind, setStrikeKind] = useState<StrikeKind>('pen')
  const [sheetDate, setSheetDate] = useState(() => todayShanghai(Date.now()))
  const [sheetTime, setSheetTime] = useState('10:30')
  const [flowerMode, setFlowerModeState] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const mainRef = useRef<HTMLElement>(null)
  const flowerModeRef = useRef(false)
  const transitionRunRef = useRef(0)
  const savedTransitionsRef = useRef<
    Array<{ element: HTMLElement; value: string; priority: string }> | null
  >(null)

  const restoreTransitions = (): void => {
    const saved = savedTransitionsRef.current
    if (!saved) return
    savedTransitionsRef.current = null
    for (const { element, value, priority } of saved) {
      if (value) {
        element.style.setProperty('transition', value, priority)
      } else {
        element.style.removeProperty('transition')
      }
    }
  }

  const disableTransitionsForSwitch = (): void => {
    restoreTransitions()
    const elements = [mainRef.current, document.body].filter(
      (element): element is HTMLElement => element !== null,
    )
    savedTransitionsRef.current = elements.map((element) => ({
      element,
      value: element.style.getPropertyValue('transition'),
      priority: element.style.getPropertyPriority('transition'),
    }))
    for (const element of elements) {
      element.style.setProperty('transition', 'none', 'important')
    }
  }

  useLayoutEffect(() => {
    preloadFlowers({ pink: flowersPink, yellow: flowersYellow })
    return () => {
      cancelFlowerTransition()
      transitionRunRef.current += 1
      restoreTransitions()
    }
  }, [])

  useLayoutEffect(() => {
    manualPreviewRef.current = false
    setPreview(resolvePreviewTheme(location.search, userThemeRef.current))
  }, [location.search])

  useLayoutEffect(() => {
    if (lastUserThemeRef.current === userTheme) return
    lastUserThemeRef.current = userTheme
    if (manualPreviewRef.current) return
    setPreview(resolvePreviewTheme(location.search, userTheme))
  }, [userTheme, location.search])

  useLayoutEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (): void => {
      setSystemDark(media.matches)
    }
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onChange)
    } else if (typeof media.addListener === 'function') {
      media.addListener(onChange)
    }
    return () => {
      if (typeof media.removeEventListener === 'function') {
        media.removeEventListener('change', onChange)
      } else if (typeof media.removeListener === 'function') {
        media.removeListener(onChange)
      }
    }
  }, [])

  useLayoutEffect(() => {
    applyPreviewTheme(preview, systemDark)
    setFlowerMode(flowerMode)
    if (flowerMode) {
      document.body.style.backgroundColor = 'var(--flower-paper)'
    } else {
      document.body.style.removeProperty('background-color')
    }
  }, [preview, systemDark, flowerMode])

  useLayoutEffect(() => {
    return () => {
      restoreStoredTheme()
      setFlowerMode(false)
      document.body.style.removeProperty('background-color')
    }
  }, [])

  const handleFlowerModeChange = (active: boolean): void => {
    if (active === flowerModeRef.current) return
    const main = mainRef.current
    if (!main) return
    const run = transitionRunRef.current + 1
    transitionRunRef.current = run
    disableTransitionsForSwitch()
    void playFlowerTransition({
      toFlower: active,
      layers: [main],
      onSwitch: () => {
        flushSync(() => {
          flowerModeRef.current = active
          setFlowerModeState(active)
          setAnnouncement(active ? '已切换到花期模式' : '已回到普通日历')
        })
      },
    })
      .catch(() => undefined)
      .finally(() => {
        if (transitionRunRef.current === run) restoreTransitions()
      })
  }

  const paper = resolvePaper(preview.base, systemDark)
  const pickerTheme = {
    paper,
    marker: preview.marker,
    mode: flowerMode ? 'flower' : undefined,
  }

  return (
    <main
      ref={mainRef}
      className="hd-paper min-h-dvh"
      data-mode={flowerMode ? 'flower' : undefined}
    >
      <div
        className="sr-only"
        aria-live="polite"
        aria-atomic="true"
      >
        {announcement}
      </div>
      <div className="mx-auto w-full max-w-[480px]">
        <ThemeSwitcher
          marker={preview.marker}
          base={preview.base}
          flowerMode={flowerMode}
          onMarkerChange={(marker: Marker) => {
            manualPreviewRef.current = true
            setPreview((prev) => ({ ...prev, marker }))
          }}
          onBaseChange={(base: Base) => {
            manualPreviewRef.current = true
            setPreview((prev) => ({ ...prev, base }))
          }}
          onFlowerModeChange={handleFlowerModeChange}
        />
        <div className="flex flex-col gap-10 px-5 pt-4 pb-[calc(24px+env(safe-area-inset-bottom))]">
          <ThemeSamples />
          <PaletteSection paper={paper} />
          <TypographySection />
          <IconSection />
          <ComponentsSection
            flowerMode={flowerMode}
            pickerTheme={pickerTheme}
            customTimes={customTimes}
            onCustomTimesChange={setCustomTimes}
            customDates={customDates}
            onCustomDatesChange={setCustomDates}
            pagerKind={pagerKind}
            onPagerKindChange={setPagerKind}
          />
          <ExamplesSection
            flowerMode={flowerMode}
            strikeKind={strikeKind}
            onStrikeKindChange={setStrikeKind}
          />
          <CalendarSection
            pagerKind={pagerKind}
            strikeKind={strikeKind}
          />
          <FeedbackSection />
          <SheetSection onOpenSheet={() => setSheetOpen(true)} />
          <FlowerSection
            flowerMode={flowerMode}
            onFlowerModeChange={handleFlowerModeChange}
          />
          <PeriodLogSection />
        </div>
      </div>
      <BottomSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title="编辑记录"
        theme={pickerTheme}
        footer={
          <>
            <Button
              variant="secondary"
              block
              onClick={() => setSheetOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              block
              onClick={() => setSheetOpen(false)}
            >
              确定
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Input
            label="记录标题"
            placeholder="例如：买牛奶"
            note="键盘弹出时输入框不会被挡住"
          />
          <DateField
            label="弹窗里的日期"
            value={sheetDate}
            onValueChange={setSheetDate}
            customDates={customDates}
            onCustomDatesChange={setCustomDates}
            pagerKind={pagerKind}
            theme={pickerTheme}
          />
          <TimeField
            label="弹窗里的时间"
            value={sheetTime}
            onValueChange={setSheetTime}
            customTimes={customTimes}
            onCustomTimesChange={setCustomTimes}
            theme={pickerTheme}
          />
          <div className="hd-field">
            <label className="hd-field__label" htmlFor="sheet-long-note">
              长备注
            </label>
            <textarea
              id="sheet-long-note"
              className="hd-input"
              rows={8}
              defaultValue={Array.from(
                { length: 20 },
                (_, index) => `第 ${index + 1} 行备注，用来测试输入框内部滚动。`,
              ).join('\n')}
            />
          </div>
          <div className="flex flex-col gap-2">
            {Array.from({ length: 24 }, (_, index) => (
              <p key={index} className="hd-text-body">
                这是用来测试弹窗内容超高时内部滚动的说明文字（第 {index + 1} 段）。内容超过弹窗高度后只在弹窗内部滚动，背后的页面保持不动。
              </p>
            ))}
          </div>
          <Input
            label="靠下的备注"
            placeholder="靠近弹窗底部"
            note="键盘弹出时会滚动到可见位置"
          />
        </div>
      </BottomSheet>
    </main>
  )
}
