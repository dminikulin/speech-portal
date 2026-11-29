import { useEffect, useState } from "react"
import {
  DEFAULT_PORTAL_CONFIG,
  fetchPortalConfig,
} from "@/services/config"
import type { PortalConfig } from "@/types/PortalConfig"

export function usePortalConfig() {
  const [config, setConfig] = useState<PortalConfig>(DEFAULT_PORTAL_CONFIG)

  useEffect(() => {
    let active = true
    fetchPortalConfig().then((loaded) => {
      if (active) setConfig(loaded)
    })
    return () => {
      active = false
    }
  }, [])

  return config
}
