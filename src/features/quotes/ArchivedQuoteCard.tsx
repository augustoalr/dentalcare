import { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  FileText,
  Printer,
  RotateCcw,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatDualMoney } from '@/domain/money';
import { formatCalendarDateForLocale } from '@/domain/patients';
import {
  getQuoteDualCurrencyConfig,
  type ArchivedQuoteRecord,
} from '@/domain/quotes';
import {
  getQuoteStatusBadgeVariant,
  getQuoteStatusLabelKey,
} from '@/features/quotes/quoteI18n';
import { useI18n } from '@/i18n';
import { Badge } from '@/ui/components/ui/badge';
import { Button } from '@/ui/components/ui/button';
import { Card, CardContent } from '@/ui/components/ui/card';

export interface ArchivedQuoteCardProps {
  readonly quote: ArchivedQuoteRecord;
  readonly patientName: string | null;
  readonly onRestore: (quoteId: string) => Promise<void>;
}

export function ArchivedQuoteCard({
  quote,
  patientName,
  onRestore,
}: ArchivedQuoteCardProps) {
  const { locale, t } = useI18n();
  const [isConfirmingRestore, setIsConfirmingRestore] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [hasRestoreError, setHasRestoreError] = useState(false);

  const dualCurrency = getQuoteDualCurrencyConfig(quote);
  const formattedTotal = formatDualMoney(
    quote.totalCents,
    {
      currencyCode: quote.currencyCode,
      currencySymbol: quote.currencySymbol,
    },
    dualCurrency,
    locale,
  );
  const archivedDate = formatCalendarDateForLocale(
    quote.deletedAt.slice(0, 10),
    locale,
  );

  const handleConfirmRestore = async () => {
    if (isRestoring) {
      return;
    }

    setIsRestoring(true);
    setHasRestoreError(false);

    try {
      await onRestore(quote.id);
    } catch {
      setHasRestoreError(true);
      setIsRestoring(false);
    }
  };

  return (
    <Card className="border-dashed bg-surface-muted/30">
      <CardContent className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-base font-bold text-text-primary">
                <FileText
                  className="h-4 w-4 shrink-0 text-text-muted"
                  aria-hidden="true"
                />
                <span>{quote.quoteNumber}</span>
              </span>

              <Badge variant="warning" className="shrink-0">
                <Archive className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{t('quotes.archived.badge')}</span>
              </Badge>

              <Badge
                variant={getQuoteStatusBadgeVariant(quote.status)}
                className="shrink-0"
              >
                {t(getQuoteStatusLabelKey(quote.status))}
              </Badge>
            </div>

            <p className="text-sm text-text-secondary break-words [overflow-wrap:anywhere]">
              {patientName ?? t('quotes.card.unknownPatient')}
            </p>

            {archivedDate ? (
              <p className="text-xs text-text-muted">
                {t('quotes.archived.archivedOn').replace('{date}', archivedDate)}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col items-start gap-2 sm:items-end shrink-0">
            <div className="text-left sm:text-right">
              <p className="text-base font-bold tabular-nums text-text-primary">
                {formattedTotal.primaryFormatted}
              </p>
              {formattedTotal.secondaryFormatted ? (
                <p className="text-xs tabular-nums text-text-secondary">
                  {t('quotes.form.dualCurrencyApprox').replace(
                    '{amount}',
                    formattedTotal.secondaryFormatted,
                  )}
                </p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/quotes/${encodeURIComponent(quote.id)}`}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-surface-card px-2.5 text-xs font-medium text-text-primary transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('quotes.card.viewPrintButton')}</span>
              </Link>

              {!isConfirmingRestore ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isRestoring}
                  onClick={() => {
                    setHasRestoreError(false);
                    setIsConfirmingRestore(true);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('quotes.archived.restoreButton')}</span>
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        {isConfirmingRestore ? (
          <div
            role="status"
            className="space-y-3 rounded-lg border border-warning-border bg-warning-bg p-3.5 text-warning-foreground"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 space-y-1 text-xs">
                <p className="font-semibold break-words">
                  {t('quotes.archived.restoreConfirm.title').replace(
                    '{number}',
                    quote.quoteNumber,
                  )}
                </p>
                <p className="text-warning-foreground/90 break-words">
                  {t('quotes.archived.restoreConfirm.description')}
                </p>
              </div>
            </div>

            {hasRestoreError ? (
              <p className="text-xs font-medium text-danger break-words">
                {t('quotes.archived.restoreConfirm.errorDescription')}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={isRestoring}
                onClick={() => void handleConfirmRestore()}
              >
                {isRestoring
                  ? t('quotes.archived.restoreConfirm.restoringButton')
                  : t('quotes.archived.restoreConfirm.confirmButton')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isRestoring}
                onClick={() => {
                  setIsConfirmingRestore(false);
                  setHasRestoreError(false);
                }}
              >
                {t('quotes.archived.restoreConfirm.cancelButton')}
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
