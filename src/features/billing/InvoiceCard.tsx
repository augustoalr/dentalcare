import { Calendar, Receipt, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  getInvoiceDualCurrencyConfig,
  type InvoiceRecord,
} from '@/domain/invoices';
import {
  bpsToPercentString,
  formatDualMoney,
  formatMoney,
} from '@/domain/money';
import { formatCalendarDateForLocale } from '@/domain/patients';
import {
  getInvoiceStatusBadgeVariant,
  getInvoiceStatusLabelKey,
} from '@/features/billing/billingI18n';
import { useI18n } from '@/i18n';
import { Badge } from '@/ui/components/ui/badge';
import { Card, CardContent } from '@/ui/components/ui/card';

export interface InvoiceCardProps {
  readonly invoice: InvoiceRecord;
  readonly patientName: string | null;
}

export function InvoiceCard({ invoice, patientName }: InvoiceCardProps) {
  const { locale, t } = useI18n();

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
  const formattedPaid = formatMoney(invoice.paidCents, primaryCurrency, locale);
  const formattedBalance = formatMoney(
    invoice.balanceCents,
    primaryCurrency,
    locale,
  );
  const taxRateDisplay = bpsToPercentString(invoice.taxRateBps);
  const formattedIssued = formatCalendarDateForLocale(
    (invoice.issuedAt ?? invoice.createdAt).slice(0, 10),
    locale,
  );
  const formattedDue = formatCalendarDateForLocale(invoice.dueDate, locale);

  return (
    <Card className="transition-colors hover:border-primary/40">
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/billing/${encodeURIComponent(invoice.id)}`}
                className="inline-flex items-center gap-1.5 rounded text-base font-bold text-text-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Receipt
                  className="h-4 w-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span>{invoice.invoiceNumber}</span>
              </Link>

              <Badge
                variant={getInvoiceStatusBadgeVariant(invoice.status)}
                className="shrink-0"
              >
                {t(getInvoiceStatusLabelKey(invoice.status))}
              </Badge>

              <Badge variant="default" className="shrink-0">
                {t('billing.card.taxSummary')
                  .replace('{label}', invoice.taxLabel)
                  .replace('{rate}', taxRateDisplay)}
              </Badge>

              {invoice.quoteId ? (
                <Badge variant="default" className="shrink-0">
                  {t('billing.card.fromQuoteBadge')}
                </Badge>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-secondary">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="text-xs font-medium text-text-muted">
                  {t('billing.card.patientLabel')}:
                </span>
                <Link
                  to={`/patients/${encodeURIComponent(invoice.patientId)}`}
                  className="font-medium text-primary hover:underline break-words [overflow-wrap:anywhere]"
                >
                  {patientName ?? t('billing.card.unknownPatient')}
                </Link>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
              {formattedIssued ? (
                <span className="inline-flex items-center gap-1">
                  <Calendar
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    {t('billing.card.issuedOn').replace(
                      '{date}',
                      formattedIssued,
                    )}
                  </span>
                </span>
              ) : null}

              <span>
                {formattedDue
                  ? t('billing.card.dueOn').replace('{date}', formattedDue)
                  : t('billing.card.noDueDate')}
              </span>
            </div>
          </div>

          <div className="flex flex-col items-start gap-2 sm:items-end shrink-0">
            <div className="text-left sm:text-right space-y-0.5">
              <p className="text-lg font-bold tabular-nums text-text-primary">
                {formattedTotal.primaryFormatted}
              </p>
              {formattedTotal.secondaryFormatted ? (
                <p className="text-xs font-medium tabular-nums text-text-secondary">
                  {t('billing.form.dualCurrencyApprox').replace(
                    '{amount}',
                    formattedTotal.secondaryFormatted,
                  )}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums sm:justify-end">
                <span className="text-text-muted">
                  {t('billing.card.paidLabel')}:{' '}
                  <strong className="font-semibold text-success">
                    {formattedPaid}
                  </strong>
                </span>
                <span className="text-text-muted">
                  {t('billing.card.balanceLabel')}:{' '}
                  <strong
                    className={
                      invoice.balanceCents > 0 && invoice.status !== 'void'
                        ? 'font-semibold text-warning-foreground'
                        : 'font-semibold text-text-primary'
                    }
                  >
                    {formattedBalance}
                  </strong>
                </span>
              </div>
            </div>

            <Link
              to={`/billing/${encodeURIComponent(invoice.id)}`}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-surface-card px-2.5 text-xs font-medium text-text-primary transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Wallet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('billing.card.viewDetailButton')}</span>
            </Link>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
