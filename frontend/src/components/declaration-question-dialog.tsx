import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  type DeclarationAnswer,
  type DeclarationQuestionKind,
  registerDeclarationQuestion,
} from "@/lib/declaration-question"

/** "Already declared?", asked before anything about an imported invoice is sent. Mounted once: every
 *  screen that needs it reaches it through `lib/declaration-question`. */
export function DeclarationQuestionDialog() {
  const { t } = useTranslation()
  const [reply, setReply] = useState<((answer: DeclarationAnswer) => void) | null>(null)

  const [kind, setKind] = useState<DeclarationQuestionKind>("payment")

  useEffect(
    () =>
      registerDeclarationQuestion((next, nextKind) => {
        setKind(nextKind)
        setReply(() => next)
      }),
    [],
  )

  const answer = (value: DeclarationAnswer) => {
    reply?.(value)
    setReply(null)
  }

  // Leaving the page with the browser's back button cancels: nothing may be recorded from elsewhere.
  useEffect(() => {
    if (!reply) return
    const cancel = () => {
      reply(null)
      setReply(null)
    }
    window.addEventListener("popstate", cancel)
    return () => window.removeEventListener("popstate", cancel)
  }, [reply])

  return (
    <Dialog open={reply !== null} onOpenChange={(open) => !open && answer(null)}>
      <DialogContent dataCy="declaration-question-dialog">
        <DialogHeader>
          <DialogTitle>
            {kind === "retry"
              ? t("documents.declarationQuestion.retryTitle")
              : t("documents.declarationQuestion.title")}
          </DialogTitle>
          <DialogDescription>
            {kind === "retry"
              ? t("documents.declarationQuestion.retryDescription")
              : t("documents.declarationQuestion.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => answer(null)} dataCy="declaration-question-cancel">
            {t("documents.declarationQuestion.cancel")}
          </Button>
          <Button variant="outline" onClick={() => answer(true)} dataCy="declaration-question-declared">
            {kind === "retry"
              ? t("declarations.actions.markDone")
              : t("documents.declarationQuestion.alreadyDeclared")}
          </Button>
          <Button variant="outline" onClick={() => answer(false)} dataCy="declaration-question-declare">
            {kind === "retry"
              ? t("documents.declarationQuestion.declareNow")
              : t("documents.declarationQuestion.declare")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
