interface StepIndicatorProps {
  currentStep: number
  totalSteps: number
  stepLabels: string[]
}

export function StepIndicator({ currentStep, totalSteps, stepLabels }: StepIndicatorProps) {
  return (
    <div className="mb-6" aria-label="Progression de la réservation">
      <p className="mb-3 text-center text-sm font-medium text-primary" aria-live="polite">
        Étape {currentStep} sur {totalSteps}
      </p>
      <ol className="flex items-start gap-1.5 sm:gap-2">
        {stepLabels.map((label, index) => (
          <li key={label} aria-current={index + 1 === currentStep ? "step" : undefined}
            className={`min-w-0 flex-1 border-t-[3px] pt-2 text-center text-xs ${index < currentStep ? "border-primary font-medium" : "border-border text-muted-foreground"}`}>
            <span className="max-sm:sr-only">{label}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
