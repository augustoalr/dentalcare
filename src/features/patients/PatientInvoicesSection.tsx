import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Receipt, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  canManageBilling,
  getInvoiceDualCurrencyConfig,
  type InvoiceRecord,
} from '@/domain/invoices';
import { formatDualMoney, formatMoney } from '@/domain/money';
import { formatCalendarDateForLocale } from '@/domain/patients';
import { useAuth } from '@/features/auth/AuthContext';
import {
  getInvoiceStatusBadgeVariant,
  getInvoiceStatusLabelKey,
} from '@/features/billing/billingI18n';
import { useInvoiceRepository } from '@/features/billing/InvoiceRepositoryContext';
import { useI18n } from '@/i18n';
import type { IInvoiceRepository } from '@/services/repositories/invoiceRepository';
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

export interface PatientInvoicesSectionProps {
  readonly clinicId: string;
  readonly patientId: string;
  readonly invoiceRepository?: IInvoiceRepository | null;
}

export function PatientInvoicesSection({
  clinicId,
  patientId,
  invoiceRepository,
}: PatientInvoicesSectionProps) {
  const { locale, t } = useI18n();
  const { profile } = useAuth();
  const repository = useInvoiceRepository(invoiceRepository);
  const canManage = canManageBilling(profile?.role);

  const [invoices, setInvoices] = useState<readonly InvoiceRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  const requestIdRef = useRef(0);

  const loadPatientInvoices = useCallback(async () => {
    if (!repository) {
      setIsLoading(false);
      return;
    }

    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setHasError(false);

    try {
      const loaded = await repository.listInvoicesByPatient(
        clinicId,
        patientId,
      );
      if (requestId === requestIdRef.current) {
        setInvoices(loaded);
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
    void loadPatientInvoices();
  }, [loadPatientInvoices]);

  // Degrade silently when invoice repository is absent (e.g. isolated patient tests)
  if (!repository) {
    return null;
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <CardTitle className="flex items-center gap-2">
            <Receipt
              className="h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="break-words">
              {t('billing.patientSection.title')}
            </span>
          </CardTitle>
          <CardDescription className="break-words">
            {t('billing.patientSection.description')}
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start shrink-0">
          {canManage ? (
            <Link
              to={`/billing?newInvoice=1&patientId=${encodeURIComponent(patientId)}`}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('billing.patientSection.newInvoiceLink')}</span>
            </Link>
          ) : null}

          <Link
            to="/billing"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-card px-3 py-1.5 text-xs font-medium text-text-primary transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Receipt className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('billing.patientSection.openBillingLink')}</span>
          </Link>
        </div>
      </CardHeader>

      <CardContent>
        {isLoading ? (
          <LoadingState
            title={t('billing.patientSection.loadingTitle')}
            description={t('billing.patientSection.loadingDescription')}
          />
        ) : hasError ? (
          <ErrorState
            title={t('billing.patientSection.errorTitle')}
            description={t('billing.patientSection.errorDescription')}
            retryLabel={t('states.retry')}
            onRetry={() => void loadPatientInvoices()}
          />
        ) : invoices.length === 0 ? (
          <EmptyState
            icon={<Receipt className="h-5 w-5" aria-hidden="true" />}
            title={t('billing.patientSection.emptyTitle')}
            description={t('billing.patientSection.emptyDescription')}
          />
        ) : (
          <div className="space-y-2.5">
            {invoices.map((invoice) => {
              const primaryCurrency = {
                currencyCode: invoice.currencyCode,
                currencySymbol: invoice.currencySymbol,
              };
              const dualCurrency = getInvoiceDualCurrencyConfig(invoice);
              const formattedTotal = formatDualMoney(
                invoice.totalCents,
                primaryCurrency,
                dualCurrency,
                locale,
              );
              const formattedBalance = formatMoney(
                invoice.balanceCents,
                primaryCurrency,
                locale,
              );
              const issuedDate = formatCalendarDateForLocale(
                (invoice.issuedAt ?? invoice.createdAt).slice(0, 10),
                locale,
              );

              return (
                <div
                  key={invoice.id}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-surface-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-text-primary">
                        {invoice.invoiceNumber}
                      </span>
                      <Badge
                        variant={getInvoiceStatusBadgeVariant(invoice.status)}
                        className="shrink-0"
                      >
                        {t(getInvoiceStatusLabelKey(invoice.status))}
                      </Badge>
                    </div>
                    {issuedDate ? (
                      <p className="text-xs text-text-muted">
                        {t('billing.card.issuedOn').replace(
                          '{date}',
                          issuedDate,
                        )}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-3 sm:justify-end shrink-0">
                    <div className="text-left sm:text-right">
                      <p className="text-sm font-bold tabular-nums text-text-primary">
                        {formattedTotal.primaryFormatted}
                      </p>
                      {invoice.status !== 'void' && invoice.balanceCents > 0 ? (
                        <p className="text-xs font-medium tabular-nums text-warning-foreground">
                          {t('billing.patientSection.balanceSummary').replace(
                            '{amount}',
                            formattedBalance,
                          )}
                        </p>
                      ) : null}
                    </div>

                    <Link
                      to={`/billing/${encodeURIComponent(invoice.id)}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface-card px-2.5 text-xs font-medium text-text-primary transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Wallet
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{t('billing.patientSection.viewInvoiceLink')}</span>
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
