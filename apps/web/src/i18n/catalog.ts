import { coreMessages } from "./catalogs/core"

// Area catalogs are merged in here as each screen is localized in follow-up
// chunks. Keep the spread shape so adding one is a one-line change.
export const catalog = {
  zh: { ...coreMessages.zh },
  en: { ...coreMessages.en },
} as const
