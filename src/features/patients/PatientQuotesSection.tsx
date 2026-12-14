import { useCallback, useEffect, useRef, useState } from 'react';
import { FilePlus2, FileText, Printer } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatDualMoney } from '@/domain/money';
import { formatCalendarDateForLocale } from '@/domain/patients';
import {
  getQuoteDualCurrencyConfig,
  type QuoteRecord,
} from '@/domain/quotes';
import {
  getQuoteStatusBadgeVariant,
  getQuoteStatusLabelKey,
} from '@/features/quotes/quoteI18n';
import { useQuoteRepository } from '@/features/quotes/QuoteRepositoryContext';
import { useI18n } from '@/i18n';
import type { IQuoteRepository } from '@/services/repositories/quoteRepository';
import { EmptyState } from '@/ui/components/states/EmptyState';
import { ErrorState } from '@/ui/components/states/ErrorState';
import { LoadingState } from '@/ui/components/states/LoadingState';
import { Badge } from '@/ui/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/ui/components/ui/card';

export interface PatientQuotesSectionProps {
  readonly clinicId: string;
  readonly patientId: string;
  readonly quoteRepository?: IQuoteRepository | null;
}

export function PatientQuotesSection({
  clinicId,
  patientId,
  quoteRepository,
}: PatientQuotesSectionProps) {
  const { locale, t } = useI18n();
  const repository = useQuoteRepository(quoteRepository);

  const [quotes, setQuotes] = useState<readonly QuoteRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  const requestIdRef = useRef(0);

  const loadPatientQuotes = useCallback(async () => {
    if (!repository) {
      setIsLoading(false);
      return;
    }

    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setHasError(false);

    try {
      const loaded = await repository.listQuotesByPatient(clinicId, patientId);
      if (requestId === requestIdRef.current) {
        setQuotes(loaded);
        setIsLoading(false);
      }
    } catch {
      if (requestId === requestIdRef.current) {
        setHasError(true);
        setIsLoading(false);
      }
    }
  }, [clinicId, patientId, repository]);

  useEffect(() => {
    void loadPatientQuotes();
  }, [loadPatientQuotes]);

  // Degrade silently when quote repository is absent (e.g. isolated patient tests)
  if (!repository) {
    return null;
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <CardTitle className="flex items-center gap-2">
            <FileText
              className="h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="break-words">
              {t('quotes.patientSection.title')}
            </span>
          </CardTitle>
          <CardDescription className="break-words">
            {t('quotes.patientSection.description')}
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start shrink-0">
          <Link
            to={`/quotes?newQuote=1&patientId=${encodeURIComponent(patientId)}`}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <FilePlus2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('quotes.patientSection.newQuoteLink')}</span>
          </Link>

          <Link
            to="/quotes"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-card px-3 py-1.5 text-xs font-medium text-text-primary transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('quotes.patientSection.openQuotesLink')}</span>
          </Link>
        </div>
      </CardHeader>

      <CardContent>
        {isLoading ? (
          <LoadingState
            title={t('quotes.patientSection.loadingTitle')}
            description={t('quotes.patientSection.loadingDescription')}
          />
        ) : hasError ? (
          <ErrorState
            title={t('quotes.patientSection.errorTitle')}
            description={t('quotes.patientSection.errorDescription')}
            retryLabel={t('states.retry')}
            onRetry={() => void loadPatientQuotes()}
          />
        ) : quotes.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-5 w-5" aria-hidden="true" />}
            title={t('quotes.patientSection.emptyTitle')}
            description={t('quotes.patientSection.emptyDescription')}
          />
        ) : (
          <div className="space-y-2.5">
            {quotes.map((quote) => {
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
              const issuedDate = formatCalendarDateForLocale(
                quote.createdAt.slice(0, 10),
                locale,
              );

              return (
                <div
                  key={quote.id}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-surface-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-text-primary">
                        {quote.quoteNumber}
                      </span>
                      <Badge
                        variant={getQuoteStatusBadgeVariant(quote.status)}
                        className="shrink-0"
                      >
                        {t(getQuoteStatusLabelKey(quote.status))}
                      </Badge>
                    </div>
                    {issuedDate ? (
                      <p className="text-xs text-text-muted">
                        {t('quotes.card.issuedOn').replace('{date}', issuedDate)}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-3 sm:justify-end shrink-0">
                    <div className="text-left sm:text-right">
                      <p className="text-sm font-bold tabular-nums text-text-primary">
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

                    <Link
                      to={`/quotes/${encodeURIComponent(quote.id)}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface-card px-2.5 text-xs font-medium text-text-primary transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Printer
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{t('quotes.patientSection.viewQuoteLink')}</span>
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
