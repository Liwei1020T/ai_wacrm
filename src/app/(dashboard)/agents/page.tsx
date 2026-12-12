import { redirect } from 'next/navigation'

// Owner, 12 December 2026: one place for AI settings. Replies and Inbox drafts share the model set there,
// "Try a question" lives in the knowledge base and usage sits under the settings.
export default function AgentsPage() {
  redirect('/academy?tab=settings')
}
