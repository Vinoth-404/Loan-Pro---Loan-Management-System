import { createContext, useContext } from 'react'

export const DEFAULT_RUNTIME_PREFERENCES = {
  companyName: 'Loan Pro Management',
  companyMobileNumber: '',
  companyEmail: '',
  companyAddress: '',
  currency: 'INR',
  dateFormat: 'DD MMM YYYY',
  financialYear: 'April - March',
}

export const SettingsContext = createContext({
  preferences: DEFAULT_RUNTIME_PREFERENCES,
  refreshPreferences: async () => {},
  applyPreferences: () => {},
})

export function useSettings() {
  return useContext(SettingsContext)
}
