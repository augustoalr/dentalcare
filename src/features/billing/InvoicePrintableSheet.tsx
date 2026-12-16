import {
  getInvoiceDualCurrencyConfig,
  type InvoiceItemRecord,
  type InvoiceRecord,
} from '@/domain/invoices';
import {
  bpsToPercentString,
  formatDualMoney,
  formatExchangeRateDisplay,
  formatMoney,
} from '@/domain/money';
import { formatCalendarDateForLocale } from '@/domain/patients';
import {
  getInvoiceStatusBadgeVariant,
  getInvoiceStatusLabelKey,
} from '@/features/billing/billingI18n';
import { useI18n } from '@/i18n';
import { Badge } from '@/ui/components/ui/badge';

/**
 * Contact-only patient summary for printable invoices.
 * PRIVACY BY DESIGN: NEVER accepts or displays `medicalAlerts` or clinical notes.
 */
export interface PrintableInvoicePatientContact {
  readonly fullName: string;
  readonly phone: string | null;
  readonly email: string | null;
}

export interface InvoicePrintableSheetProps {
  readonly clinicName: string;
  readonly invoice: InvoiceRecord;
  readonly items: readonly InvoiceItemRecord[];
  readonly patient: PrintableInvoicePatientContact | null;
}

export function InvoicePrintableSheet({
  clinicName,
  invoice,
  items,
  patient,
}: InvoicePrintableSheetProps) {
  const { locale, t } = useI18n();

  const primaryCurrency = {
    currencyCode: invoice.currencyCode,
    currencySymbol: invoice.currencySymbol,
  };
  const dualCurrency = getInvoiceDualCurrencyConfig(invoice);
  const taxRateDisplay = bpsToPercentString(invoice.taxRateBps);

  const subtotalFormatted = formatMoney(
    invoice.subtotalCents,
    primaryCurrency,
    locale,
  );
  const taxFormatted = formatMoney(invoice.taxCents, primaryCurrency, locale);
  const totalFormatted = formatDualMoney(
    invoice.totalCents,
    primaryCurrency,
    dualCurrency,
    locale,
  );
  const paidFormatted = formatMoney(invoice.paidCents, primaryCurrency, locale);
  const balanceFormatted = formatDualMoney(
    invoice.balanceCents,
    primaryCurrency,
    dualCurrency,
    locale,
  );

  const issuedDate = formatCalendarDateForLocale(
    (invoice.issuedAt ?? invoice.createdAt).slice(0, 10),
    locale,
  );
  const dueDate = formatCalendarDateForLocale(invoice.dueDate, locale);
  const isVoid = invoice.status === 'void';

  return (
    <article
      aria-label={`${t('billing.print.documentTitle')} ${invoice.invoiceNumber}`}
      className="relative rounded-lg border border-border bg-surface-card p-5 shadow-xs sm:p-8 print:rounded-none print:border-0 print:p-0 print:shadow-none"
    >
      {isVoid ? (
        <div
          role="status"
          className="mb-5 flex items-center justify-center rounded-md border-2 border-danger bg-danger-bg px-4 py-2 text-center"
        >
          <span className="text-lg font-extrabold tracking-widest uppercase text-danger">
            {t('billing.print.voidWatermark')}
          </span>
        </div>
      ) : null}

      {/* Document Header */}
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            {t('billing.print.documentTitle')}
          </p>
          <h2 className="text-2xl font-bold tracking-tight text-text-primary break-words [overflow-wrap:anywhere]">
            {clinicName}
          </h2>
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs sm:text-right shrink-0">
          <div>
            <dt className="text-text-muted">
              {t('billing.print.invoiceNumberLabel')}
            </dt>
            <dd className="text-base font-bold text-text-primary">
              {invoice.invoiceNumber}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">
              {t('billing.print.statusLabel')}
            </dt>
            <dd className="mt-0.5">
              <Badge variant={getInvoiceStatusBadgeVariant(invoice.status)}>
                {t(getInvoiceStatusLabelKey(invoice.status))}
              </Badge>
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">
              {t('billing.print.issuedDateLabel')}
            </dt>
            <dd className="font-medium text-text-primary">
              {issuedDate ?? (invoice.issuedAt ?? invoice.createdAt).slice(0, 10)}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">
              {t('billing.print.dueDateLabel')}
            </dt>
            <dd className="font-medium text-text-primary">
              {dueDate ?? t('billing.card.noDueDate')}
            </dd>
          </div>
        </dl>
      </header>

      {/* Patient Contact ONLY (ZERO medical alerts or clinical notes) */}
      <section className="mt-5 border-b border-border pb-5">
        <div className="min-w-0 space-y-1 text-sm">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-text-muted">
            {t('billing.print.patientSectionTitle')}
          </h3>
          <p className="font-semibold text-text-primary break-words [overflow-wrap:anywhere]">
            {patient?.fullName ?? t('billing.card.unknownPatient')}
          </p>
          <p className="text-xs text-text-secondary break-words">
            <span className="font-medium text-text-muted">
              {t('billing.print.phoneLabel')}:{' '}
            </span>
            {patient?.phone ?? t('billing.print.notProvided')}
          </p>
          <p className="text-xs text-text-secondary break-words [overflow-wrap:anywhere]">
            <span className="font-medium text-text-muted">
              {t('billing.print.emailLabel')}:{' '}
            </span>
            {patient?.email ?? t('billing.print.notProvided')}
          </p>
        </div>
      </section>

      {/* Line Items Table */}
      <section className="mt-5 overflow-x-auto">
        {items.length === 0 ? (
          <p className="py-4 text-sm text-text-muted">
            {t('billing.print.noItems')}
          </p>
        ) : (
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase tracking-wider text-text-muted">
                <th scope="col" className="py-2.5 pr-3">
                  {t('billing.print.colCode')}
                </th>
                <th scope="col" className="py-2.5 pr-3">
                  {t('billing.print.colDescription')}
                </th>
                <th scope="col" className="py-2.5 px-2 text-right">
                  {t('billing.print.colQty')}
                </th>
                <th scope="col" className="py-2.5 px-2 text-right">
                  {t('billing.print.colUnitPrice')}
                </th>
                <th scope="col" className="py-2.5 pl-2 text-right">
                  {t('billing.print.colLineTotal')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="py-3 pr-3 align-top text-xs font-mono text-text-muted whitespace-nowrap">
                    {item.treatmentCode ?? '—'}
                  </td>
                  <td className="py-3 pr-3 align-top text-text-primary break-words [overflow-wrap:anywhere]">
                    {item.description}
                  </td>
                  <td className="py-3 px-2 align-top text-right tabular-nums text-text-secondary whitespace-nowrap">
                    {item.quantity}
                  </td>
                  <td className="py-3 px-2 align-top text-right tabular-nums text-text-secondary whitespace-nowrap">
                    {formatMoney(item.unitPriceCents, primaryCurrency, locale)}
                  </td>
                  <td className="py-3 pl-2 align-top text-right font-medium tabular-nums text-text-primary whitespace-nowrap">
                    {formatMoney(item.lineTotalCents, primaryCurrency, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Exact Totals, Paid, Balance Due + Frozen Dual Currency Snapshot */}
      <section className="mt-6 flex justify-end border-t border-border pt-5">
        <div className="w-full max-w-sm space-y-2 text-sm">
          <div className="flex items-center justify-between gap-4">
            <span className="text-text-secondary">
              {t('billing.print.subtotalLabel')}
            </span>
            <span className="font-medium tabular-nums text-text-primary">
              {subtotalFormatted}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="text-text-secondary">
              {t('billing.print.taxLabel')
                .replace('{label}', invoice.taxLabel)
                .replace('{rate}', taxRateDisplay)}
            </span>
            <span className="font-medium tabular-nums text-text-primary">
              {taxFormatted}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-border pt-2.5 text-base font-bold text-text-primary">
            <span>{t('billing.print.totalLabel')}</span>
            <span className="tabular-nums">
              {totalFormatted.primaryFormatted}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4 text-sm">
            <span className="text-text-secondary">
              {t('billing.print.paidLabel')}
            </span>
            <span className="font-semibold tabular-nums text-success">
              {paidFormatted}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-border pt-2 text-base font-bold text-text-primary">
            <span>{t('billing.print.balanceLabel')}</span>
            <span className="tabular-nums">
              {balanceFormatted.primaryFormatted}
            </span>
          </div>

          {dualCurrency && totalFormatted.secondaryFormatted ? (
            <div className="mt-2 rounded-md border border-border bg-surface-muted/50 p-3 text-xs space-y-1 print:bg-surface-card">
              <div className="flex items-center justify-between gap-3 font-semibold text-text-primary">
                <span>
                  {t('billing.print.secondaryEquivalentLabel').replace(
                    '{currency}',
                    dualCurrency.secondaryCurrencyCode,
                  )}
                </span>
                <span className="tabular-nums">
                  {t('billing.form.dualCurrencyApprox').replace(
                    '{amount}',
                    totalFormatted.secondaryFormatted,
                  )}
                </span>
              </div>
              <p className="text-text-muted break-words">
                {t('billing.print.frozenDualCurrencyNote').replace(
                  '{rate}',
                  formatExchangeRateDisplay(
                    invoice.currencyCode,
                    dualCurrency.secondaryCurrencySymbol,
                    dualCurrency.exchangeRateMicros,
                    locale,
                  ),
                )}
              </p>
            </div>
          ) : null}
        </div>
      </section>

      {/* Notes */}
      {invoice.notes ? (
        <section className="mt-6 border-t border-border pt-4 space-y-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-text-muted">
            {t('billing.print.notesTitle')}
          </h3>
          <p className="whitespace-pre-line text-sm text-text-secondary break-words [overflow-wrap:anywhere]">
            {invoice.notes}
          </p>
        </section>
      ) : null}

      {/* Audit Footer */}
      <footer className="mt-6 border-t border-border pt-3 text-xs text-text-muted">
        <p className="break-words">
          {t('billing.print.footerNote')
            .replace('{number}', invoice.invoiceNumber)
            .replace(
              '{date}',
              issuedDate ??
                (invoice.issuedAt ?? invoice.createdAt).slice(0, 10),
            )}
        </p>
      </footer>
    </article>
  );
}
