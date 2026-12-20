import { apiClient } from "./client"

export type NotificationCategory = "TRADE" | "COMMUNITY" | "BILLING" | "SYSTEM"
export type NotificationFilterCategory = "ALL" | NotificationCategory

export interface NotificationItem {
  id: string
  userId: string
  category: NotificationCategory
  type: string
  title: string
  body: string
  link: string | null
  symbol: string | null
  metadata: Record<string, unknown> | null
  readAt: string | null
  createdAt: string
}

export interface NotificationListResponse {
  items: NotificationItem[]
  unreadCount: number
  categoryCounts: Record<NotificationFilterCategory, number>
  nextCursor: string | null
}

export interface NotificationUnreadSummary {
  unreadCount: number
  categoryCounts: Record<NotificationFilterCategory, number>
}

export const notificationsApi = {
  list: (params?: {
    category?: NotificationFilterCategory
    unreadOnly?: boolean
    limit?: number
    cursor?: string
  }) =>
    apiClient
      .get<NotificationListResponse>("/notifications", { params })
      .then((r) => r.data),

  unreadCount: () =>
    apiClient
      .get<NotificationUnreadSummary>("/notifications/unread-count")
      .then((r) => r.data),

  markRead: (id: string) =>
    apiClient
      .patch<{ success: boolean; id: string; unreadCount: number }>(`/notifications/${encodeURIComponent(id)}/read`)
      .then((r) => r.data),

  markAllRead: (category: NotificationFilterCategory = "ALL") =>
    apiClient
      .post<{ success: boolean; updatedCount: number; unreadCount: number }>("/notifications/read-all", { category })
      .then((r) => r.data),

  remove: (id: string) =>
    apiClient
      .delete<{ success: boolean; id: string; unreadCount: number }>(`/notifications/${encodeURIComponent(id)}`)
      .then((r) => r.data),
}
