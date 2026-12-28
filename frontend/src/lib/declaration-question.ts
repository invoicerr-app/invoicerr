import i18n from "i18next"

import { ApiError, apiErrorCode } from "@/hooks/use-api-query"
import { DECLARATION_ANSWER_REQUIRED_CODE } from "@/lib/api-error-codes"

/** `true`: already declared, `false`: declare it, `null`: the person cancelled. */
export type DeclarationAnswer = boolean | null

type Ask = (reply: (answer: DeclarationAnswer) => void) => void

let ask: Ask | undefined

/** The dialog that puts the question registers itself here, once for the whole app. */
export function registerDeclarationQuestion(handler: Ask): () => void {
  ask = handler
  return () => {
    if (ask === handler) ask = undefined
  }
}

/**
 * Runs a request that records a payment. When the server refuses it because an imported invoice's
 * payment needs an answer first, asks the person and runs it again with the answer.
 */
export async function answeringDeclarationQuestion<T>(
  run: (alreadyDeclared?: boolean) => Promise<T>,
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (apiErrorCode(error) !== DECLARATION_ANSWER_REQUIRED_CODE || !ask) throw error
    const answer = await new Promise<DeclarationAnswer>(ask)
    if (answer === null) throw new ApiError(400, i18n.t("documents.declarationQuestion.cancelled"))
    return run(answer)
  }
}
