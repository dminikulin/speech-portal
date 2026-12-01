import {
  Check,
  Copy,
  Download,
  EllipsisVertical,
  FileText,
  Loader2,
} from "lucide-react"
import jsPDF from "jspdf"
import { Button } from "./ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog"
import { Empty, EmptyContent, EmptyTitle } from "./ui/empty"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./ui/tooltip"
import { useCallback, useEffect, useState, useRef, useMemo } from "react"
import { cn } from "cn"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu"
import type { AudioFileItem } from "@/types/AudioFileItem"
import {
  fetchTranscript,
  retryTranscription,
  summarizeTranscript,
  translateTranscript,
} from "@/services/files"
import { useAuth } from "@/hooks/useAuth"
import { Input } from "./ui/input"
import { Field } from "./ui/field"
import { ButtonGroup } from "./ui/button-group"
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs"
import { toast } from "./ui/toast"
import { usePortalConfig } from "@/hooks/usePortalConfig"
import { getSignalRConnection } from "@/services/signalR"

interface TranscribedTextProps {
  file: AudioFileItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess?: () => void
}

export default function TranscribedText({
  file,
  open,
  onOpenChange,
  onSuccess,
}: TranscribedTextProps) {
  const { user } = useAuth()
  const [transcriptionText, setTranscriptionText] = useState<string | null>(
    null
  )
  const [status, setStatus] = useState<
    "Idle" | "Running" | "Succeeded" | "Failed"
  >("Idle")
  const [copied, setCopied] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const isRedoingRef = useRef(false)

  const [searchQuery, setSearchQuery] = useState("")
  const [activeMatchIndex, setActiveMatchIndex] = useState(0)
  const matchRefs = useRef<(HTMLElement | null)[]>([])

  const [isSummaryShown, setIsSummaryShown] = useState(false)
  const [summaryText, setSummaryText] = useState<string | null>(null)
  const [isSummarizing, setIsSummarizing] = useState(false)
  const [translatedText, setTranslatedText] = useState<string | null>(null)
  const [translatedSummary, setTranslatedSummary] = useState<string | null>(
    null
  )
  const [targetLangLabel, setTargetLangLabel] = useState<string | null>(null)
  const [isTranslating, setIsTranslating] = useState(false)
  const [sourceLanguage, setSourceLanguage] = useState<string | null>(null)

  const { supportedLanguages, enableAiSummary } = usePortalConfig()

  const TRANSLATE_LANGUAGES = [
    { code: "en", label: "English" },
    { code: "lt", label: "Lithuanian" },
    { code: "de", label: "German" },
    { code: "pl", label: "Polish" },
  ]

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!open || !file?.blobPath) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSearchQuery("")
      setActiveMatchIndex(0)
      setIsSummaryShown(false)
      setSummaryText(null)
      setIsSummarizing(false)
      setTranslatedText(null)
      setTranslatedSummary(null)
      setTargetLangLabel(null)
      setIsTranslating(false)
      setSourceLanguage(null)
    }
  }, [open, file?.blobPath])

  const activeTranscript = translatedText ?? transcriptionText
  const activeSummary = translatedSummary ?? summaryText
  const activeText =
    enableAiSummary && isSummaryShown ? activeSummary : activeTranscript

  const trimmedQuery = searchQuery.trim()

  const textSegments = (() => {
    if (!activeText || !trimmedQuery) return null
    const escaped = trimmedQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const regex = new RegExp(`(${escaped})`, "gi")
    return activeText.split(regex)
  })()

  const totalMatches = textSegments ? Math.floor(textSegments.length / 2) : 0

  useEffect(() => {
    if (totalMatches === 0) return
    const el = matchRefs.current[activeMatchIndex]
    el?.scrollIntoView({ behavior: "smooth", block: "center" })
  }, [activeMatchIndex, totalMatches])

  const handleNextMatch = () => {
    if (totalMatches === 0) return
    setActiveMatchIndex((prev) => (prev + 1) % totalMatches)
  }

  const handlePrevMatch = () => {
    if (totalMatches === 0) return
    setActiveMatchIndex((prev) => (prev - 1 + totalMatches) % totalMatches)
  }

  // Polling helper while Running
  const startPollingForCompletion = useCallback(
    (blobPath: string, userId: string) => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current)

      pollTimerRef.current = setInterval(async () => {
        try {
          const result = await fetchTranscript(blobPath, userId)
          if (result) {
            isRedoingRef.current = false
            setTranscriptionText(result.text)
            setSourceLanguage(result.language)
            setSummaryText(result.summary)
            setStatus("Succeeded")
            onSuccess?.()
            if (pollTimerRef.current) clearInterval(pollTimerRef.current)
          }
        } catch {
          // Continue polling until timeout or success.
        }
      }, 5000)
    },
    [onSuccess]
  )

  useEffect(() => {
    if (!open || !user?.id || !file?.blobPath) {
      isRedoingRef.current = false
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current)
        pollTimerRef.current = null
      }
      // Reset dialog state when it closes or loses its selected file.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTranscriptionText(null)
      setLoading(false)
      setStatus("Idle")
      setErrorMsg(null)
      return
    }

    let isMounted = true
    const blobPath = file.blobPath
    const userId = user.id

    const loadTranscript = async () => {
      if (!isRedoingRef.current) {
        setLoading(true)
        setTranscriptionText(null)
        setStatus("Idle")
        setErrorMsg(null)
      }
      try {
        const result = await fetchTranscript(blobPath, userId)
        if (!isMounted) return

        if (result) {
          setTranscriptionText(result.text)
          setSourceLanguage(result.language)
          setSummaryText(result.summary)
          setStatus("Succeeded")
        } else {
          setTranscriptionText(null)
          if (file.status === "Transcribing") {
            setStatus("Running")
            startPollingForCompletion(blobPath, userId)
          } else if (file.status === "Failed") {
            setStatus("Failed")
            setErrorMsg("Automatic transcription could not be started.")
          } else {
            setStatus("Failed")
            setErrorMsg("No active transcription job was found.")
          }
        }
      } catch (err) {
        if (!isMounted) return
        if (isRedoingRef.current || file.status === "Transcribing") {
          setStatus("Running")
          startPollingForCompletion(blobPath, userId)
        } else {
          setStatus("Failed")
          setErrorMsg(
            err instanceof Error ? err.message : "Failed to load transcript"
          )
        }
      } finally {
        if (isMounted) setLoading(false)
      }
    }

    loadTranscript()
    return () => {
      isMounted = false
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current)
        pollTimerRef.current = null
      }
    }
  }, [open, user?.id, file?.blobPath, file?.status, startPollingForCompletion])

  useEffect(() => {
    if (!open || !user?.id || !file?.blobPath) return

    let activeConn: Awaited<ReturnType<typeof getSignalRConnection>> | null =
      null
    const currentBlobPath = file.blobPath

    const handleSummaryReady = (data: {
      blobPath?: string
      summary?: string
    }) => {
      if (data.blobPath === currentBlobPath && data.summary) {
        setSummaryText(data.summary)
      }
    }

    getSignalRConnection(user.id).then((conn) => {
      activeConn = conn
      conn.on("summaryReady", handleSummaryReady)
    })

    return () => {
      activeConn?.off("summaryReady", handleSummaryReady)
    }
  }, [open, user?.id, file?.blobPath])

  const handleCopy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur()
    if (!activeText) return

    try {
      await navigator.clipboard.writeText(activeText)
      setCopied(true)
      setTooltipOpen(true)
      setTimeout(() => {
        setCopied(false)
        setTooltipOpen(false)
      }, 2000)
    } catch (err) {
      console.error("Failed to copy:", err)
    }
  }

  const handleExport = async (format: "txt" | "md" | "pdf") => {
    if (!activeText || !file) return
    const cleanBaseName = file.name.replace(/\.[^/.]+$/, "")
    const suffix = isSummaryShown ? "-summary" : ""

    if (format === "txt" || format === "md") {
      const blob = new Blob([activeText], {
        type: "text/plain;charset=utf-8",
      })
      const link = document.createElement("a")
      link.href = URL.createObjectURL(blob)
      link.download = `${file.name.replace(/\.[^/.]+$/, "")}.${format}`
      link.click()
      URL.revokeObjectURL(link.href)
      return
    }

    if (format === "pdf") {
      const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
      })

      let fontName = "helvetica"

      try {
        const response = await fetch("/fonts/Roboto-Regular.ttf")
        if (!response.ok) throw new Error("Font file not found")
        const buffer = await response.arrayBuffer()

        // Convert ArrayBuffer to binary string / base64 for jsPDF VFS
        let binary = ""
        const bytes = new Uint8Array(buffer)
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i])
        }
        const base64Font = window.btoa(binary)

        // Register font with jsPDF virtual file system
        doc.addFileToVFS("Roboto-Regular.ttf", base64Font)
        doc.addFont("Roboto-Regular.ttf", "Roboto", "normal")
        fontName = "Roboto"
      } catch (fontErr) {
        console.warn(
          "Could not load external Unicode font, falling back to standard font",
          fontErr
        )
      }

      // Styling & Margins
      const margin = 20
      const pageWidth = doc.internal.pageSize.getWidth()
      const contentWidth = pageWidth - margin * 2

      // Header Title
      doc.setFont("Helvetica", "bold")
      doc.setFontSize(16)
      doc.text(file.name, margin, 25)

      // Sub-header metadata
      doc.setFont(fontName, "normal")
      doc.setFontSize(9)
      doc.setTextColor(120, 120, 120)
      const dateStr = `Transcribed on: ${new Date().toLocaleString()}`
      doc.text(dateStr, margin, 32)

      // Divider Line
      doc.setDrawColor(220, 220, 220)
      doc.line(margin, 35, pageWidth - margin, 35)

      // Body Text with Auto-Wrapping and Pagination
      doc.setFont(fontName, "normal")
      doc.setFontSize(11)
      doc.setTextColor(30, 30, 30)

      const paragraphs = activeText.split("\n\n")
      let cursorY = 43

      for (const para of paragraphs) {
        const lines = doc.splitTextToSize(para, contentWidth)

        // Check if paragraph fits on the page; if not, add page
        if (cursorY + lines.length * 6 > 280) {
          doc.addPage()
          cursorY = 20
        }

        lines.forEach((line: string) => {
          doc.text(line, margin, cursorY)
          cursorY += 6
        })

        // Space between paragraphs
        cursorY += 5
      }

      doc.save(`${cleanBaseName}${suffix}.pdf`)
    }
  }

  const handleRedoTranscribe = async () => {
    if (!user?.id || !file?.blobPath) return

    isRedoingRef.current = true
    setTranscriptionText(null)
    setStatus("Running")
    setErrorMsg(null)

    try {
      await retryTranscription(file.blobPath, user.id)
      onSuccess?.()
      startPollingForCompletion(file.blobPath, user.id)
    } catch (err) {
      isRedoingRef.current = false
      setStatus("Failed")
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to restart transcription."
      )
    }
  }

  const handleSummarize = async () => {
    if (!transcriptionText || isSummarizing) return

    // If already generated, just switch to the Summary tab
    if (summaryText) {
      setIsSummaryShown(true)
      setActiveMatchIndex(0)
      return
    }

    setIsSummarizing(true)
    try {
      const summary = await summarizeTranscript(
        transcriptionText,
        user?.id,
        file?.blobPath
      )
      setSummaryText(summary)
      setIsSummaryShown(true)
      setActiveMatchIndex(0)

      // If a translation is currently active, also translate the new summary
      if (targetLangLabel) {
        const lang = TRANSLATE_LANGUAGES.find(
          (l) => l.label === targetLangLabel
        )
        if (lang) {
          const res = await translateTranscript(summary, lang.code)
          setTranslatedSummary(res.translatedText)
        }
      }
    } catch (err) {
      toast.add({
        type: "error",
        description:
          err instanceof Error
            ? err.message
            : "Failed to summarize transcript.",
      })
    } finally {
      setIsSummarizing(false)
    }
  }

  const handleTranslate = async (langCode: string, langLabel: string) => {
    if (!transcriptionText || isTranslating) return

    setIsTranslating(true)
    try {
      const transcriptRes = await translateTranscript(
        transcriptionText,
        langCode
      )
      setTranslatedText(transcriptRes.translatedText)
      setTargetLangLabel(langLabel)
      setActiveMatchIndex(0)

      if (summaryText) {
        const summaryRes = await translateTranscript(summaryText, langCode)
        setTranslatedSummary(summaryRes.translatedText)
      }
    } catch (err) {
      toast.add({
        type: "error",
        description:
          err instanceof Error
            ? err.message
            : "Failed to translate transcript.",
      })
    } finally {
      setIsTranslating(false)
    }
  }

  const handleShowOriginal = () => {
    setTranslatedText(null)
    setTranslatedSummary(null)
    setTargetLangLabel(null)
    setActiveMatchIndex(0)
  }

  const resolvedSourceLang = useMemo(() => {
    if (sourceLanguage) return sourceLanguage
    if (!transcriptionText) return null
    if (/[ąčęėįšųūž]/i.test(transcriptionText)) return "lt"
    if (/[łńśźż]/i.test(transcriptionText)) return "pl"
    if (/[äöüß]/i.test(transcriptionText)) return "de"
    // eslint-disable-next-line no-control-regex
    if (/^[\x00-\x7F\s.,!?'"()-]+$/.test(transcriptionText)) return "en"
    return null
  }, [sourceLanguage, transcriptionText])

  const availableLanguages = useMemo(
    () =>
      TRANSLATE_LANGUAGES.filter(
        (lang) =>
          supportedLanguages.includes(lang.code) &&
          lang.code !== resolvedSourceLang
      ),
    [supportedLanguages, resolvedSourceLang]
  )

  if (!file) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid h-fit max-h-[70dvh] min-h-[40dvh] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden sm:max-w-2xl">
        <DialogHeader className="shrink-0 border-b pb-3">
          <div className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-zinc-500" />
            <DialogTitle className="truncate font-mono text-base">
              {file.name}
            </DialogTitle>
          </div>
        </DialogHeader>

        <div className="grid min-h-0 grid-rows-[minmax(0,1fr)] overflow-hidden py-3">
          {loading && status === "Idle" && (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-zinc-500">
              <div className="loader"></div>
              <p className="text-sm font-medium">Loading...</p>
            </div>
          )}

          {!loading && status === "Running" && (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-zinc-500">
              <div className="loader"></div>
              <p className="text-sm font-medium">Transcribing...</p>
            </div>
          )}

          {!loading && status === "Succeeded" && transcriptionText && (
            <div className="grid min-h-0 grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-2">
              <Tabs
                className="w-full items-center"
                value={isSummaryShown ? "summary" : "full"}
                defaultValue="full"
                onValueChange={(val) => {
                  setIsSummaryShown(val === "summary")
                  setActiveMatchIndex(0)
                }}
              >
                <TabsList variant="line">
                  <TabsTrigger value="full">
                    Full transcript
                    {targetLangLabel ? ` (${targetLangLabel})` : ""}
                  </TabsTrigger>
                  {enableAiSummary && (
                    <TabsTrigger
                      value="summary"
                      disabled={!summaryText && !isSummarizing}
                    >
                      {isSummarizing ? "Summarizing..." : "Summary"}
                    </TabsTrigger>
                  )}
                </TabsList>
              </Tabs>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleNextMatch()
                }}
              >
                <Field>
                  <ButtonGroup className="w-full *:focus-visible:ring-inset">
                    <Input
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value)
                        setActiveMatchIndex(0)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && e.shiftKey) {
                          e.preventDefault()
                          handlePrevMatch()
                        }
                      }}
                      placeholder="Search in the transcript..."
                    />
                    {trimmedQuery && (
                      <span className="flex items-center border-y bg-zinc-50 px-2.5 text-xs whitespace-nowrap text-zinc-500">
                        {totalMatches > 0
                          ? `${activeMatchIndex + 1} of ${totalMatches}`
                          : "0 matches"}
                      </span>
                    )}
                    {totalMatches > 1 && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="default"
                          onClick={handlePrevMatch}
                          aria-label="Previous match"
                        >
                          ↑
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="default"
                          onClick={handleNextMatch}
                          aria-label="Next match"
                        >
                          ↓
                        </Button>
                      </>
                    )}
                    <Button type="submit" variant="outline">
                      Search
                    </Button>
                  </ButtonGroup>
                </Field>
              </form>
              <div className="group relative min-h-0">
                <div className="absolute top-2 right-4 z-10">
                  <TooltipProvider>
                    <Tooltip open={tooltipOpen} onOpenChange={setTooltipOpen}>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="secondary"
                            size="icon"
                            className={cn(
                              "h-8 w-8 shadow-sm transition-opacity duration-200",
                              copied
                                ? "opacity-100"
                                : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                            )}
                            onClick={handleCopy}
                            aria-label="Copy transcription"
                          >
                            {copied ? (
                              <Check className="h-4 w-4 text-emerald-600" />
                            ) : (
                              <Copy className="h-4 w-4 text-zinc-600" />
                            )}
                          </Button>
                        }
                      />
                      <TooltipContent side="left">
                        <p>{copied ? "Copied!" : "Copy full text"}</p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </div>
                <div className="h-full min-h-0 overflow-y-auto rounded-md border bg-zinc-50/50 p-4">
                  {isTranslating || (isSummaryShown && isSummarizing) ? (
                    <div className="flex h-full items-center justify-center gap-2 text-sm text-zinc-500">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>
                        {isTranslating
                          ? "Translating..."
                          : "Generating summary..."}
                      </span>
                    </div>
                  ) : (
                    <p className="text-sm leading-relaxed font-light break-words whitespace-pre-wrap text-zinc-800">
                      {textSegments
                        ? textSegments.map((part, idx) => {
                            const isMatch = idx % 2 === 1
                            if (!isMatch) return <span key={idx}>{part}</span>

                            const matchIdx = Math.floor(idx / 2)
                            const isActive = matchIdx === activeMatchIndex

                            return (
                              <mark
                                key={idx}
                                ref={(el) => {
                                  matchRefs.current[matchIdx] = el
                                }}
                                className={cn(
                                  "rounded px-0.5 transition-colors",
                                  isActive
                                    ? "bg-amber-300/50 font-normal text-zinc-950 ring-1 ring-amber-500"
                                    : "bg-yellow-200/80 text-zinc-900"
                                )}
                              >
                                {part}
                              </mark>
                            )
                          })
                        : activeText}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center justify-between border-t pt-3">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button variant="outline" size="sm" className="gap-2">
                        <Download className="h-4 w-4" /> Export
                      </Button>
                    }
                  />
                  <DropdownMenuContent className="w-36" align="start">
                    <DropdownMenuGroup>
                      <DropdownMenuItem onClick={() => handleExport("txt")}>
                        as <span className="ml-1 font-mono">.txt</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => handleExport("md")}>
                        as <span className="ml-1 font-mono">.md</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => handleExport("pdf")}>
                        as <span className="ml-1 font-mono">.pdf</span>
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>

                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button variant="outline" size="sm" className="gap-2">
                        Options <EllipsisVertical className="h-4 w-4" />
                      </Button>
                    }
                  />
                  <DropdownMenuContent className="w-48" align="start">
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        onClick={handleRedoTranscribe}
                        className="text-zinc-800 hover:text-zinc-400"
                      >
                        Redo transcription
                      </DropdownMenuItem>
                      {(availableLanguages.length > 0 || targetLangLabel) && (
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger className="text-zinc-800 hover:text-zinc-400">
                            Translate
                          </DropdownMenuSubTrigger>
                          <DropdownMenuPortal>
                            <DropdownMenuSubContent className="w-40">
                              {targetLangLabel && (
                                <>
                                  <DropdownMenuItem
                                    onClick={handleShowOriginal}
                                  >
                                    Original language
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                </>
                              )}
                              {availableLanguages.map((lang) => (
                                <DropdownMenuItem
                                  key={lang.code}
                                  onClick={() =>
                                    handleTranslate(lang.code, lang.label)
                                  }
                                >
                                  {lang.label}
                                  {targetLangLabel === lang.label && (
                                    <Check className="ml-auto h-3.5 w-3.5" />
                                  )}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuSubContent>
                          </DropdownMenuPortal>
                        </DropdownMenuSub>
                      )}
                      {enableAiSummary && (
                        <DropdownMenuItem
                          onClick={handleSummarize}
                          disabled={isSummarizing}
                          className="text-zinc-800 hover:text-zinc-400"
                        >
                          {isSummarizing ? "Summarizing..." : "Summarize"}
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator></DropdownMenuSeparator>
                    <DropdownMenuGroup>
                      <DropdownMenuItem className="text-red-400 hover:text-zinc-400">
                        Delete file
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          )}

          {!loading && (status === "Idle" || status === "Failed") && (
            <div className="flex flex-1 items-center justify-center">
              <Empty className="max-w-xs">
                <EmptyTitle>Transcription failed</EmptyTitle>
                {errorMsg && (
                  <p className="mb-2 text-xs text-red-500">{errorMsg}</p>
                )}
                <EmptyContent>
                  <Button onClick={handleRedoTranscribe}>
                    Retry transcription
                  </Button>
                </EmptyContent>
              </Empty>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
