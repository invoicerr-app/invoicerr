import { afterEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/hooks/use-api-query"
import { DECLARATION_ANSWER_REQUIRED_CODE } from "@/lib/api-error-codes"

import {
  answeringDeclarationQuestion,
  type DeclarationAnswer,
  DeclarationCancelledError,
  registerDeclarationQuestion,
} from "./declaration-question"

const needsAnswer = () => new ApiError(400, "answer needed", { code: DECLARATION_ANSWER_REQUIRED_CODE })

let unregister: (() => void) | undefined
afterEach(() => unregister?.())

function answerWith(answer: DeclarationAnswer) {
  const asked = vi.fn((reply: (value: DeclarationAnswer) => void) => reply(answer))
  unregister = registerDeclarationQuestion(asked)
  return asked
}

describe("answeringDeclarationQuestion", () => {
  it.each([true, false])("runs once more with the answer %s", async (answer) => {
    const asked = answerWith(answer)
    const run = vi.fn().mockRejectedValueOnce(needsAnswer()).mockResolvedValue("recorded")

    await expect(answeringDeclarationQuestion(run)).resolves.toBe("recorded")

    expect(asked).toHaveBeenCalledTimes(1)
    expect(run.mock.calls).toEqual([[], [answer]])
  })

  it("does not run again when the person cancels", async () => {
    answerWith(null)
    const run = vi.fn().mockRejectedValue(needsAnswer())

    await expect(answeringDeclarationQuestion(run)).rejects.toBeInstanceOf(DeclarationCancelledError)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it("lets any other error through without asking", async () => {
    const asked = answerWith(true)
    const failure = new ApiError(409, "already reconciled")
    const run = vi.fn().mockRejectedValue(failure)

    await expect(answeringDeclarationQuestion(run)).rejects.toBe(failure)
    expect(asked).not.toHaveBeenCalled()
  })

  it("asks nothing when the first request goes through", async () => {
    const asked = answerWith(true)

    await expect(answeringDeclarationQuestion(() => Promise.resolve("recorded"))).resolves.toBe("recorded")
    expect(asked).not.toHaveBeenCalled()
  })
})
