import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import type { ImportBankStatementResult } from "@/types/bank-reconciliation"

/** What the import did: lines imported, ignored and already known from an earlier statement. */
export function ImportResultView({ result }: Readonly<{ result: ImportBankStatementResult }>) {
  const { t } = useTranslation()

  return (
    <div className="space-y-4" data-cy="bank-reconciliation-import-result">
      <p className="text-sm font-medium">{t("bankReconciliation.import.result.title")}</p>
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">{t("bankReconciliation.import.result.imported")}</span>
        <span className="tabular-nums font-medium" data-cy="bank-reconciliation-import-result-imported">
          {result.statement.lineCount}
        </span>
      </div>
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">{t("bankReconciliation.import.result.ignored")}</span>
        <span className="tabular-nums font-medium" data-cy="bank-reconciliation-import-result-ignored">
          {result.errors.length}
        </span>
      </div>
      {result.alreadyImported > 0 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            {t("bankReconciliation.import.result.alreadyImported")}
          </span>
          <Badge variant="warning">{result.alreadyImported}</Badge>
        </div>
      )}
      {result.errors.length > 0 && (
        <ul className="max-h-40 space-y-1 overflow-y-auto rounded-md bg-warning p-3 text-xs text-warning-foreground">
          {result.errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
