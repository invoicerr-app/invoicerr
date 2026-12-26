import type { TFunction } from "i18next"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/hooks/use-api-query"
import { toastUploadError } from "./attachment-rules"

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))

const t = ((key: string) => `translated:${key}`) as unknown as TFunction

describe("toastUploadError", () => {
  beforeEach(() => vi.mocked(toast.error).mockClear())

  it("translates a refusal that carries a serverMessage", () => {
    const body = { serverMessage: { key: "documents.messages.receivedInvoices.alreadyReceived" } }
    toastUploadError(new ApiError(409, "English, with a hash", body), t, "fallback")
    expect(toast.error).toHaveBeenCalledWith(
      "translated:documents.messages.receivedInvoices.alreadyReceived",
    )
  })

  it("shows the API message when there is no serverMessage", () => {
    toastUploadError(new ApiError(400, "Unsupported file"), t, "fallback")
    expect(toast.error).toHaveBeenCalledWith("Unsupported file")
  })
})
