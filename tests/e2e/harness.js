/* global document, window, URLSearchParams, HTMLElement */
import { createElement, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { BottomSheet } from '/src/components/ui/BottomSheet.tsx'
import { Button } from '/src/components/ui/Button.tsx'
import { EmptyState } from '/src/components/ui/EmptyState.tsx'
import { Checkbox } from '/src/components/ui/Checkbox.tsx'
import { IconButton } from '/src/components/ui/IconButton.tsx'
import { Input } from '/src/components/ui/Input.tsx'
import { List, ListRow } from '/src/components/ui/List.tsx'
import { RadioOptions } from '/src/components/ui/RadioOptions.tsx'
import { Switch } from '/src/components/ui/Switch.tsx'
import { SwipeRow } from '/src/components/ui/SwipeRow.tsx'
import { ToggleOptions } from '/src/components/ui/ToggleOptions.tsx'
import { UndoToast } from '/src/components/ui/UndoToast.tsx'

const params = new URLSearchParams(window.location.search)
const scenario = params.get('case') ?? 'refs'
const root = createRoot(document.getElementById('root'))

function markRef(key) {
  return (node) => {
    if (node) node.dataset.refForwarded = key
  }
}

function declareRefs() {
  window.__refResults = {}
  const keys = [
    'button',
    'icon-button',
    'input',
    'switch',
    'checkbox',
    'radio-options',
    'toggle-options',
  ]
  for (const key of keys) window.__refResults[key] = false
  return keys
}

function RefsScenario() {
  declareRefs()
  const record = (key) => (node) => {
    markRef(key)(node)
    window.__refResults[key] = node instanceof HTMLElement
  }
  return createElement(
    'div',
    { className: 'flex flex-col gap-4 p-4' },
    createElement(Button, { ref: record('button') }, '按钮'),
    createElement(IconButton, {
      icon: 'plus',
      'aria-label': '添加',
      ref: record('icon-button'),
    }),
    createElement(Input, {
      label: '输入',
      ref: record('input'),
    }),
    createElement(Switch, {
      'aria-label': '开关',
      ref: record('switch'),
    }),
    createElement(Checkbox, {
      'aria-label': '复选框',
      ref: record('checkbox'),
    }),
    createElement(RadioOptions, {
      label: '单选',
      options: [
        { value: 'a', label: '甲' },
        { value: 'b', label: '乙' },
      ],
      defaultValue: 'a',
      ref: record('radio-options'),
    }),
    createElement(ToggleOptions, {
      label: '多选',
      options: [
        { value: 'a', label: '甲' },
        { value: 'b', label: '乙' },
      ],
      ref: record('toggle-options'),
    }),
  )
}

function EmptyScenario() {
  window.__emptyClicks = 0
  return createElement(
    'div',
    { className: 'flex flex-col gap-4 p-4' },
    createElement(EmptyState, {
      description: '默认插画的空状态',
      actionLabel: '添加第一个习惯',
      onAction: () => {
        window.__emptyClicks += 1
      },
    }),
    createElement(EmptyState, {
      art: 'star',
      description: '自定义插画的空状态',
      actionLabel: '自定义按钮',
      onAction: () => {},
    }),
  )
}

function ButtonsScenario() {
  window.__counts = { slow: 0, short: 0, long: 0, fail: 0 }
  const wait = (ms) =>
    new Promise((resolve) => {
      window.setTimeout(resolve, ms)
    })
  const count = (key) => () => {
    window.__counts[key] += 1
  }
  return createElement(
    'div',
    { className: 'flex flex-col items-start gap-4 p-4' },
    createElement(
      Button,
      {
        variant: 'primary',
        'data-testid': 'slow',
        onClick: () => {
          count('slow')()
          return wait(1500)
        },
      },
      '保存',
    ),
    createElement(
      Button,
      {
        variant: 'primary',
        'data-testid': 'short',
        loadingLabel: '保存中',
        onClick: () => {
          count('short')()
          return wait(150)
        },
      },
      '保存',
    ),
    createElement(
      Button,
      {
        variant: 'primary',
        'data-testid': 'long',
        onClick: () => {
          count('long')()
          return wait(1500)
        },
      },
      '保存这条内容很长的记录',
    ),
    createElement(
      Button,
      {
        variant: 'primary',
        'data-testid': 'fail',
        onClick: () => {
          count('fail')()
          return new Promise((_, reject) => {
            window.setTimeout(() => reject(new Error('保存失败')), 700)
          })
        },
      },
      '保存',
    ),
  )
}

function ListScenario() {
  window.__rowClicks = 0
  const state = { clicks: 0 }
  const bump = () => {
    state.clicks += 1
    window.__rowClicks = state.clicks
  }
  return createElement(
    BrowserRouter,
    null,
    createElement(
      'div',
      { className: 'p-4' },
      createElement(
        List,
        { title: '列表' },
        createElement(ListRow, {
          title: '内部链接行',
          subtitle: '站内跳转',
          href: '/next',
        }),
        createElement(ListRow, {
          title: '行内开关行',
          subtitle: '点击主区域和开关互不干扰',
          onClick: bump,
          control: createElement(Switch, { 'aria-label': '行内开关' }),
        }),
      ),
    ),
  )
}

function RadioScenario() {
  return createElement(
    'div',
    { className: 'p-4' },
    createElement(
      'div',
      {
        id: 'radio-scroll',
        style: { width: '180px', height: '64px', overflowY: 'auto' },
      },
      createElement(RadioOptions, {
        label: '长单选',
        defaultValue: 'option-0',
        options: Array.from({ length: 12 }, (_, index) => ({
          value: `option-${index}`,
          label: `选项编号 ${index}`,
        })),
      }),
    ),
  )
}

function SwipeScenario() {
  window.__swipe = { contentClicks: 0, edits: 0, deletes: 0 }
  return createElement(
    'div',
    { className: 'p-4' },
    createElement(
      'div',
      { className: 'hd-card hd-card--list' },
      createElement(
        SwipeRow,
        {
          title: '组会',
          onEdit: () => {
            window.__swipe.edits += 1
          },
          onDelete: () => {
            window.__swipe.deletes += 1
          },
        },
        createElement(ListRow, {
          icon: 'clock',
          title: '组会',
          subtitle: '会议室 A',
          onClick: () => {
            window.__swipe.contentClicks += 1
          },
        }),
      ),
    ),
  )
}

function SheetRejectScenario() {
  window.__rejectCount = 0
  return createElement(BottomSheet, {
    open: true,
    onOpenChange: () => {
      window.__rejectCount += 1
    },
    title: '不能关闭的弹窗',
    children: createElement(
      'div',
      { style: { height: '60vh' }, className: 'hd-text-body' },
      '可以拖动的长内容',
    ),
  })
}

function SwipeTabScenario() {
  return createElement(
    'div',
    { style: { padding: '16px' } },
    createElement(
      'button',
      { type: 'button', id: 'before-swipe' },
      '之前的按钮',
    ),
    createElement('div', { style: { height: '1400px' } }),
    createElement(
      'div',
      { id: 'swipe-host' },
      createElement(
        SwipeRow,
        {
          title: '键盘行',
          onEdit: () => {},
          onDelete: () => {},
        },
        createElement(ListRow, {
          title: '键盘行',
          subtitle: '用 Tab 聚焦操作按钮',
        }),
      ),
    ),
    createElement(
      'button',
      { type: 'button', id: 'after-swipe' },
      '之后的按钮',
    ),
  )
}

function ToastScenario() {
  const [toast, setToast] = useState({ open: false, key: 0 })
  const countsRef = useRef(null)
  if (!countsRef.current) {
    countsRef.current = { confirmed: [], undone: 0, dismissed: [] }
    window.__toast = countsRef.current
  }
  const counts = countsRef.current
  return createElement(
    'div',
    { className: 'flex flex-col gap-4 p-4' },
    createElement(
      'button',
      {
        type: 'button',
        id: 'new-toast',
        onClick: () =>
          setToast((prev) => ({ open: true, key: prev.key + 1 })),
      },
      '新的一条',
    ),
    createElement(UndoToast, {
      open: toast.open,
      toastKey: toast.key,
      message: `已删除 ${toast.key}`,
      onUndo: () => {
        counts.undone += 1
      },
      onConfirm: (key) => {
        counts.confirmed.push(key)
      },
      onDismiss: (key) => {
        counts.dismissed.push(key)
        setToast((prev) =>
          prev.key === key ? { ...prev, open: false } : prev,
        )
      },
    }),
  )
}

const scenarios = {
  refs: RefsScenario,
  buttons: ButtonsScenario,
  empty: EmptyScenario,
  list: ListScenario,
  radio: RadioScenario,
  'sheet-reject': SheetRejectScenario,
  swipe: SwipeScenario,
  'swipe-tab': SwipeTabScenario,
  toast: ToastScenario,
}
const Component = scenarios[scenario] ?? RefsScenario
root.render(
  createElement('div', { className: 'hd-paper min-h-dvh' }, createElement(Component)),
)
