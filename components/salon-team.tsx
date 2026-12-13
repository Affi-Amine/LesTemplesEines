import { SalonPhoto } from "@/components/salon-photo"

interface Employee {
  id: string
  first_name: string
  last_name: string | null
  gender?: "male" | "female" | null
  photo_url: string | null
  specialties: string[] | null
}

export function SalonTeam({ employees, serviceNames }: { employees: Employee[]; serviceNames: Record<string, string> }) {
  if (!employees.length) return null

  return (
    <section className="site-width site-section text-center">
      <h2 data-reveal className="site-heading">L’équipe du salon</h2>
      <ul className="mt-9 flex flex-wrap justify-center gap-y-8 md:mt-12">
        {employees.map(person => {
          const name = [person.first_name, person.last_name].filter(Boolean).join(" ").trim()
          return (
            <li data-reveal="portrait" className="flex w-1/2 min-w-0 flex-col items-center px-2 sm:w-1/4 min-[64rem]:w-1/6" key={person.id}>
              <div className="relative flex size-24 items-center justify-center overflow-hidden rounded-full bg-muted sm:size-32">
                {person.photo_url ? (
                  <SalonPhoto src={person.photo_url} alt={name} sizes="128px" className="object-[50%_25%]" />
                ) : (
                  <span className="temples-display text-5xl text-primary" aria-hidden="true">{name[0]}</span>
                )}
              </div>
              <h3 className="mt-4 max-w-full break-words text-base font-medium">{name}</h3>
              {person.gender && <span className="mt-1 text-sm text-muted-foreground">{person.gender === "female" ? "Praticienne" : "Praticien"}</span>}
              {person.specialties?.length ? (
                <p className="mt-2 max-w-full break-words text-pretty text-sm leading-6 text-muted-foreground">
                  {person.specialties.map(specialty => serviceNames[specialty] || specialty).join(" · ")}
                </p>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
