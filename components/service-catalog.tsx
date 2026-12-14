"use client"

import { useMemo, useState } from "react"
import { Check, ChevronDown, Minus, Plus } from "lucide-react"
import { groupServices, servicePrice, type ServiceCatalogItem } from "@/lib/services/catalog"
import { cn } from "@/lib/utils"

interface ServiceCatalogProps<T extends ServiceCatalogItem> {
  services: T[]
  selectedServiceIds?: string[]
  selectedServiceId?: string
  onSelectService?: (serviceId: string) => void
  getBadge?: (service: T) => string | null
  compact?: boolean
  showSpecialOffers?: boolean
}

export function ServiceCatalog<T extends ServiceCatalogItem>({
  services, selectedServiceId, selectedServiceIds, onSelectService, getBadge, compact = false, showSpecialOffers = false,
}: ServiceCatalogProps<T>) {
  const groups = useMemo(() => groupServices(services, { showSpecialOffers }), [services, showSpecialOffers])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  if (!groups.length) return <p className="py-6 text-muted-foreground">Aucun soin disponible pour le moment.</p>

  return (
    <div className="service-catalog min-w-0 divide-y rounded-xl border bg-card">
      {groups.map(group => {
        const isOpen = expanded[group.key] ?? (group.special || groups.length === 1)
        const lowestPrice = Math.min(...group.items.map(item => item.price_cents))
        return (
          <section key={group.key} data-special-offer={group.special || undefined}
            className="scroll-mt-24 first:rounded-t-xl last:rounded-b-xl">
            <button type="button" aria-expanded={isOpen}
              onClick={() => setExpanded(current => ({ ...current, [group.key]: !isOpen }))}
              className={cn("flex w-full items-center gap-2 rounded-[inherit] px-4 py-4 text-left hover:bg-muted/50 sm:gap-4 sm:px-6",
                group.special && "bg-primary/5 text-primary")}>
              <span className="min-w-0 flex-1">
                <span className={cn("block font-semibold leading-tight", compact ? "text-base" : "temples-display text-2xl sm:text-3xl")}>
                  {group.label}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {group.items.length} soin{group.items.length > 1 ? "s" : ""}
                </span>
              </span>
              <span className="text-right text-xs text-muted-foreground sm:text-sm">
                {group.items.length > 1 && "Dès "}<span className="font-medium text-primary">{servicePrice(lowestPrice)}</span>
              </span>
              {isOpen ? <Minus size={19} aria-hidden="true" /> : <Plus size={19} aria-hidden="true" />}
            </button>
            {isOpen && (
              <ul className="divide-y border-t">
                {group.items.map(service => {
                  const selected = selectedServiceIds ? selectedServiceIds.includes(service.id) : selectedServiceId === service.id
                  const badge = getBadge?.(service)
                  const description = service.description?.trim()
                  const longDescription = !group.special && description && description.length > 180
                  const content = (
                    <>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-medium leading-snug sm:text-base">{service.name.trim()}</span>
                        {badge && <span className="mt-1 block text-xs font-medium text-primary">{badge}</span>}
                        {description && !longDescription && (
                          <span className="mt-1.5 block whitespace-pre-line break-words text-sm leading-6 text-muted-foreground">
                            {description}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-base font-semibold leading-snug text-primary">{servicePrice(service.price_cents)}</span>
                        <span className="mt-1 block text-xs text-muted-foreground">{service.duration_minutes} min</span>
                      </span>
                    </>
                  )
                  return (
                    <li key={service.id}>
                      {onSelectService ? (
                        <button type="button" onClick={() => onSelectService(service.id)} aria-pressed={selected}
                          className="flex w-full items-start gap-3 p-4 text-left hover:bg-muted/40 aria-pressed:bg-primary/10 sm:px-6">
                          <span className={cn("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-primary/40",
                            selectedServiceIds && "rounded-sm", selected && "bg-primary text-primary-foreground")}>
                            {selected && <Check size={13} aria-hidden="true" />}
                          </span>
                          {content}
                        </button>
                      ) : (
                        <div className="flex items-start gap-4 p-4 sm:px-6 sm:py-5">{content}</div>
                      )}
                      {longDescription && (
                        <details className="group -mt-2 px-4 pb-2 text-sm sm:px-6">
                          <summary className="inline-flex min-h-11 list-none items-center gap-2 font-medium text-primary hover:underline [&::-webkit-details-marker]:hidden">
                            Détail du soin <span className="sr-only">{service.name.trim()}</span>
                            <ChevronDown size={16} aria-hidden="true" className="group-open:rotate-180" />
                          </summary>
                          <p className="whitespace-pre-line break-words pb-3 leading-6 text-muted-foreground">{description}</p>
                        </details>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
