'use client'

import { Suspense, useEffect, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { EntityPanel } from '@/components/academy/entity-panel'
import { PricingTab, ScheduleTab } from '@/components/academy/catalog-views'
import { KnowledgePanel, SettingsPanel } from '@/components/academy/operations-panels'
import { KnowledgeBasePanel } from '@/components/academy/knowledge-base-panel'
import { AgentRuns } from '@/components/agents/agent-runs'
import { AiUsageCard } from '@/components/agents/ai-usage'
import { ReceptionChecks } from '@/components/agents/reception-checks'
import { useCan } from '@/hooks/use-can'
import { cn } from '@/lib/utils'
import { ENTITIES, type EntityName } from '@/lib/academy/entities'
import { scrollFade } from '@/lib/scroll-fade'
import { AI_TABS } from '@/components/layout/header'

const EXTRA = { knowledge_base: 'Knowledge base', knowledge: 'Notion import', settings: 'AI settings', activity: 'AI activity' }
type Tab = EntityName | keyof typeof EXTRA

const GROUPS: { label: string; tabs: Tab[]; admin?: boolean }[] = [
  { label: 'Catalogue', tabs: ['areas', 'venues', 'class_types', 'pricing_plans'] },
  { label: 'Timetable', tabs: ['schedules', 'class_sessions', 'coaches', 'coach_assignments'] },
  { label: 'Families', tabs: ['students'] },
  { label: 'Knowledge', tabs: ['knowledge_base', 'knowledge'], admin: true },
  { label: 'Operations', tabs: ['settings', 'activity'], admin: true },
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
  const allowed = GROUPS.filter(g => !g.admin || isAdmin)
  const requested = params.get('tab') as Tab | null
  // The URL keeps the section across reloads and back/forward.
  const tab: Tab = requested && allowed.some(g => g.tabs.includes(requested)) ? requested : 'areas'
  // The sidebar's AI Assistant and Academy share this page; each shows only its own sections.
  const ai = AI_TABS.includes(tab)
  const groups = allowed.filter(g => g.tabs.some(t => AI_TABS.includes(t)) === ai)
  const nav = useRef<HTMLElement>(null)
  // On narrow screens the section strip scrolls sideways: keep the current section visible.
  useEffect(() => {
    const strip = nav.current
    const current = strip?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!strip || !current) return
    function reveal() {
      // Measure from the strip itself, clear of the 24px fade on phones.
      if (strip && current && strip.scrollWidth > strip.clientWidth) {
        strip.scrollLeft += current.getBoundingClientRect().left - strip.getBoundingClientRect().left - 24
      }
    }
    reveal()
    window.addEventListener('resize', reveal)
    return () => window.removeEventListener('resize', reveal)
  }, [tab])
  const select = (next: Tab) => router.replace(`/academy?tab=${next}`, { scroll: false })

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:gap-6">
      <nav ref={nav} aria-label={ai ? "AI Assistant sections" : "Academy sections"} onScroll={scrollFade.onScroll}
        className={cn('-mx-1 flex shrink-0 gap-4 overflow-x-auto pb-1 pl-1 pr-6 lg:mx-0 lg:w-44 lg:flex-col lg:gap-3 lg:overflow-visible lg:px-0 lg:[mask-image:none]', scrollFade.className)}>
        {groups.map(group => (
          <div key={group.label} role="group" aria-label={group.label} className="flex shrink-0 items-center gap-1 border-l border-border pl-3 first:border-0 first:pl-0 lg:flex-col lg:items-stretch lg:border-l-0 lg:border-t lg:pl-0 lg:pt-3 lg:first:pt-0">
            {/* These open from elsewhere: Notion import from the knowledge base, the assignment list from the week view. */}
            {group.tabs.filter(key => key !== 'knowledge' && key !== 'coach_assignments').map(key => (
              <button key={key} type="button" onClick={() => select(key)} aria-current={tab === key ? 'page' : undefined}
                className={cn(
                  'min-h-10 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-sm transition-colors lg:min-h-0',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  tab === key
                    ? 'bg-primary-soft font-medium text-foreground lg:shadow-[inset_2px_0_0_var(--primary)]'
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
          : tab === 'settings' ? <SettingsPanel />
          : tab === 'activity' ? <div className="max-w-5xl space-y-4"><AgentRuns /><ReceptionChecks /><AiUsageCard /></div>
          : tab === 'pricing_plans' ? <PricingTab />
          : tab === 'schedules' ? <ScheduleTab />
          : <EntityPanel key={tab} entity={tab} />}
      </div>
    </div>
  )
}
