import { useMemo, useState, type FormEvent } from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import {
  calculateInvoiceLineTotalCents,
  calculateInvoiceTotalsCents,
  INVOICE_ITEM_CODE_MAX_LENGTH,
  INVOICE_ITEM_DESCRIPTION_MAX_LENGTH,
  INVOICE_ITEM_MAX_QUANTITY,
  INVOICE_MAX_ITEMS,
  INVOICE_NOTES_MAX_LENGTH,
  parseInvoiceQuantityString,
  validateInvoiceFormInput,
  type InvoiceFormFieldErrors,
  type ValidatedInvoiceFormInput,
} from '@/domain/invoices';
import {
  bpsToPercentString,
  centsToInputString,
  formatDualMoney,
  formatExchangeRateDisplay,
  formatMoney,
  getClinicDualCurrencyConfig,
  moneyStringToCents,
} from '@/domain/money';
import type { PatientRecord } from '@/domain/patients';
import {
  getQuoteDualCurrencyConfig,
  type QuoteWithItems,
} from '@/domain/quotes';
import {
  getLocalizedTreatmentName,
  type TreatmentRecord,
} from '@/domain/treatments';
import { useI18n } from '@/i18n';
import type { ClinicSummary } from '@/services/repositories/clinicAccessRepository';
import { InvoiceRepositoryError } from '@/services/repositories/invoiceRepository';
import { Button } from '@/ui/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/ui/components/ui/card';
import { Input } from '@/ui/components/ui/input';

interface EditableInvoiceLine {
  readonly key: string;
  readonly treatmentId: string | null;
  readonly treatmentCode: string;
  readonly description: string;
  readonly quantityText: string;
  readonly unitPriceText: string;
}

export interface InvoiceFormProps {
  readonly clinic: ClinicSummary;
  readonly patients: readonly PatientRecord[];
  readonly activeTreatments: readonly TreatmentRecord[];
  readonly defaultPatientId?: string | null;
  readonly sourceQuote?: QuoteWithItems | null;
  readonly onSubmit: (input: ValidatedInvoiceFormInput) => Promise<void>;
  readonly onCancel: () => void;
}

const EMPTY_FORM_ERRORS: InvoiceFormFieldErrors = Object.freeze({
  patientId: null,
  dueDate: null,
  notes: null,
  itemsList: null,
  itemErrors: Object.freeze([]),
});

let lineKeySequence = 0;
function nextLineKey(): string {
  lineKeySequence += 1;
  return `inv-line-${lineKeySequence}`;
}

