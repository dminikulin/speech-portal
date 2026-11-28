import type { AudioFileItem } from "@/types/AudioFileItem"
import type { SearchMatch } from "@/types/SearchMatch"

interface TranscriptPayload {
  text: string
  summary: string | null
  language: string | null
}

const RAW_BASE_URL =
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  "https://speechportal-func-app.azurewebsites.net"
const cleanBase = RAW_BASE_URL.replace(/\/+$/, "")

export const fetchUploadedFiles = async (
  userId: string
): Promise<AudioFileItem[]> => {
  const query = new URLSearchParams({ userId }).toString()
  const res = await fetch(`${cleanBase}/api/files?${query}`)

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}))
    throw new Error(
      errorData.error ||
        errorData.message ||
        `Failed to load transcript (${res.status})`
    )
  }

  const data = await res.json()

  // Handle case where data is wrapped in { files: [...] }
  if (Array.isArray(data)) {
    return data
  } else if (Array.isArray(data.files)) {
    return data.files
  }

  // If the backend sent an error object with status 200:
  if (data.error) {
    throw new Error(data.error)
  }

  return []
}

export async function deleteAudioFile(
  blobPath: string,
  userId: string
): Promise<void> {
  const query = new URLSearchParams({ userId, blobPath }).toString()
  const res = await fetch(`${cleanBase}/api/files/delete?${query}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ userId, blobPath }),
  })

  if (!res.ok) {
    throw new Error("Failed to delete audio file.")
  }
}

export const fetchTranscript = async (
  blobPath: string,
  userId: string
): Promise<TranscriptPayload | null> => {
  const query = new URLSearchParams({
    userId,
    blobPath,
  }).toString()

  const url = `${cleanBase}/api/transcriptions/get?${query}`
  const res = await fetch(url)

  if (res.status === 202) {
    return null
  }

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}))
    throw new Error(
      errorData.error || `Failed to load transcript (${res.status})`
    )
  }

  const data = await res.json()
  const text = data.text || data.transcriptionText || data.transcript || null
  if (!text) return null

  return {
    text,
    summary: typeof data.summary === "string" ? data.summary : null,
    language: typeof data.language === "string" ? data.language : null,
  }
}

export async function retryTranscription(
  blobPath: string,
  userId: string
): Promise<void> {
  const res = await fetch(`${cleanBase}/api/files/retry`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, blobPath }),
  })

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}))
    throw new Error(errorData.error || "Failed to restart transcription.")
  }
}

export async function searchUserTranscripts(
  userId: string,
  query: string
): Promise<SearchMatch[]> {
  const params = new URLSearchParams({ userId, q: query }).toString()
  const res = await fetch(`${cleanBase}/api/search?${params}`)

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}))
    throw new Error(errorData.error || `Search failed (${res.status})`)
  }

  const data = await res.json()
  return Array.isArray(data.matches) ? data.matches : []
}

export async function translateTranscript(
  text: string,
  targetLang: string
): Promise<{ translatedText: string; detectedLanguage?: string }> {
  const res = await fetch(`${cleanBase}/api/transcriptions/translate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, targetLang }),
  })

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}))
    throw new Error(errorData.error || `Translation failed (${res.status})`)
  }

  return res.json()
}

export async function summarizeTranscript(
  text: string,
  userId?: string,
  blobPath?: string
): Promise<string> {
  const res = await fetch(`${cleanBase}/api/transcriptions/summarize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, userId, blobPath }),
  })

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}))
    throw new Error(errorData.error || `Summarization failed (${res.status})`)
  }

  const data = await res.json()
  return data.summary || ""
}
