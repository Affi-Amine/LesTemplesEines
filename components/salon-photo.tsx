"use client"

import Image from "next/image"
import { useState } from "react"
import { ImageOff } from "lucide-react"
import { cn } from "@/lib/utils"

interface SalonPhotoProps {
  src?: string | null
  alt: string
  sizes: string
  className?: string
  priority?: boolean
}

export function SalonPhoto({ src, alt, sizes, className, priority }: SalonPhotoProps) {
  const [failed, setFailed] = useState<string>()
  if (!src || failed === src) {
    return (
      <div role="img" aria-label="Photo indisponible" className="flex h-full w-full items-center justify-center bg-muted text-muted-foreground">
        <ImageOff size={28} aria-hidden="true" />
      </div>
    )
  }

  const optimized = src.startsWith("/") || src.startsWith("https://beoiluthpspikkwdxgbt.supabase.co/storage/v1/object/public/")
  return (
    <Image
      src={src}
      alt={alt}
      fill
      unoptimized={!optimized}
      sizes={sizes}
      priority={priority}
      draggable={false}
      className={cn("object-cover", className)}
      onError={() => setFailed(src)}
    />
  )
}
