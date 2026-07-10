import { createContext, useContext, useEffect, useState } from "react"
import { useAuth } from "./use-auth"

export type AppMode = "buying" | "selling" | "professional"

const PROFESSIONAL_CAPS = new Set(["transfer_attorney", "bond_attorney", "bond_originator"])
const STORAGE_KEY = "transactahome_mode"

/** Helper: derive the available modes from a capabilities array */
export function modesFromCapabilities(capabilities: string[]): AppMode[] {
  const modes: AppMode[] = ["buying"]
  if (capabilities.includes("seller")) modes.push("selling")
  if (PROFESSIONAL_CAPS.size > 0 && capabilities.some(c => PROFESSIONAL_CAPS.has(c))) modes.push("professional")
  return modes
}

interface ModeContextType {
  mode: AppMode
  setMode: (m: AppMode) => void
  /** The user has at least one professional capability */
  isProfessional: boolean
  /** The user has the seller capability */
  hasSeller: boolean
  /** Convenience: non-professional logged-in user (buyer/seller individual) */
  isIndividual: boolean
  /** Available modes based on capabilities */
  availableModes: AppMode[]
  hasStoredPreference: boolean
}

const ModeContext = createContext<ModeContextType>({
  mode: "buying",
  setMode: () => {},
  isProfessional: false,
  hasSeller: false,
  isIndividual: false,
  availableModes: ["buying"],
  hasStoredPreference: false,
})

function resolveInitialMode(
  capabilities: string[],
): { mode: AppMode; stored: boolean } {
  // Professional-only accounts default to professional mode
  const hasPro = capabilities.some(c => PROFESSIONAL_CAPS.has(c))
  const hasNonPro = capabilities.includes("buyer") || capabilities.includes("seller")
  if (hasPro && !hasNonPro) {
    return { mode: "professional", stored: true }
  }
  // Try stored preference
  const stored = localStorage.getItem(STORAGE_KEY) as AppMode | null
  const available = modesFromCapabilities(capabilities)
  if (stored && available.includes(stored)) {
    return { mode: stored, stored: true }
  }
  return { mode: "buying", stored: false }
}

export function ModeProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()

  const capabilities: string[] = user?.capabilities ?? ["buyer"]
  const isProfessional = capabilities.some(c => PROFESSIONAL_CAPS.has(c))
  const hasSeller = capabilities.includes("seller")
  const isIndividual = !!user && !isProfessional
  const availableModes = user ? modesFromCapabilities(capabilities) : ["buying" as AppMode]

  const [mode, setModeState] = useState<AppMode>("buying")
  const [hasStoredPreference, setHasStoredPreference] = useState(false)

  // Re-resolve whenever user identity or capabilities change
  useEffect(() => {
    if (!user) {
      setModeState("buying")
      setHasStoredPreference(false)
      return
    }
    const { mode: resolved, stored } = resolveInitialMode(capabilities)
    setModeState(resolved)
    setHasStoredPreference(stored)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, JSON.stringify(capabilities)])

  function setMode(m: AppMode) {
    // Only allow switching to modes the user actually has
    if (!availableModes.includes(m)) return
    localStorage.setItem(STORAGE_KEY, m)
    setModeState(m)
    setHasStoredPreference(true)
  }

  return (
    <ModeContext.Provider value={{
      mode,
      setMode,
      isProfessional,
      hasSeller,
      isIndividual,
      availableModes,
      hasStoredPreference,
    }}>
      {children}
    </ModeContext.Provider>
  )
}

export const useMode = () => useContext(ModeContext)
