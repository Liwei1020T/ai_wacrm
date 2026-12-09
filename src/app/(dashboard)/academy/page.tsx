'use client'

import { Suspense, useEffect, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { EntityPanel } from '@/components/academy/entity-panel'
import { ConnectionsPanel, KnowledgePanel, SettingsPanel } from '@/components/academy/operations-panels'
import { KnowledgeBasePanel } from '@/components/academy/knowledge-base-panel'
import { useCan } from '@/hooks/use-can'
import { cn } from '@/lib/utils'
import { ENTITIES, type EntityName } from '@/lib/academy/entities'

const EXTRA = { knowledge_base: 'Knowledge base', knowledge: 'Notion import', connections: 'WAHA connections', settings: 'AI settings' }
type Tab = EntityName | keyof typeof EXTRA

const GROUPS: { label: string; tabs: Tab[]; admin?: boolean }[] = [
  { label: 'Catalogue', tabs: ['areas', 'venues', 'class_types', 'pricing_plans'] },
  { label: 'Timetable', tabs: ['schedules', 'class_sessions', 'coaches', 'coach_assignments'] },
  { label: 'Families', tabs: ['students'] },
  { label: 'Knowledge', tabs: ['knowledge_base', 'knowledge'], admin: true },
  { label: 'Operations', tabs: ['connections', 'settings'], admin: true },
]
const labelOf = (tab: Tab) => tab in EXTRA ? EXTRA[tab as keyof typeof EXTRA] : ENTITIES[tab as EntityName].label

// useSearchParams needs a Suspense boundary for the production build.
export default function AcademyPage() {
  return <Suspense fallback={null}><Academy /></Suspense>
}

function Academy() {
  const router = useRouter()
  const params = useSearchParams()
  const isAdmin = useCan('edit-settings')
  const groups = GROUPS.filter(g => !g.admin || isAdmin)
  const requested = params.get('tab') as Tab | null
  // The URL keeps the section across reloads and back/forward.
  const tab: Tab = requested && groups.some(g => g.tabs.includes(requested)) ? requested : 'areas'
  const nav = useRef<HTMLElement>(null)
  // On narrow screens the section strip scrolls sideways: keep the current section visible.
  useEffect(() => {
    const current = nav.current?.querySelector<HTMLElement>('[aria-current="page"]')
    if (nav.current && current) nav.current.scrollLeft = current.offsetLeft - 16
  }, [tab])
  const select = (next: Tab) => router.replace(`/academy?tab=${next}`, { scroll: false })

  return (
    <div className="flex flex-col gap-4 md:flex-row md:gap-6">
      <nav ref={nav} aria-label="Academy sections"
        className="-mx-1 flex shrink-0 gap-4 overflow-x-auto px-1 pb-1 md:mx-0 md:w-44 md:flex-col md:gap-3 md:overflow-visible md:px-0">
        {groups.map(group => (
          <div key={group.label} role="group" aria-label={group.label} className="flex shrink-0 items-center gap-1 border-l border-border pl-3 first:border-0 first:pl-0 md:flex-col md:items-stretch md:border-l-0 md:border-t md:pl-0 md:pt-3 md:first:pt-0">
            {group.tabs.map(key => (
              <button key={key} type="button" onClick={() => select(key)} aria-current={tab === key ? 'page' : undefined}
                className={cn(
                  'min-h-10 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-sm transition-colors md:min-h-0',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  tab === key
                    ? 'bg-primary-soft font-medium text-foreground md:shadow-[inset_2px_0_0_var(--primary)]'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}>
                {labelOf(key)}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="min-w-0 flex-1 space-y-3">
        {tab === 'knowledge_base' ? <KnowledgeBasePanel />
          : tab === 'knowledge' ? <KnowledgePanel />
          : tab === 'connections' ? <ConnectionsPanel />
          : tab === 'settings' ? <SettingsPanel />
          : <EntityPanel key={tab} entity={tab} />}
      </div>
    </div>
  )
}
