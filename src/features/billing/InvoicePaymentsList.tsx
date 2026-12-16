import { Banknote, Lock, Wallet } from 'lucide-react';
import {
  getInvoiceDualCurrencyConfig,
  type InvoiceRecord,
  type PaymentRecord,
} from '@/domain/invoices';
import { formatDualMoney } from '@/domain/money';
import { formatCalendarDateForLocale } from '@/domain/patients';
import { getPaymentMethodLabelKey } from '@/features/billing/billingI18n';
import { useI18n } from '@/i18n';
import { EmptyState } from '@/ui/components/states/EmptyState';
import { Badge } from '@/ui/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/ui/components/ui/card';

export interface InvoicePaymentsListProps {
  readonly invoice: InvoiceRecord;
  readonly payments: readonly PaymentRecord[];
  readonly canViewPayments: boolean;
}

export function InvoicePaymentsList({
  invoice,
  payments,
  canViewPayments,
}: InvoicePaymentsListProps) {
  const { locale, t } = useI18n();

  const primaryCurrency = {
    currencyCode: invoice.currencyCode,
    currencySymbol: invoice.currencySymbol,
  };
  const dualCurrency = getInvoiceDualCurrencyConfig(invoice);

  return (
    <Card className="print:hidden">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Wallet className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span>{t('billing.payment.historyTitle')}</span>
        </CardTitle>
        <CardDescription>
          {t('billing.payment.historyDescription')}
        </CardDescription>
      </CardHeader>

      <CardContent>
        {!canViewPayments ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-muted/40 p-3.5 text-xs text-text-secondary"
          >
            <Lock
              className="mt-0.5 h-4 w-4 shrink-0 text-text-muted"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold text-text-primary">
                {t('billing.payment.historyRestrictedTitle')}
              </p>
              <p className="break-words">
                {t('billing.payment.historyRestrictedDescription')}
              </p>
            </div>
          </div>
        ) : payments.length === 0 ? (
          <EmptyState
            icon={<Banknote className="h-5 w-5" aria-hidden="true" />}
            title={t('billing.payment.historyEmptyTitle')}
            description={t('billing.payment.historyEmptyDescription')}
          />
        ) : (
          <ul className="divide-y divide-border">
            {payments.map((payment) => {
              const formatted = formatDualMoney(
                payment.amountCents,
                primaryCurrency,
                dualCurrency,
                locale,
              );
              const formattedDate = formatCalendarDateForLocale(
                payment.paidAt.slice(0, 10),
                locale,
              );

              return (
                <li
                  key={payment.id}
                  className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default">
                        {t(getPaymentMethodLabelKey(payment.method))}
                      </Badge>
                      <span className="text-xs text-text-muted">
                        {formattedDate ?? payment.paidAt.slice(0, 10)}
                      </span>
                    </div>
                    {payment.reference ? (
                      <p className="text-xs text-text-secondary break-words [overflow-wrap:anywhere]">
                        {t('billing.payment.referencePrefix').replace(
                          '{reference}',
                          payment.reference,
                        )}
                      </p>
                    ) : null}
                  </div>

                  <div className="text-left sm:text-right shrink-0">
                    <p className="text-sm font-bold tabular-nums text-success">
                      {formatted.primaryFormatted}
                    </p>
                    {formatted.secondaryFormatted ? (
                      <p className="text-xs tabular-nums text-text-muted">
                        {t('billing.form.dualCurrencyApprox').replace(
                          '{amount}',
                          formatted.secondaryFormatted,
                        )}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
