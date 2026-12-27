import { useState } from 'react'
import type { CategoryDto } from './calendarApi.ts'
import { BottomSheet } from '../../components/ui/BottomSheet.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { RadioOptions } from '../../components/ui/RadioOptions.tsx'
import { CategorySheet } from '../categories/CategorySheet.tsx'

function Swatch({ color }: { color: string }) {
  return <span className="hd-swatch" data-cat={color} aria-hidden="true" />
}

export interface CategoryPickSheetProps {
  open: boolean
  categories: readonly CategoryDto[]
  value: string | null
  online: boolean
  onCategorySaved: (category: CategoryDto) => void
  onCategoryStale: () => void
  onClose: () => void
  onConfirm: (categoryId: string) => void
}

export function CategoryPickSheet({
  open,
  categories,
  value,
  online,
  onCategorySaved,
  onCategoryStale,
  onClose,
  onConfirm,
}: CategoryPickSheetProps) {
  const [selected, setSelected] = useState<string | null>(value)
  const [adding, setAdding] = useState(false)

  const closeAdd = (): void => {
    setAdding(false)
  }

  return (
    <>
      <BottomSheet
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title="分类"
        footer={
          <>
            <Button variant="secondary" block onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              block
              onClick={() => {
                if (selected !== null) onConfirm(selected)
              }}
            >
              确定
            </Button>
          </>
        }
      >
        <div className="flex min-w-0 flex-col items-start gap-4">
          <RadioOptions
            label="分类"
            value={selected ?? ''}
            onValueChange={setSelected}
            options={categories.map((category) => ({
              value: category.id,
              label: (
                <>
                  <Swatch color={category.color} />
                  {category.name}
                </>
              ),
            }))}
          />
          <button
            type="button"
            className="hd-chip--add"
            disabled={!online || categories.length === 0}
            onClick={() => setAdding(true)}
          >
            ＋ 新分类
          </button>
        </div>
      </BottomSheet>
      {adding ? (
        <CategorySheet
          categories={categories}
          category={null}
          online={online}
          onSaved={(saved) => {
            onCategorySaved(saved)
            setSelected(saved.id)
          }}
          onClose={closeAdd}
          onStale={onCategoryStale}
        />
      ) : null}
    </>
  )
}
