import {
  bpsToPercentString,
  formatDualMoney,
  formatExchangeRateDisplay,
  formatMoney,
} from '@/domain/money';
import { formatCalendarDateForLocale } from '@/domain/patients';
import {
  getQuoteDualCurrencyConfig,
  type QuoteItemRecord,
  type QuoteRecord,
} from '@/domain/quotes';
import {
  getQuoteStatusBadgeVariant,
  getQuoteStatusLabelKey,
} from '@/features/quotes/quoteI18n';
import { useI18n } from '@/i18n';
import { Badge } from '@/ui/components/ui/badge';

/**
 * Contact-only patient summary for printable quotes.
 * PRIVACY BY DESIGN: NEVER accepts or displays `medicalAlerts` or clinical notes.
 */
export interface PrintableQuotePatientContact {
  readonly fullName: string;
  readonly phone: string | null;
  readonly email: string | null;
}

export interface QuotePrintableSheetProps {
  readonly clinicName: string;
  readonly quote: QuoteRecord;
  readonly items: readonly QuoteItemRecord[];
  readonly patient: PrintableQuotePatientContact | null;
  readonly dentistName: string | null;
}

export function QuotePrintableSheet({
  clinicName,
  quote,
  items,
  patient,
  dentistName,
}: QuotePrintableSheetProps) {
  const { locale, t } = useI18n();

  const primaryCurrency = {
    currencyCode: quote.currencyCode,
    currencySymbol: quote.currencySymbol,
  };
  const dualCurrency = getQuoteDualCurrencyConfig(quote);
  const taxRateDisplay = bpsToPercentString(quote.taxRateBps);

  const subtotalFormatted = formatMoney(
    quote.subtotalCents,
    primaryCurrency,
    locale,
  );
  const taxFormatted = formatMoney(quote.taxCents, primaryCurrency, locale);
  const totalFormatted = formatDualMoney(
    quote.totalCents,
    primaryCurrency,
    dualCurrency,
    locale,
  );

  const issuedDate = formatCalendarDateForLocale(
    quote.createdAt.slice(0, 10),
    locale,
  );
  const validUntilDate = formatCalendarDateForLocale(quote.validUntil, locale);

  return (
    <article
      aria-label={`${t('quotes.print.documentTitle')} ${quote.quoteNumber}`}
      className="rounded-lg border border-border bg-surface-card p-5 shadow-xs sm:p-8 print:rounded-none print:border-0 print:p-0 print:shadow-none"
    >
      {/* Document Header */}
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            {t('quotes.print.documentTitle')}
          </p>
          <h2 className="text-2xl font-bold tracking-tight text-text-primary break-words [overflow-wrap:anywhere]">
            {clinicName}
          </h2>
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs sm:text-right shrink-0">
          <div>
            <dt className="text-text-muted">
              {t('quotes.print.quoteNumberLabel')}
            </dt>
            <dd className="text-base font-bold text-text-primary">
              {quote.quoteNumber}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">{t('quotes.print.statusLabel')}</dt>
            <dd className="mt-0.5">
              <Badge variant={getQuoteStatusBadgeVariant(quote.status)}>
                {t(getQuoteStatusLabelKey(quote.status))}
              </Badge>
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">
              {t('quotes.print.issuedDateLabel')}
            </dt>
            <dd className="font-medium text-text-primary">
              {issuedDate ?? quote.createdAt.slice(0, 10)}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">
              {t('quotes.print.validUntilLabel')}
            </dt>
            <dd className="font-medium text-text-primary">
              {validUntilDate ?? t('quotes.card.noValidUntil')}
            </dd>
          </div>
        </dl>
      </header>

      {/* Patient Contact & Responsible Dentist (ZERO medical alerts or clinical notes) */}
      <section className="mt-5 grid gap-4 border-b border-border pb-5 sm:grid-cols-2">
        <div className="min-w-0 space-y-1 text-sm">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-text-muted">
            {t('quotes.print.patientSectionTitle')}
          </h3>
          <p className="font-semibold text-text-primary break-words [overflow-wrap:anywhere]">
            {patient?.fullName ?? t('quotes.card.unknownPatient')}
          </p>
          <p className="text-xs text-text-secondary break-words">
            <span className="font-medium text-text-muted">
              {t('quotes.print.phoneLabel')}:{' '}
            </span>
            {patient?.phone ?? t('quotes.print.notProvided')}
          </p>
          <p className="text-xs text-text-secondary break-words [overflow-wrap:anywhere]">
            <span className="font-medium text-text-muted">
              {t('quotes.print.emailLabel')}:{' '}
            </span>
            {patient?.email ?? t('quotes.print.notProvided')}
          </p>
        </div>

        <div className="min-w-0 space-y-1 text-sm">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-text-muted">
            {t('quotes.print.dentistSectionTitle')}
          </h3>
          <p className="font-semibold text-text-primary break-words [overflow-wrap:anywhere]">
            {dentistName ?? t('quotes.card.unknownDentist')}
          </p>
        </div>
      </section>

      {/* Line Items Table */}
      <section className="mt-5 overflow-x-auto">
        {items.length === 0 ? (
          <p className="py-4 text-sm text-text-muted">
            {t('quotes.print.noItems')}
          </p>
        ) : (
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase tracking-wider text-text-muted">
                <th scope="col" className="py-2.5 pr-3">
                  {t('quotes.print.colCode')}
                </th>
                <th scope="col" className="py-2.5 pr-3">
                  {t('quotes.print.colDescription')}
                </th>
                <th scope="col" className="py-2.5 px-2 text-right">
                  {t('quotes.print.colQty')}
                </th>
                <th scope="col" className="py-2.5 px-2 text-right">
                  {t('quotes.print.colUnitPrice')}
                </th>
                <th scope="col" className="py-2.5 pl-2 text-right">
                  {t('quotes.print.colLineTotal')}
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

      {/* Exact Totals Breakdown + Frozen Dual Currency Snapshot */}
      <section className="mt-6 flex justify-end border-t border-border pt-5">
        <div className="w-full max-w-sm space-y-2 text-sm">
          <div className="flex items-center justify-between gap-4">
            <span className="text-text-secondary">
              {t('quotes.print.subtotalLabel')}
            </span>
            <span className="font-medium tabular-nums text-text-primary">
              {subtotalFormatted}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="text-text-secondary">
              {t('quotes.print.taxLabel')
                .replace('{label}', quote.taxLabel)
                .replace('{rate}', taxRateDisplay)}
            </span>
            <span className="font-medium tabular-nums text-text-primary">
              {taxFormatted}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-border pt-2.5 text-base font-bold text-text-primary">
            <span>{t('quotes.print.totalLabel')}</span>
            <span className="tabular-nums">{totalFormatted.primaryFormatted}</span>
          </div>

          {dualCurrency && totalFormatted.secondaryFormatted ? (
            <div className="mt-2 rounded-md border border-border bg-surface-muted/50 p-3 text-xs space-y-1 print:bg-surface-card">
              <div className="flex items-center justify-between gap-3 font-semibold text-text-primary">
                <span>
                  {t('quotes.print.secondaryEquivalentLabel').replace(
                    '{currency}',
                    dualCurrency.secondaryCurrencyCode,
                  )}
                </span>
                <span className="tabular-nums">
                  {t('quotes.form.dualCurrencyApprox').replace(
                    '{amount}',
                    totalFormatted.secondaryFormatted,
                  )}
                </span>
              </div>
              <p className="text-text-muted break-words">
                {t('quotes.print.frozenDualCurrencyNote').replace(
                  '{rate}',
                  formatExchangeRateDisplay(
                    quote.currencyCode,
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

      {/* Notes & Conditions */}
      {quote.notes ? (
        <section className="mt-6 border-t border-border pt-4 space-y-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-text-muted">
            {t('quotes.print.notesTitle')}
          </h3>
          <p className="whitespace-pre-line text-sm text-text-secondary break-words [overflow-wrap:anywhere]">
            {quote.notes}
          </p>
        </section>
      ) : null}

      {/* Snapshot Audit Footer */}
      <footer className="mt-6 border-t border-border pt-3 text-xs text-text-muted">
        <p className="break-words">
          {t('quotes.print.footerNote')
            .replace('{date}', issuedDate ?? quote.createdAt.slice(0, 10))
            .replace('{number}', quote.quoteNumber)}
        </p>
      </footer>
    </article>
  );
}
