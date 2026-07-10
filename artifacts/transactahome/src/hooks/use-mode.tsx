import { createContext, useContext, useEffect, useState } from "react"
import { useAuth } from "./use-auth"

export type AppMode = "buying" | "selling" | "professional"

const PROFESSIONAL_ROLES = new Set(["transfer_attorney", "bond_attorney", "bond_originator", "admin"])
const STORAGE_KEY = "transactahome_mode"

interface ModeContextType {
  mode: AppMode
  setMode: (m: AppMode) => void
  isProfessional: boolean
  isIndividual: boolean
  hasStoredPreference: boolean
}

const ModeContext = createContext<ModeContextType>({
  mode: "buying",
  setMode: () => {},
  isProfessional: false,
  isIndividual: false,
  hasStoredPreference: false,
})

function resolveInitialMode(userRole?: string): { mode: AppMode; stored: boolean } {
  if (userRole && PROFESSIONAL_ROLES.has(userRole)) {
    return { mode: "professional", stored: true }
  }
  const stored = localStorage.getItem(STORAGE_KEY)
  if (stored === "buying" || stored === "selling") {
    return { mode: stored, stored: true }
  }
  return { mode: "buying", stored: false }
}

export function ModeProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()

  const isProfessional = !!user && PROFESSIONAL_ROLES.has(user.role)
  // Individual = any non-professional logged-in user (includes legacy "buyer"/"seller" roles)
  const isIndividual = !!user && !PROFESSIONAL_ROLES.has(user.role)

  const [mode, setModeState] = useState<AppMode>("buying")
  const [hasStoredPreference, setHasStoredPreference] = useState(false)

  // Re-resolve mode when the user identity changes
  useEffect(() => {
    if (!user) {
      setModeState("buying")
      setHasStoredPreference(false)
      return
    }
    const { mode: resolved, stored } = resolveInitialMode(user.role)
    setModeState(resolved)
    setHasStoredPreference(stored)
  }, [user?.id, user?.role])

  function setMode(m: AppMode) {
    if (isProfessional) return // professional mode is fixed
    localStorage.setItem(STORAGE_KEY, m)
    setModeState(m)
    setHasStoredPreference(true)
  }

  return (
    <ModeContext.Provider value={{ mode, setMode, isProfessional, isIndividual, hasStoredPreference }}>
      {children}
    </ModeContext.Provider>
  )
}

export const useMode = () => useContext(ModeContext)
