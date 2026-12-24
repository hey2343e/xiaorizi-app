import { createContext, useContext } from 'react'

export interface RecoveryCodesContextValue {
  pendingCodes: string[] | null
  showRecoveryCodes: (codes: string[], continueTo?: string) => void
  clearRecoveryCodes: () => void
  continueRecoveryCodes: () => void
}

export const RecoveryCodesContext =
  createContext<RecoveryCodesContextValue | null>(null)

export function useRecoveryCodes(): RecoveryCodesContextValue {
  const context = useContext(RecoveryCodesContext)
  if (!context) throw new Error('useRecoveryCodes 必须在 RecoveryCodesProvider 内使用')
  return context
}
