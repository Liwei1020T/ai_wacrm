import { getRequestConfig } from 'next-intl/server';

// The UI ships in English only (owner decision 2026-12-15).
export default getRequestConfig(async () => ({
  locale: 'en',
  messages: (await import('../../messages/en.json')).default,
}));
