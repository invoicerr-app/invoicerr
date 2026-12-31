import { apiErrorCode } from "@/hooks/use-api-query"
import { DECLARATION_ANSWER_REQUIRED_CODE } from "@/lib/api-error-codes"

/** `true`: already declared, `false`: declare it, `null`: the person cancelled. */
export type DeclarationAnswer = boolean | null

/** What is being asked about: a payment being recorded, or a declaration being retried. */
export type DeclarationQuestionKind = "payment" | "retry"

type Ask = (reply: (answer: DeclarationAnswer) => void, kind: DeclarationQuestionKind) => void

let ask: Ask | undefined

/** The dialog that puts the question registers itself here, once for the whole app. */
export function registerDeclarationQuestion(handler: Ask): () => void {
  ask = handler
  return () => {
    if (ask === handler) ask = undefined
  }
}

/** The person chose not to record: callers stay silent about it. */
export class DeclarationCancelledError extends Error {}

/** Gives focus back to the button that started the request, once it is enabled again. */
function refocus(element: Element | null, attempts = 20) {
  if (!(element instanceof HTMLElement) || element === document.body) return
  // Later than the dialog's own focus handling on close.
  setTimeout(() => {
    if (!element.isConnected) return
    if (!element.matches(":disabled")) element.focus()
    else if (attempts > 0) refocus(element, attempts - 1)
  }, 50)
}

/**
 * Runs a request that records a payment or retries a declaration. When the server refuses it because
 * an imported invoice needs an answer first, asks the person and runs it again with the answer.
 */
export async function answeringDeclarationQuestion<T>(
  run: (alreadyDeclared?: boolean) => Promise<T>,
  kind: DeclarationQuestionKind = "payment",
): Promise<T> {
  const opener = document.activeElement
  try {
    return await run()
  } catch (error) {
    if (apiErrorCode(error) !== DECLARATION_ANSWER_REQUIRED_CODE || !ask) throw error
    const answer = await new Promise<DeclarationAnswer>((reply) => ask?.(reply, kind))
    if (answer === null) {
      refocus(opener)
      throw new DeclarationCancelledError()
    }
    return run(answer)
  }
}
