import { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Calendar,
  FileText,
  Pencil,
  Printer,
  UserRound,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  bpsToPercentString,
  formatDualMoney,
  formatExchangeRateDisplay,
} from '@/domain/money';
import { formatCalendarDateForLocale } from '@/domain/patients';
import {
  getQuoteDualCurrencyConfig,
  type QuoteRecord,
} from '@/domain/quotes';
import {
  getQuoteStatusBadgeVariant,
  getQuoteStatusLabelKey,
} from '@/features/quotes/quoteI18n';
import { useI18n } from '@/i18n';
import { Badge } from '@/ui/components/ui/badge';
import { Button } from '@/ui/components/ui/button';
import { Card, CardContent } from '@/ui/components/ui/card';

export interface QuoteCardProps {
  readonly quote: QuoteRecord;
  readonly patientName: string | null;
  readonly dentistName: string | null;
  readonly onEditDraft?: (quote: QuoteRecord) => void;
  readonly onArchive: (quoteId: string) => Promise<void>;
}

export function QuoteCard({
  quote,
  patientName,
  dentistName,
  onEditDraft,
  onArchive,
}: QuoteCardProps) {
  const { locale, t } = useI18n();
  const [isConfirmingArchive, setIsConfirmingArchive] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [hasArchiveError, setHasArchiveError] = useState(false);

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
  const taxRateDisplay = bpsToPercentString(quote.taxRateBps);
  const formattedValidUntil = formatCalendarDateForLocale(
    quote.validUntil,
    locale,
  );
  const formattedIssued = formatCalendarDateForLocale(
    quote.createdAt.slice(0, 10),
    locale,
  );

  const handleConfirmArchive = async () => {
    if (isArchiving) {
      return;
    }

    setIsArchiving(true);
    setHasArchiveError(false);

    try {
      await onArchive(quote.id);
    } catch {
      setHasArchiveError(true);
      setIsArchiving(false);
    }
  };

  return (
    <Card className="transition-colors hover:border-primary/40">
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/quotes/${encodeURIComponent(quote.id)}`}
                className="inline-flex items-center gap-1.5 text-base font-bold text-text-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
              >
                <FileText
                  className="h-4 w-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span>{quote.quoteNumber}</span>
              </Link>

              <Badge
                variant={getQuoteStatusBadgeVariant(quote.status)}
                className="shrink-0"
              >
                {t(getQuoteStatusLabelKey(quote.status))}
              </Badge>

              <Badge variant="default" className="shrink-0">
                {t('quotes.card.taxSummary')
                  .replace('{label}', quote.taxLabel)
                  .replace('{rate}', taxRateDisplay)}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-secondary">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="text-xs font-medium text-text-muted">
                  {t('quotes.card.patientLabel')}:
                </span>
                <Link
                  to={`/patients/${encodeURIComponent(quote.patientId)}`}
                  className="font-medium text-primary hover:underline break-words [overflow-wrap:anywhere]"
                >
                  {patientName ?? t('quotes.card.unknownPatient')}
                </Link>
              </div>

              <div className="flex min-w-0 items-center gap-1.5 text-xs text-text-muted">
                <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="break-words [overflow-wrap:anywhere]">
                  {t('quotes.card.dentistPrefix').replace(
                    '{name}',
                    dentistName ?? t('quotes.card.unknownDentist'),
                  )}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
              {formattedIssued ? (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {t('quotes.card.issuedOn').replace('{date}', formattedIssued)}
                  </span>
                </span>
              ) : null}

              <span>
                {formattedValidUntil
                  ? t('quotes.card.validUntil').replace(
                      '{date}',
                      formattedValidUntil,
                    )
                  : t('quotes.card.noValidUntil')}
              </span>

              {dualCurrency ? (
                <span className="break-words">
                  {t('quotes.card.frozenRateBadge').replace(
                    '{rate}',
                    formatExchangeRateDisplay(
                      quote.currencyCode,
                      dualCurrency.secondaryCurrencySymbol,
                      dualCurrency.exchangeRateMicros,
                      locale,
                    ),
                  )}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col items-start gap-2 sm:items-end shrink-0">
            <div className="text-left sm:text-right">
              <p className="text-lg font-bold tabular-nums text-text-primary">
                {formattedTotal.primaryFormatted}
              </p>
              {formattedTotal.secondaryFormatted ? (
                <p className="text-xs font-medium tabular-nums text-text-secondary">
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

              {quote.status === 'draft' && onEditDraft ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isArchiving}
                  onClick={() => onEditDraft(quote)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('quotes.card.editButton')}</span>
                </Button>
              ) : null}

              {!isConfirmingArchive ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-danger-border text-danger hover:bg-danger-bg hover:text-danger-foreground"
                  disabled={isArchiving}
                  onClick={() => {
                    setHasArchiveError(false);
                    setIsConfirmingArchive(true);
                  }}
                >
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('quotes.card.archiveButton')}</span>
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        {isConfirmingArchive ? (
          <div
            role="alert"
            className="space-y-3 rounded-lg border border-danger-border bg-danger-bg p-3.5 text-danger-foreground"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-danger"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 space-y-1 text-xs">
                <p className="font-semibold break-words">
                  {t('quotes.card.archiveConfirm.title').replace(
                    '{number}',
                    quote.quoteNumber,
                  )}
                </p>
                <p className="text-danger-foreground/90 break-words">
                  {t('quotes.card.archiveConfirm.description')}
                </p>
              </div>
            </div>

            {hasArchiveError ? (
              <p className="text-xs font-medium text-danger break-words">
                {t('quotes.card.archiveConfirm.errorDescription')}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={isArchiving}
                onClick={() => void handleConfirmArchive()}
              >
                {isArchiving
                  ? t('quotes.card.archiveConfirm.archivingButton')
                  : t('quotes.card.archiveConfirm.confirmButton')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isArchiving}
                onClick={() => {
                  setIsConfirmingArchive(false);
                  setHasArchiveError(false);
                }}
              >
                {t('quotes.card.archiveConfirm.cancelButton')}
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
