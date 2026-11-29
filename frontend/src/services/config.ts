import type { PortalConfig } from "@/types/PortalConfig"

export const DEFAULT_PORTAL_CONFIG: PortalConfig = {
  maxUploadSizeMB: 50,
  supportedLanguages: ["en", "lt", "de", "pl"],
  enableAiSummary: true,
}

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  "https://speechportal-func-app.azurewebsites.net/api"

let cachedPromise: Promise<PortalConfig> | null = null

export function fetchPortalConfig(): Promise<PortalConfig> {
  if (!cachedPromise) {
    cachedPromise = fetch(`${API_BASE_URL.replace(/\/+$/, "")}/config`)
      .then(async (res) => {
        if (!res.ok) return DEFAULT_PORTAL_CONFIG
        const data = await res.json()
        return {
          maxUploadSizeMB:
            typeof data.maxUploadSizeMB === "number"
              ? data.maxUploadSizeMB
              : DEFAULT_PORTAL_CONFIG.maxUploadSizeMB,
          supportedLanguages: Array.isArray(data.supportedLanguages)
            ? data.supportedLanguages
            : DEFAULT_PORTAL_CONFIG.supportedLanguages,
          enableAiSummary:
            typeof data.enableAiSummary === "boolean"
              ? data.enableAiSummary
              : DEFAULT_PORTAL_CONFIG.enableAiSummary,
        }
      })
      .catch(() => DEFAULT_PORTAL_CONFIG)
  }
  return cachedPromise
}