export function InvoiceForm({
  clinic,
  patients,
  activeTreatments,
  defaultPatientId,
  sourceQuote,
  onSubmit,
  onCancel,
}: InvoiceFormProps) {
  const { locale, t } = useI18n();

  const [patientId, setPatientId] = useState<string>(() => {
    if (sourceQuote) {
      return sourceQuote.quote.patientId;
    }
    if (
      defaultPatientId &&
      patients.some((patient) => patient.id === defaultPatientId)
    ) {
      return defaultPatientId;
    }
    return '';
  });

  const [dueDate, setDueDate] = useState<string>('');
  const [notes, setNotes] = useState<string>(
    () => sourceQuote?.quote.notes ?? '',
  );
  const [selectedTreatmentId, setSelectedTreatmentId] = useState<string>('');
  const [lines, setLines] = useState<readonly EditableInvoiceLine[]>(() => {
    if (sourceQuote && sourceQuote.items.length > 0) {
      return sourceQuote.items.map((item) => ({
        key: nextLineKey(),
        treatmentId: item.treatmentId,
        treatmentCode: item.treatmentCode ?? '',
        description: item.description,
        quantityText: String(item.quantity),
        unitPriceText: centsToInputString(item.unitPriceCents),
      }));
    }
    return [];
  });

  const [errors, setErrors] =
    useState<InvoiceFormFieldErrors>(EMPTY_FORM_ERRORS);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitErrorKind, setSubmitErrorKind] = useState<
    'none' | 'already_invoiced' | 'generic'
  >('none');

  // If converting an accepted quote, preview with the quote's frozen fiscal/dual-currency snapshot
  const effectiveCurrency = sourceQuote
    ? {
        currencyCode: sourceQuote.quote.currencyCode,
        currencySymbol: sourceQuote.quote.currencySymbol,
      }
    : {
        currencyCode: clinic.currencyCode,
        currencySymbol: clinic.currencySymbol,
      };
  const effectiveTaxRateBps = sourceQuote
    ? sourceQuote.quote.taxRateBps
    : clinic.taxRateBps;
  const effectiveTaxLabel = sourceQuote
    ? sourceQuote.quote.taxLabel
    : clinic.taxLabel;
  const effectiveDualCurrency = sourceQuote
    ? getQuoteDualCurrencyConfig(sourceQuote.quote)
    : getClinicDualCurrencyConfig(clinic);

  const taxRateDisplay = bpsToPercentString(effectiveTaxRateBps);

  const liveTotals = useMemo(() => {
    const validPairs: { quantity: number; unitPriceCents: number }[] = [];
    for (const line of lines) {
      const qty = parseInvoiceQuantityString(line.quantityText);
      const unitCents = moneyStringToCents(line.unitPriceText);
      if (qty !== null && qty >= 1 && unitCents !== null && unitCents >= 0) {
        validPairs.push({ quantity: qty, unitPriceCents: unitCents });
      }
    }

    try {
      return calculateInvoiceTotalsCents(validPairs, effectiveTaxRateBps);
    } catch {
      return null;
    }
  }, [effectiveTaxRateBps, lines]);

  const handleAddFromCatalog = () => {
    if (!selectedTreatmentId || lines.length >= INVOICE_MAX_ITEMS) {
      return;
    }
    const treatment = activeTreatments.find(
      (item) => item.id === selectedTreatmentId,
    );
    if (!treatment) {
      return;
    }

    setLines((prev) => [
      ...prev,
      {
        key: nextLineKey(),
        treatmentId: treatment.id,
        treatmentCode: treatment.code,
        description: getLocalizedTreatmentName(treatment, locale),
        quantityText: '1',
        unitPriceText: centsToInputString(treatment.defaultPriceCents),
      },
    ]);
    setSelectedTreatmentId('');
    setErrors((prev) => ({ ...prev, itemsList: null }));
  };

  const handleAddManualItem = () => {
    if (lines.length >= INVOICE_MAX_ITEMS) {
      return;
    }
    setLines((prev) => [
      ...prev,
      {
        key: nextLineKey(),
        treatmentId: null,
        treatmentCode: '',
        description: '',
        quantityText: '1',
        unitPriceText: '',
      },
    ]);
    setErrors((prev) => ({ ...prev, itemsList: null }));
  };

  const handleUpdateLine = (
    key: string,
    patch: Partial<Omit<EditableInvoiceLine, 'key'>>,
  ) => {
    setLines((prev) =>
      prev.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  };

  const handleRemoveLine = (key: string) => {
    setLines((prev) => prev.filter((line) => line.key !== key));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    setSubmitErrorKind('none');
    const validation = validateInvoiceFormInput(
      {
        patientId,
        quoteId: sourceQuote?.quote.id ?? null,
        dueDate,
        notes,
        items: lines.map((line) => ({
          treatmentId: line.treatmentId,
          treatmentCode: line.treatmentCode,
          description: line.description,
          quantity: parseInvoiceQuantityString(line.quantityText),
          unitPriceCents: moneyStringToCents(line.unitPriceText),
        })),
      },
      effectiveTaxRateBps,
    );

    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    setErrors(EMPTY_FORM_ERRORS);
    setIsSubmitting(true);

    try {
      await onSubmit(validation.value);
    } catch (error) {
      if (
        error instanceof InvoiceRepositoryError &&
        error.reason === 'quote_already_invoiced'
      ) {
        setSubmitErrorKind('already_invoiced');
      } else {
        setSubmitErrorKind('generic');
      }
      setIsSubmitting(false);
    }
  };

  const totalDualFormatted = liveTotals
    ? formatDualMoney(
        liveTotals.totalCents,
        effectiveCurrency,
        effectiveDualCurrency,
        locale,
      )
    : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('billing.form.createTitle')}</CardTitle>
        <CardDescription>{t('billing.form.createDescription')}</CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
          {sourceQuote ? (
            <div
              role="status"
              className="rounded-lg border border-primary/30 bg-primary/5 p-3.5 text-xs text-text-primary space-y-0.5"
            >
              <p className="font-semibold">
                {t('billing.form.fromQuoteBannerTitle').replace(
                  '{number}',
                  sourceQuote.quote.quoteNumber,
                )}
              </p>
              <p className="text-text-secondary break-words">
                {t('billing.form.fromQuoteBannerDescription')}
              </p>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="invoice-patient"
                className="block text-sm font-medium text-text-primary"
              >
                {t('billing.form.patientLabel')}
              </label>
              <select
                id="invoice-patient"
                value={patientId}
                disabled={isSubmitting || Boolean(sourceQuote)}
                onChange={(e) => {
                  setPatientId(e.target.value);
                  if (errors.patientId) {
                    setErrors((prev) => ({ ...prev, patientId: null }));
                  }
                }}
                className="flex h-10 w-full rounded-md border border-input bg-surface-card px-3 py-2 text-sm text-text-primary disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="">{t('billing.form.patientPlaceholder')}</option>
                {patients.map((patient) => (
                  <option key={patient.id} value={patient.id}>
                    {patient.fullName}
                  </option>
                ))}
              </select>
              {errors.patientId ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {t('billing.validation.patientRequired')}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="invoice-due-date"
                className="block text-sm font-medium text-text-primary"
              >
                {t('billing.form.dueDateLabel')}
              </label>
              <Input
                id="invoice-due-date"
                type="date"
                value={dueDate}
                disabled={isSubmitting}
                onChange={(e) => {
                  setDueDate(e.target.value);
                  if (errors.dueDate) {
                    setErrors((prev) => ({ ...prev, dueDate: null }));
                  }
                }}
              />
              <p className="text-xs text-text-muted">
                {t('billing.form.dueDateHint')}
              </p>
              {errors.dueDate ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {t('billing.validation.dueDateInvalid')}
                </p>
              ) : null}
            </div>
          </div>

          {/* Line Items Builder */}
          <div className="space-y-4 rounded-lg border border-border bg-surface-muted/30 p-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-text-primary">
                {t('billing.form.itemsSectionTitle')}
              </h3>
              <p className="text-xs text-text-secondary">
                {t('billing.form.itemsSectionDescription')}
              </p>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              {activeTreatments.length > 0 ? (
                <div className="flex-1 space-y-1">
                  <label
                    htmlFor="invoice-catalog-picker"
                    className="block text-xs font-medium text-text-secondary"
                  >
                    {t('billing.form.catalogPickerLabel')}
                  </label>
                  <select
                    id="invoice-catalog-picker"
                    value={selectedTreatmentId}
                    disabled={isSubmitting}
                    onChange={(e) => setSelectedTreatmentId(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-input bg-surface-card px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">
                      {t('billing.form.catalogPickerPlaceholder')}
                    </option>
                    {activeTreatments.map((treatment) => (
                      <option key={treatment.id} value={treatment.id}>
                        {treatment.code} —{' '}
                        {getLocalizedTreatmentName(treatment, locale)} (
                        {formatMoney(
                          treatment.defaultPriceCents,
                          effectiveCurrency,
                          locale,
                        )}
                        )
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <p className="flex-1 text-xs text-text-muted">
                  {t('billing.form.noActiveTreatmentsHint')}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeTreatments.length > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      isSubmitting ||
                      !selectedTreatmentId ||
                      lines.length >= INVOICE_MAX_ITEMS
                    }
                    onClick={handleAddFromCatalog}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('billing.form.addFromCatalogButton')}</span>
                  </Button>
                ) : null}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isSubmitting || lines.length >= INVOICE_MAX_ITEMS}
                  onClick={handleAddManualItem}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('billing.form.addManualItemButton')}</span>
                </Button>
              </div>
            </div>

            {lines.length === 0 ? (
              <p className="rounded-md border border-dashed border-border bg-surface-card p-4 text-center text-xs text-text-muted">
                {t('billing.form.emptyItemsHint')}
              </p>
            ) : (
              <div className="space-y-3">
                {lines.map((line, index) => {
                  const rowError = errors.itemErrors[index];
                  const qty = parseInvoiceQuantityString(line.quantityText);
                  const unitCents = moneyStringToCents(line.unitPriceText);
                  let rowSubtotal: number | null = null;
                  if (
                    qty !== null &&
                    qty >= 1 &&
                    qty <= INVOICE_ITEM_MAX_QUANTITY &&
                    unitCents !== null &&
                    unitCents >= 0
                  ) {
                    try {
                      rowSubtotal = calculateInvoiceLineTotalCents(
                        qty,
                        unitCents,
                      );
                    } catch {
                      rowSubtotal = null;
                    }
                  }

                  return (
                    <div
                      key={line.key}
                      className="rounded-md border border-border bg-surface-card p-3 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-text-secondary">
                          {t('billing.form.itemRowLabel').replace(
                            '{index}',
                            String(index + 1),
                          )}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isSubmitting}
                          aria-label={t('billing.form.removeItemButton')}
                          onClick={() => handleRemoveLine(line.key)}
                          className="h-7 px-2 text-xs text-danger hover:bg-danger-bg hover:text-danger-foreground"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t('billing.form.removeItemButton')}</span>
                        </Button>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-12">
                        <div className="sm:col-span-2 space-y-1">
                          <label
                            htmlFor={`inv-code-${line.key}`}
                            className="block text-xs font-medium text-text-secondary"
                          >
                            {t('billing.form.itemCodeLabel')}
                          </label>
                          <Input
                            id={`inv-code-${line.key}`}
                            type="text"
                            maxLength={INVOICE_ITEM_CODE_MAX_LENGTH}
                            value={line.treatmentCode}
                            disabled={isSubmitting}
                            placeholder={t('billing.form.itemCodePlaceholder')}
                            onChange={(e) =>
                              handleUpdateLine(line.key, {
                                treatmentCode: e.target.value,
                              })
                            }
                          />
                          {rowError?.treatmentCode ? (
                            <p className="text-[11px] font-medium text-danger">
                              {t('billing.validation.codeTooLong')}
                            </p>
                          ) : null}
                        </div>

                        <div className="sm:col-span-5 space-y-1">
                          <label
                            htmlFor={`inv-desc-${line.key}`}
                            className="block text-xs font-medium text-text-secondary"
                          >
                            {t('billing.form.itemDescriptionLabel')}
                          </label>
                          <Input
                            id={`inv-desc-${line.key}`}
                            type="text"
                            maxLength={INVOICE_ITEM_DESCRIPTION_MAX_LENGTH}
                            value={line.description}
                            disabled={isSubmitting}
                            placeholder={t(
                              'billing.form.itemDescriptionPlaceholder',
                            )}
                            onChange={(e) =>
                              handleUpdateLine(line.key, {
                                description: e.target.value,
                              })
                            }
                          />
                          {rowError?.description ? (
                            <p className="text-[11px] font-medium text-danger">
                              {rowError.description === 'description_required'
                                ? t('billing.validation.descriptionRequired')
                                : t('billing.validation.descriptionTooLong')}
                            </p>
                          ) : null}
                        </div>

                        <div className="sm:col-span-2 space-y-1">
                          <label
                            htmlFor={`inv-qty-${line.key}`}
                            className="block text-xs font-medium text-text-secondary"
                          >
                            {t('billing.form.itemQuantityLabel')}
                          </label>
                          <Input
                            id={`inv-qty-${line.key}`}
                            type="text"
                            inputMode="numeric"
                            value={line.quantityText}
                            disabled={isSubmitting}
                            onChange={(e) =>
                              handleUpdateLine(line.key, {
                                quantityText: e.target.value,
                              })
                            }
                          />
                          {rowError?.quantity ? (
                            <p className="text-[11px] font-medium text-danger">
                              {t('billing.validation.quantityInvalid')}
                            </p>
                          ) : null}
                        </div>

                        <div className="sm:col-span-3 space-y-1">
                          <label
                            htmlFor={`inv-price-${line.key}`}
                            className="block text-xs font-medium text-text-secondary"
                          >
                            {t('billing.form.itemUnitPriceLabel').replace(
                              '{currency}',
                              effectiveCurrency.currencyCode,
                            )}
                          </label>
                          <Input
                            id={`inv-price-${line.key}`}
                            type="text"
                            inputMode="decimal"
                            value={line.unitPriceText}
                            disabled={isSubmitting}
                            onChange={(e) =>
                              handleUpdateLine(line.key, {
                                unitPriceText: e.target.value,
                              })
                            }
                          />
                          {rowError?.unitPriceCents ? (
                            <p className="text-[11px] font-medium text-danger">
                              {t('billing.validation.priceInvalid')}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      {rowSubtotal !== null ? (
                        <div className="flex justify-end text-xs text-text-secondary">
                          <span>
                            {t('billing.form.itemLineTotalLabel')}:{' '}
                            <strong className="font-semibold tabular-nums text-text-primary">
                              {formatMoney(
                                rowSubtotal,
                                effectiveCurrency,
                                locale,
                              )}
                            </strong>
                          </span>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            {errors.itemsList ? (
              <p role="alert" className="text-xs font-medium text-danger">
                {errors.itemsList === 'items_required'
                  ? t('billing.validation.itemsRequired')
                  : errors.itemsList === 'too_many_items'
                    ? t('billing.validation.tooManyItems')
                    : errors.itemsList === 'total_must_be_positive'
                      ? t('billing.validation.totalMustBePositive')
                      : t('billing.validation.subtotalOverflow')}
              </p>
            ) : null}
          </div>

          {/* Notes */}
          <div className="space-y-1.5">
            <label
              htmlFor="invoice-notes"
              className="block text-sm font-medium text-text-primary"
            >
              {t('billing.form.notesLabel')}
            </label>
            <textarea
              id="invoice-notes"
              rows={3}
              maxLength={INVOICE_NOTES_MAX_LENGTH}
              value={notes}
              disabled={isSubmitting}
              placeholder={t('billing.form.notesPlaceholder')}
              onChange={(e) => {
                setNotes(e.target.value);
                if (errors.notes) {
                  setErrors((prev) => ({ ...prev, notes: null }));
                }
              }}
              className="w-full rounded-md border border-input bg-surface-card px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <p className="text-xs text-text-muted">
              {t('billing.form.notesHint')}
            </p>
            {errors.notes ? (
              <p role="alert" className="text-xs font-medium text-danger">
                {t('billing.validation.notesTooLong')}
              </p>
            ) : null}
          </div>

          {/* Live Totals Summary */}
          {liveTotals && totalDualFormatted ? (
            <div className="rounded-lg border border-border bg-surface-muted/40 p-4 space-y-2 text-sm">
              <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                {t('billing.form.summaryTitle')}
              </p>
              <div className="flex items-center justify-between gap-4">
                <span className="text-text-secondary">
                  {t('billing.form.subtotalLabel')}
                </span>
                <span className="font-medium tabular-nums text-text-primary">
                  {formatMoney(
                    liveTotals.subtotalCents,
                    effectiveCurrency,
                    locale,
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-text-secondary">
                  {t('billing.form.taxLabelWithRate')
                    .replace('{label}', effectiveTaxLabel)
                    .replace('{rate}', taxRateDisplay)}
                </span>
                <span className="font-medium tabular-nums text-text-primary">
                  {formatMoney(liveTotals.taxCents, effectiveCurrency, locale)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-border pt-2 text-base font-bold text-text-primary">
                <span>{t('billing.form.totalLabel')}</span>
                <span className="tabular-nums">
                  {totalDualFormatted.primaryFormatted}
                </span>
              </div>
              {effectiveDualCurrency && totalDualFormatted.secondaryFormatted ? (
                <div className="flex flex-col gap-0.5 text-xs text-text-secondary sm:flex-row sm:items-center sm:justify-between">
                  <span>
                    {t('billing.form.dualCurrencyRateLabel').replace(
                      '{rate}',
                      formatExchangeRateDisplay(
                        effectiveCurrency.currencyCode,
                        effectiveDualCurrency.secondaryCurrencySymbol,
                        effectiveDualCurrency.exchangeRateMicros,
                        locale,
                      ),
                    )}
                  </span>
                  <span className="font-semibold tabular-nums text-text-primary">
                    {t('billing.form.dualCurrencyApprox').replace(
                      '{amount}',
                      totalDualFormatted.secondaryFormatted,
                    )}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Immutable Accounting Lock Warning */}
          <div className="flex items-start gap-2.5 rounded-lg border border-warning-border bg-warning-bg p-3.5 text-xs text-warning-foreground">
            <Lock
              className="mt-0.5 h-4 w-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <p className="min-w-0 break-words">
              {t('billing.form.immutableNotice')}
            </p>
          </div>

          {submitErrorKind !== 'none' ? (
            <div
              role="alert"
              className="rounded-lg border border-danger-border bg-danger-bg p-3 text-xs text-danger-foreground"
            >
              <p className="font-semibold">
                {t('billing.form.submitErrorTitle')}
              </p>
              <p className="mt-0.5 text-danger-foreground/90">
                {submitErrorKind === 'already_invoiced'
                  ? t('billing.form.quoteAlreadyInvoicedDescription')
                  : t('billing.form.submitErrorDescription')}
              </p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={onCancel}
            >
              {t('billing.form.cancelButton')}
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? t('billing.form.submittingButton')
                : t('billing.form.submitButton')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
