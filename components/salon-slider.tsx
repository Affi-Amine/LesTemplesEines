"use client"

import { useEffect, useState, type ReactNode } from "react"
import useEmblaCarousel from "embla-carousel-react"
import { ArrowLeft, ArrowRight, Pause, Play } from "lucide-react"

const reducedMotion = "(prefers-reduced-motion: reduce)"
const intervalMs = 6500

export function SalonSlider({ children }: { children: ReactNode }) {
  const [viewport, api] = useEmblaCarousel({
    align: "start",
    loop: true,
    inViewThreshold: 0.55,
    breakpoints: { [reducedMotion]: { duration: 0 } },
  })
  const [index, setIndex] = useState(0)
  const [count, setCount] = useState(0)
  const [auto, setAuto] = useState(false)
  const [visible, setVisible] = useState(false)
  const [hovered, setHovered] = useState(false)
  const playing = auto && visible && !hovered && count > 1

  useEffect(() => {
    const preference = window.matchMedia(reducedMotion)
    const update = () => setAuto(!preference.matches)
    update()
    preference.addEventListener("change", update)
    return () => preference.removeEventListener("change", update)
  }, [])

  useEffect(() => {
    if (!api) return
    const update = () => {
      setCount(api.scrollSnapList().length)
      setIndex(api.selectedScrollSnap())
    }
    const stop = () => setAuto(false)
    const syncLinks = () => {
      const shown = api.slidesInView()
      if (shown.length) api.slideNodes().forEach((node, i) => { node.inert = !shown.includes(i) })
    }
    update()
    syncLinks()
    api.on("select", update).on("reInit", update).on("slidesInView", syncLinks).on("pointerDown", stop)
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.intersectionRatio >= 0.4), { threshold: 0.4 })
    observer.observe(api.rootNode())
    return () => {
      observer.disconnect()
      api.off("select", update).off("reInit", update).off("slidesInView", syncLinks).off("pointerDown", stop)
    }
  }, [api])

  useEffect(() => {
    if (!api || !playing) return
    const timer = window.setInterval(() => {
      if (!document.hidden) api.scrollNext()
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [api, playing])

  const move = (delta: number) => {
    setAuto(false)
    if (delta > 0) api?.scrollNext()
    else api?.scrollPrev()
  }
  return (
    <div role="region" aria-labelledby="salons-title" aria-roledescription="carrousel" tabIndex={-1}
      className="salon-slider"
      onKeyDown={event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
        event.preventDefault()
        if (api?.rootNode().contains(event.target as Node)) event.currentTarget.focus({ preventScroll: true })
        move(event.key === "ArrowRight" ? 1 : -1)
      }}>
      <div ref={viewport} className="salon-viewport" data-ready={Boolean(api)}
        onFocusCapture={() => setAuto(false)}
        onPointerEnter={event => { if (event.pointerType === "mouse") setHovered(true) }}
        onPointerLeave={() => setHovered(false)}>
        {children}
      </div>
      {count > 1 && (
        <div className="salon-controls">
          {count <= 6 && <span className="salon-count" aria-hidden="true">
            {String(index + 1).padStart(2, "0")} / {String(count).padStart(2, "0")}
          </span>}
          <button type="button" className="salon-arrow" aria-label="Salon précédent" onClick={() => move(-1)}>
            <ArrowLeft size={18} />
          </button>
          {count > 6 ? (
            <span className="px-2 text-sm tabular-nums text-primary">{index + 1} / {count}</span>
          ) : <div className="salon-markers">
            {Array.from({ length: count }, (_, i) => (
              <button type="button" key={i} aria-label={`Afficher le salon ${i + 1} sur ${count}`}
                aria-current={index === i ? "true" : undefined}
                onClick={() => { setAuto(false); api?.scrollTo(i) }}><span /></button>
            ))}
          </div>}
          <button type="button" className="salon-arrow" aria-label="Salon suivant" onClick={() => move(1)}>
            <ArrowRight size={18} />
          </button>
          <button type="button" className="salon-play" aria-label={auto ? "Suspendre le défilement" : "Faire défiler les salons"}
            onClick={() => setAuto(value => !value)}>
            {playing && <svg key={index} aria-hidden="true" viewBox="0 0 44 44" className="absolute inset-0 size-full -rotate-90">
              <circle cx="22" cy="22" r="20" fill="none" stroke="currentColor" pathLength="1" strokeDasharray="1" style={{ animationDuration: `${intervalMs}ms` }} />
            </svg>}
            {auto ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <span className="sr-only" aria-live={auto ? "off" : "polite"}>Salon {index + 1} sur {count}</span>
        </div>
      )}
    </div>
  )
}
