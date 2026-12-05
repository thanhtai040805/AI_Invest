"use client"
import { useEffect, type ReactNode } from "react"
import { getSocket } from "@/lib/socket"
import { Shell } from "./Shell"
import { WorkspaceGate } from "./workspace-gate"

function WorkspaceSocketLifecycle({ children }: { children: ReactNode }) {
  useEffect(() => {
    const socket = getSocket()
    socket.connect()
    return () => {
      socket.disconnect()
    }
  }, [])
  return children
}

export function WorkspaceShell({ children }: { children: ReactNode }) {
  return (
    <WorkspaceGate>
      <WorkspaceSocketLifecycle>
        <Shell>{children}</Shell>
      </WorkspaceSocketLifecycle>
    </WorkspaceGate>
  )
}
