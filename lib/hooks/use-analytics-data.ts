"use client"

import { useQuery } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"

export interface AnalyticsData {
  period: {
    start: string
    end: string
    start_date: string
    end_date: string
  }
  kpis: {
    /** Confirmed, in progress or completed bookings: no blocks, cancellations or no-shows. */
    total_appointments: number
    total_prestations: number
    duo_appointments: number
    total_clients: number
    new_clients: number
    returning_clients: number
    /** Money received (card, cash, online, Treatwell...). Gift cards, packs and stamps are excluded: they were paid when sold. */
    total_revenue_cents: number
    voucher_cents: number
    prestation_value_cents: number
    average_booking_cents: number
    cancelled_appointments: number
    no_show_appointments: number
    pending_bookings: number
  }
  daily: Array<{ date: string; revenue_cents: number; bookings: number }>
  upcoming_appointments: Array<{
    id: string
    start_time: string
    end_time: string
    status: string
    client: { first_name: string; last_name: string; phone: string }
    service: { name: string; duration_minutes: number; price_cents: number }
    staff: { first_name: string; last_name: string }
    salon: { name: string; city: string }
  }>
  popular_services: Array<{
    service_id: string
    service_name: string
    booking_count: number
    revenue_cents: number
  }>
  payment_methods: Array<{
    method: string
    count: number
    revenue_cents: number
    percentage: number
  }>
}

export interface AnalyticsFilters {
  startDate?: string
  endDate?: string
  startHour?: string
  endHour?: string
  salonId?: string
  staffId?: string
  paymentMethod?: string
}

export function useAnalyticsData(filters: AnalyticsFilters = {}) {
  return useQuery({
    queryKey: ["analytics", "dashboard", filters],
    queryFn: async (): Promise<AnalyticsData> => {
      const params = new URLSearchParams()
      
      if (filters.startDate) params.append("start_date", filters.startDate)
      if (filters.endDate) params.append("end_date", filters.endDate)
      if (filters.startHour) params.append("start_hour", filters.startHour)
      if (filters.endHour) params.append("end_hour", filters.endHour)
      if (filters.salonId) params.append("salon_id", filters.salonId)
      if (filters.staffId) params.append("staff_id", filters.staffId)
      if (filters.paymentMethod) params.append("payment_method", filters.paymentMethod)

      const response = await fetch(`/api/analytics/dashboard?${params.toString()}`)
      
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        throw new Error(body?.error || "Failed to fetch analytics data")
      }

      return response.json()
    },
    staleTime: 5 * 60 * 1000, // 5 minutes
    refetchOnWindowFocus: false,
  })
}

export function useSalons() {
  return useQuery({
    queryKey: ["salons"],
    queryFn: async () => {
      // Use no-store or timestamp to prevent caching old data
      const response = await fetch(`/api/salons?t=${new Date().getTime()}`)
      
      if (!response.ok) {
        throw new Error("Failed to fetch salons")
      }

      const data = await response.json()
      return data || []
    },
    staleTime: 0, // Disable stale time to always fetch fresh data
    gcTime: 0, // Disable garbage collection time
  })
}

export function useStaff() {
  return useQuery({
    queryKey: ["staff"],
    queryFn: async () => {
      const response = await fetch("/api/staff")
      
      if (!response.ok) {
        throw new Error("Failed to fetch staff")
      }

      const data = await response.json()
      return data || []
    },
    staleTime: 10 * 60 * 1000, // 10 minutes
  })
}