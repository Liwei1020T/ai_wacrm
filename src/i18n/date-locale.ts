import { enUS } from 'date-fns/locale';
import type { Locale } from 'date-fns';

/** date-fns labels for the app catalogue. The UI ships in English only (owner decision 2026-12-15). */
export function getDateLocale(_locale: string): Locale {
  return enUS;
}
