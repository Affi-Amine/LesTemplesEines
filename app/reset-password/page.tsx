import { Suspense } from "react"
import ResetPasswordClientPage from "./reset-password-client-page"

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<main className="temples-site" />}>
      <ResetPasswordClientPage />
    </Suspense>
  )
}
