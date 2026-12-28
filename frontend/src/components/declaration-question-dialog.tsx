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
import { type DeclarationAnswer, registerDeclarationQuestion } from "@/lib/declaration-question"

/** "Was this payment already declared?", asked before an imported invoice's payment is recorded.
 *  Mounted once: every screen that records a payment reaches it through `lib/declaration-question`. */
export function DeclarationQuestionDialog() {
  const { t } = useTranslation()
  const [reply, setReply] = useState<((answer: DeclarationAnswer) => void) | null>(null)

  useEffect(() => registerDeclarationQuestion((next) => setReply(() => next)), [])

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
          <DialogTitle>{t("documents.declarationQuestion.title")}</DialogTitle>
          <DialogDescription>{t("documents.declarationQuestion.description")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => answer(null)} dataCy="declaration-question-cancel">
            {t("documents.declarationQuestion.cancel")}
          </Button>
          <Button variant="outline" onClick={() => answer(true)} dataCy="declaration-question-declared">
            {t("documents.declarationQuestion.alreadyDeclared")}
          </Button>
          <Button variant="outline" onClick={() => answer(false)} dataCy="declaration-question-declare">
            {t("documents.declarationQuestion.declare")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
