import Image from "next/image"
import Link from "next/link"

export function SiteBrand() {
  return (
    <Link href="/" aria-label="Les Temples – Accueil" className="inline-flex shrink-0 items-center gap-2.5">
      <Image src="/logo-les-temples.png" width={32} height={55} className="h-11 w-auto sm:h-[50px]" alt="" />
      <span className="flex flex-col items-center gap-1">
        <span className="temples-display text-[1.5rem] font-semibold leading-none tracking-tight sm:text-[1.8rem]">Les Temples</span>
        <span className="pl-1 text-[9px] font-medium uppercase tracking-[.34em] text-primary">Thaïlande</span>
      </span>
    </Link>
  )
}
