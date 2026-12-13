"use client"

import { useEffect, useRef, useState } from "react"
import useEmblaCarousel from "embla-carousel-react"
import { ChevronLeft, ChevronRight, Maximize2, X } from "lucide-react"
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { SalonPhoto } from "@/components/salon-photo"

interface GalleryProps {
  images: string[]
  alt: string
}

function Gallery({ images, alt, expanded, initialIndex, onSelect }: GalleryProps & {
  expanded?: boolean
  initialIndex: number
  onSelect: (index: number) => void
}) {
  const [selected, setSelected] = useState(initialIndex)
  const [viewport, api] = useEmblaCarousel({
    startIndex: initialIndex,
    loop: images.length > 1,
    breakpoints: { "(prefers-reduced-motion: reduce)": { duration: 0 } },
  })
  const strip = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!api) return
    const update = () => {
      const index = api.selectedScrollSnap()
      setSelected(index)
      onSelect(index)
    }
    api.on("select", update)
    api.on("reInit", update)
    return () => {
      api.off("select", update)
      api.off("reInit", update)
    }
  }, [api, onSelect])

  useEffect(() => {
    const row = strip.current
    const thumb = row?.children[selected] as HTMLElement | undefined
    if (!row || !thumb) return
    const slot = thumb.offsetWidth + 4
    const visibleCount = Math.round(row.clientWidth / slot)
    row.scrollLeft = Math.max(0, selected - Math.floor(visibleCount / 2)) * slot
  }, [selected])

  const arrowClass = "flex size-11 shrink-0 items-center justify-center rounded-full border border-current/25 hover:border-current"
  return (
    <div role="region" aria-label={`Photos du salon ${alt}`} aria-roledescription="carrousel" className="min-w-0"
      onKeyDown={event => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault()
          if (event.key === "ArrowLeft") api?.scrollPrev()
          else api?.scrollNext()
        }
      }}>
      {expanded && (
        <div className="mb-2 flex items-center justify-between gap-4">
          <DialogTitle className="temples-display truncate text-2xl">{alt}</DialogTitle>
          <DialogClose aria-label="Fermer la galerie" className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center">
            <X size={24} />
          </DialogClose>
        </div>
      )}
      <div className={expanded ? "relative h-[calc(100dvh-9.5rem)] sm:h-[calc(100dvh-10.5rem)]" : "relative aspect-[4/3] overflow-hidden rounded-xl bg-muted sm:aspect-[1.5] min-[60rem]:aspect-[4/3]"}>
        <div ref={viewport} className="h-full overflow-hidden">
          <div className="flex h-full touch-pan-y touch-pinch-zoom">
            {images.map((src, index) => (
              <div key={src} className="relative min-w-0 flex-[0_0_100%]" aria-hidden={selected !== index}>
                <SalonPhoto src={src} alt={`${alt}, photo ${index + 1} sur ${images.length}`}
                  sizes={expanded ? "100vw" : "(min-width: 1440px) 735px, (min-width: 960px) 53vw, 95vw"}
                  className={expanded ? "object-contain" : undefined} priority={index === initialIndex} />
              </div>
            ))}
          </div>
        </div>
        {!expanded && (
          <DialogTrigger aria-label="Agrandir la photo"
            className="absolute bottom-3 right-3 inline-flex size-11 cursor-zoom-in items-center justify-center rounded-full bg-black/65 text-white hover:bg-black/90">
            <Maximize2 size={19} aria-hidden="true" />
          </DialogTrigger>
        )}
      </div>
      {images.length > 1 && (
        <div className="mt-3 flex items-center justify-center gap-2 sm:gap-3">
          <button type="button" className={arrowClass} onClick={() => api?.scrollPrev()} aria-label="Photo précédente">
            <ChevronLeft size={21} />
          </button>
          <div ref={strip} className="gallery-strip relative flex min-w-0 snap-x snap-mandatory gap-1 overflow-x-auto py-1 [scrollbar-width:none]">
            {images.map((src, index) => (
              <button key={src} type="button" aria-label={`Voir la photo ${index + 1}`} aria-pressed={selected === index}
                onClick={() => api?.scrollTo(index)}
                className="relative size-11 shrink-0 snap-start rounded-md border-2 border-transparent p-0.5 opacity-75 hover:opacity-100 focus-visible:outline-offset-[-2px] aria-pressed:border-primary aria-pressed:opacity-100">
                <span className="relative block h-full w-full overflow-hidden rounded-sm">
                  <SalonPhoto src={src} alt="" sizes="52px" />
                </span>
              </button>
            ))}
          </div>
          <span className="w-10 shrink-0 whitespace-nowrap text-center text-xs tabular-nums" aria-live="polite" aria-atomic="true">
            {selected + 1}/{images.length}
          </span>
          <button type="button" className={arrowClass} onClick={() => api?.scrollNext()} aria-label="Photo suivante">
            <ChevronRight size={21} />
          </button>
        </div>
      )}
    </div>
  )
}

export function SalonCarousel({ images, alt }: GalleryProps) {
  const [selected, setSelected] = useState(0)
  const [start, setStart] = useState(0)

  if (!images.length) {
    return <div className="aspect-[4/3] overflow-hidden rounded-xl"><SalonPhoto alt={alt} sizes="50vw" /></div>
  }

  return (
    <Dialog onOpenChange={() => setStart(selected)}>
      <Gallery images={images} alt={alt} initialIndex={start} onSelect={setSelected} />
      <DialogContent showCloseButton={false} aria-describedby={undefined}
        className="temples-dark inset-0 flex h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-2 overflow-hidden rounded-none border-none p-3 sm:max-w-none sm:p-5">
        <Gallery expanded images={images} alt={alt} initialIndex={start} onSelect={setSelected} />
      </DialogContent>
    </Dialog>
  )
}
