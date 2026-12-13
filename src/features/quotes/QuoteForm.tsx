import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Info,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ClinicProvider } from '@/domain/appointments';
import {
  bpsToPercentString,
  centsToInputString,
  formatDualMoney,
  formatExchangeRateDisplay,
  formatMoney,
  getClinicDualCurrencyConfig,
  moneyStringToCents,
  type DualCurrencyConfig,
} from '@/domain/money';
import type { PatientRecord } from '@/domain/patients';
import {
  calculateQuoteLineTotalCents,
  calculateQuoteTotalsCents,
  getDefaultQuoteValidUntil,
  getQuoteDualCurrencyConfig,
  parseQuoteQuantityString,
  QUOTE_ITEM_CODE_MAX_LENGTH,
  QUOTE_ITEM_DESCRIPTION_MAX_LENGTH,
  QUOTE_MAX_ITEMS,
  QUOTE_NOTES_MAX_LENGTH,
  validateQuoteFormInput,
  type QuoteFormFieldErrors,
  type QuoteItemFieldErrors,
  type QuoteWithItems,
  type ValidatedQuoteFormInput,
} from '@/domain/quotes';
import {
  getLocalizedTreatmentName,
  type TreatmentRecord,
} from '@/domain/treatments';
import { useI18n, type TranslationKey } from '@/i18n';
import type { ClinicSummary } from '@/services/repositories/clinicAccessRepository';
import { Button } from '@/ui/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/ui/components/ui/card';
import { Input } from '@/ui/components/ui/input';
import { Label } from '@/ui/components/ui/label';
import { Select } from '@/ui/components/ui/select';
import { Textarea } from '@/ui/components/ui/textarea';

interface EditableLineItem {
  readonly key: string;
  readonly id?: string;
  readonly treatmentId: string | null;
  readonly treatmentCode: string;
  readonly description: string;
  readonly quantityText: string;
  readonly unitPriceText: string;
}

export interface QuoteFormProps {
  readonly mode: 'create' | 'edit';
  readonly clinic: ClinicSummary;
  readonly patients: readonly PatientRecord[];
  readonly providers: readonly ClinicProvider[];
  readonly activeTreatments: readonly TreatmentRecord[];
  readonly preselectedPatientId?: string;
  readonly defaultDentistId?: string;
  readonly initialQuoteWithItems?: QuoteWithItems;
  readonly onSubmit: (input: ValidatedQuoteFormInput) => Promise<void>;
  readonly onCancel: () => void;
}

let nextLocalRowCounter = 1;
function createLocalRowKey(): string {
  return `quote-line-${nextLocalRowCounter++}`;
}

function getItemDescriptionErrorKey(
  code: QuoteItemFieldErrors['description'],
): TranslationKey | null {
  if (code === 'description_required') {
    return 'quotes.validation.descriptionRequired';
  }
  if (code === 'description_too_long') {
    return 'quotes.validation.descriptionTooLong';
  }
  return null;
}

function getItemsListErrorKey(
  code: QuoteFormFieldErrors['itemsList'],
): TranslationKey | null {
  if (code === 'items_required') {
    return 'quotes.validation.itemsRequired';
  }
  if (code === 'too_many_items') {
    return 'quotes.validation.tooManyItems';
  }
  if (code === 'subtotal_overflow') {
    return 'quotes.validation.subtotalOverflow';
  }
  return null;
}

export function QuoteForm({
  mode,
  clinic,
  patients,
  providers,
  activeTreatments,
  preselectedPatientId,
  defaultDentistId,
  initialQuoteWithItems,
  onSubmit,
  onCancel,
}: QuoteFormProps) {
  const { locale, t } = useI18n();

  const initialQuote = initialQuoteWithItems?.quote;

  const [patientId, setPatientId] = useState<string>(() => {
    if (initialQuote) {
      return initialQuote.patientId;
    }
    if (
      preselectedPatientId &&
      patients.some((patient) => patient.id === preselectedPatientId)
    ) {
      return preselectedPatientId;
    }
    return patients[0]?.id ?? '';
  });

  const [dentistId, setDentistId] = useState<string>(() => {
    if (initialQuote) {
      return initialQuote.dentistId;
    }
    if (
      defaultDentistId &&
      providers.some((provider) => provider.id === defaultDentistId)
    ) {
      return defaultDentistId;
    }
    return providers[0]?.id ?? '';
  });

  const [validUntil, setValidUntil] = useState<string>(() =>
    initialQuote
      ? (initialQuote.validUntil ?? '')
      : getDefaultQuoteValidUntil(),
  );

  const [notes, setNotes] = useState<string>(() => initialQuote?.notes ?? '');

  const [selectedTreatmentId, setSelectedTreatmentId] = useState<string>(
    () => activeTreatments[0]?.id ?? '',
  );

  const [items, setItems] = useState<readonly EditableLineItem[]>(() => {
    if (initialQuoteWithItems) {
      return initialQuoteWithItems.items.map((item) => ({
        key: createLocalRowKey(),
        id: item.id,
        treatmentId: item.treatmentId,
        treatmentCode: item.treatmentCode ?? '',
        description: item.description,
        quantityText: String(item.quantity),
        unitPriceText: centsToInputString(item.unitPriceCents),
      }));
    }
    return [];
  });

  const [fieldErrors, setFieldErrors] = useState<QuoteFormFieldErrors | null>(
    null,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasSubmitError, setHasSubmitError] = useState(false);

  const effectiveCurrencyCode =
    initialQuote?.currencyCode ?? clinic.currencyCode;
  const effectiveCurrencySymbol =
    initialQuote?.currencySymbol ?? clinic.currencySymbol;
  const effectiveTaxRateBps = initialQuote?.taxRateBps ?? clinic.taxRateBps;
  const effectiveTaxLabel = initialQuote?.taxLabel ?? clinic.taxLabel;

  const effectiveDualCurrency: DualCurrencyConfig | null = useMemo(
    () =>
      initialQuote
        ? getQuoteDualCurrencyConfig(initialQuote)
        : getClinicDualCurrencyConfig(clinic),
    [clinic, initialQuote],
  );

  const primaryCurrencyConfig = useMemo(
    () => ({
      currencyCode: effectiveCurrencyCode,
      currencySymbol: effectiveCurrencySymbol,
    }),
    [effectiveCurrencyCode, effectiveCurrencySymbol],
  );

  const taxRateDisplay = bpsToPercentString(effectiveTaxRateBps);

  // Live exact BigInt calculation for all currently valid rows
  const liveTotals = useMemo(() => {
    const validPairs: { readonly quantity: number; readonly unitPriceCents: number }[] = [];
    for (const row of items) {
      const qty = parseQuoteQuantityString(row.quantityText);
      const price = moneyStringToCents(row.unitPriceText);
      if (qty !== null && qty >= 1 && qty <= 1000 && price !== null) {
        validPairs.push({ quantity: qty, unitPriceCents: price });
      }
    }

    try {
      return calculateQuoteTotalsCents(validPairs, effectiveTaxRateBps);
    } catch {
      return null;
    }
  }, [effectiveTaxRateBps, items]);

  const handleAddFromCatalog = () => {
    if (items.length >= QUOTE_MAX_ITEMS) {
      return;
    }

    const treatment = activeTreatments.find(
      (entry) => entry.id === selectedTreatmentId,
    );
    if (!treatment) {
      return;
    }

    const nextRow: EditableLineItem = {
      key: createLocalRowKey(),
      treatmentId: treatment.id,
      treatmentCode: treatment.code,
      description: getLocalizedTreatmentName(treatment, locale),
      quantityText: '1',
      unitPriceText: centsToInputString(treatment.defaultPriceCents),
    };

    setItems((prev) => [...prev, nextRow]);
    setFieldErrors(null);
  };

  const handleAddManualItem = () => {
    if (items.length >= QUOTE_MAX_ITEMS) {
      return;
    }

    const nextRow: EditableLineItem = {
      key: createLocalRowKey(),
      treatmentId: null,
      treatmentCode: '',
      description: '',
      quantityText: '1',
      unitPriceText: '0.00',
    };

    setItems((prev) => [...prev, nextRow]);
    setFieldErrors(null);
  };

  const handleUpdateRow = (
    rowKey: string,
    patch: Partial<
      Pick<
        EditableLineItem,
        'treatmentCode' | 'description' | 'quantityText' | 'unitPriceText'
      >
    >,
  ) => {
    setItems((prev) =>
      prev.map((row) => (row.key === rowKey ? { ...row, ...patch } : row)),
    );
  };

  const handleRemoveRow = (rowKey: string) => {
    setItems((prev) => prev.filter((row) => row.key !== rowKey));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    setHasSubmitError(false);

    const validation = validateQuoteFormInput({
      patientId,
      dentistId,
      validUntil,
      notes,
      items: items.map((row) => ({
        ...(row.id ? { id: row.id } : {}),
        treatmentId: row.treatmentId,
        treatmentCode: row.treatmentCode,
        description: row.description,
        quantity: parseQuoteQuantityString(row.quantityText),
        unitPriceCents: moneyStringToCents(row.unitPriceText),
      })),
    });

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }

    setFieldErrors(null);
    setIsSubmitting(true);

    try {
      await onSubmit(validation.value);
    } catch {
      setHasSubmitError(true);
      setIsSubmitting(false);
    }
  };

  const liveTotalDual = liveTotals
    ? formatDualMoney(
        liveTotals.totalCents,
        primaryCurrencyConfig,
        effectiveDualCurrency,
        locale,
      )
    : null;

  const itemsListErrorKey = fieldErrors
    ? getItemsListErrorKey(fieldErrors.itemsList)
    : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {mode === 'edit' && initialQuote
            ? t('quotes.form.editTitle').replace(
                '{number}',
                initialQuote.quoteNumber,
              )
            : t('quotes.form.createTitle')}
        </CardTitle>
        <CardDescription>
          {mode === 'edit'
            ? t('quotes.form.editDescription')
            : t('quotes.form.createDescription')}
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-6" noValidate>
          {hasSubmitError ? (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-lg border border-danger-border bg-danger-bg p-3.5 text-danger-foreground"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-danger"
                aria-hidden="true"
              />
              <div className="min-w-0 space-y-0.5 text-xs">
                <p className="font-semibold">
                  {t('quotes.form.submitErrorTitle')}
                </p>
                <p className="text-danger-foreground/90 break-words">
                  {t('quotes.form.submitErrorDescription')}
                </p>
              </div>
            </div>
          ) : null}

          {/* Header fields: patient, dentist, valid_until */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="quote-patient-select">
                {t('quotes.form.patientLabel')}
              </Label>
              <Select
                id="quote-patient-select"
                value={patientId}
                disabled={mode === 'edit' || isSubmitting}
                aria-invalid={fieldErrors?.patientId ? true : undefined}
                onChange={(event) => setPatientId(event.target.value)}
              >
                <option value="">{t('quotes.form.patientPlaceholder')}</option>
                {patients.map((patient) => (
                  <option key={patient.id} value={patient.id}>
                    {patient.fullName}
                  </option>
                ))}
              </Select>
              {fieldErrors?.patientId ? (
                <p role="alert" className="text-xs text-danger">
                  {t('quotes.validation.patientRequired')}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="quote-dentist-select">
                {t('quotes.form.dentistLabel')}
              </Label>
              <Select
                id="quote-dentist-select"
                value={dentistId}
                disabled={isSubmitting}
                aria-invalid={fieldErrors?.dentistId ? true : undefined}
                onChange={(event) => setDentistId(event.target.value)}
              >
                <option value="">{t('quotes.form.dentistPlaceholder')}</option>
                {providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.fullName}
                  </option>
                ))}
              </Select>
              {fieldErrors?.dentistId ? (
                <p role="alert" className="text-xs text-danger">
                  {t('quotes.validation.dentistRequired')}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="quote-valid-until">
                {t('quotes.form.validUntilLabel')}
              </Label>
              <Input
                id="quote-valid-until"
                type="date"
                value={validUntil}
                disabled={isSubmitting}
                aria-invalid={fieldErrors?.validUntil ? true : undefined}
                onChange={(event) => setValidUntil(event.target.value)}
              />
              <p className="text-xs text-text-muted">
                {t('quotes.form.validUntilHint')}
              </p>
              {fieldErrors?.validUntil ? (
                <p role="alert" className="text-xs text-danger">
                  {t('quotes.validation.validUntilInvalid')}
                </p>
              ) : null}
            </div>
          </div>

          {/* Line items builder */}
          <div className="space-y-4 rounded-lg border border-border bg-surface-muted/30 p-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-text-primary">
                {t('quotes.form.itemsSectionTitle')}
              </h3>
              <p className="text-xs text-text-secondary">
                {t('quotes.form.itemsSectionDescription')}
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              {activeTreatments.length > 0 ? (
                <>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Label htmlFor="quote-catalog-picker">
                      {t('quotes.form.catalogPickerLabel')}
                    </Label>
                    <Select
                      id="quote-catalog-picker"
                      value={selectedTreatmentId}
                      disabled={isSubmitting || items.length >= QUOTE_MAX_ITEMS}
                      onChange={(event) =>
                        setSelectedTreatmentId(event.target.value)
                      }
                    >
                      {activeTreatments.map((treatment) => (
                        <option key={treatment.id} value={treatment.id}>
                          {`${treatment.code} — ${getLocalizedTreatmentName(treatment, locale)} (${formatMoney(treatment.defaultPriceCents, primaryCurrencyConfig, locale)})`}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={
                      isSubmitting ||
                      !selectedTreatmentId ||
                      items.length >= QUOTE_MAX_ITEMS
                    }
                    onClick={handleAddFromCatalog}
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    <span>{t('quotes.form.addFromCatalogButton')}</span>
                  </Button>
                </>
              ) : (
                <p className="flex-1 text-xs text-text-muted">
                  {t('quotes.form.noActiveTreatmentsHint')}
                </p>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSubmitting || items.length >= QUOTE_MAX_ITEMS}
                onClick={handleAddManualItem}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{t('quotes.form.addManualItemButton')}</span>
              </Button>
            </div>

            {itemsListErrorKey ? (
              <p role="alert" className="text-xs font-medium text-danger">
                {t(itemsListErrorKey)}
              </p>
            ) : null}

            {items.length === 0 ? (
              <p className="rounded-md border border-dashed border-border bg-surface-card p-4 text-center text-xs text-text-muted">
                {t('quotes.form.emptyItemsHint')}
              </p>
            ) : (
              <div className="space-y-3">
                {items.map((row, index) => {
                  const rowError = fieldErrors?.itemErrors[index] ?? null;
                  const descriptionErrKey = rowError
                    ? getItemDescriptionErrorKey(rowError.description)
                    : null;
                  const parsedQty = parseQuoteQuantityString(row.quantityText);
                  const parsedPrice = moneyStringToCents(row.unitPriceText);
                  let rowLineTotalFormatted = '—';
                  if (
                    parsedQty !== null &&
                    parsedQty >= 1 &&
                    parsedQty <= 1000 &&
                    parsedPrice !== null
                  ) {
                    try {
                      const cents = calculateQuoteLineTotalCents(
                        parsedQty,
                        parsedPrice,
                      );
                      rowLineTotalFormatted = formatMoney(
                        cents,
                        primaryCurrencyConfig,
                        locale,
                      );
                    } catch {
                      rowLineTotalFormatted = '—';
                    }
                  }

                  return (
                    <div
                      key={row.key}
                      className="rounded-lg border border-border bg-surface-card p-3.5 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-text-secondary">
                          {t('quotes.form.itemRowLabel').replace(
                            '{index}',
                            String(index + 1),
                          )}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isSubmitting}
                          aria-label={`${t('quotes.form.removeItemButton')} ${index + 1}`}
                          className="text-danger hover:bg-danger-bg hover:text-danger-foreground"
                          onClick={() => handleRemoveRow(row.key)}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t('quotes.form.removeItemButton')}</span>
                        </Button>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-12">
                        <div className="space-y-1 sm:col-span-2">
                          <Label htmlFor={`item-code-${row.key}`}>
                            {t('quotes.form.itemCodeLabel')}
                          </Label>
                          <Input
                            id={`item-code-${row.key}`}
                            value={row.treatmentCode}
                            maxLength={QUOTE_ITEM_CODE_MAX_LENGTH}
                            placeholder={t('quotes.form.itemCodePlaceholder')}
                            disabled={isSubmitting}
                            aria-invalid={
                              rowError?.treatmentCode ? true : undefined
                            }
                            onChange={(event) =>
                              handleUpdateRow(row.key, {
                                treatmentCode: event.target.value,
                              })
                            }
                          />
                          {rowError?.treatmentCode ? (
                            <p role="alert" className="text-xs text-danger">
                              {t('quotes.validation.codeTooLong')}
                            </p>
                          ) : null}
                        </div>

                        <div className="space-y-1 sm:col-span-5">
                          <Label htmlFor={`item-desc-${row.key}`}>
                            {t('quotes.form.itemDescriptionLabel')}
                          </Label>
                          <Input
                            id={`item-desc-${row.key}`}
                            value={row.description}
                            maxLength={QUOTE_ITEM_DESCRIPTION_MAX_LENGTH}
                            placeholder={t(
                              'quotes.form.itemDescriptionPlaceholder',
                            )}
                            disabled={isSubmitting}
                            aria-invalid={
                              rowError?.description ? true : undefined
                            }
                            onChange={(event) =>
                              handleUpdateRow(row.key, {
                                description: event.target.value,
                              })
                            }
                          />
                          {descriptionErrKey ? (
                            <p role="alert" className="text-xs text-danger">
                              {t(descriptionErrKey)}
                            </p>
                          ) : null}
                        </div>

                        <div className="space-y-1 sm:col-span-2">
                          <Label htmlFor={`item-qty-${row.key}`}>
                            {t('quotes.form.itemQuantityLabel')}
                          </Label>
                          <Input
                            id={`item-qty-${row.key}`}
                            inputMode="numeric"
                            value={row.quantityText}
                            disabled={isSubmitting}
                            aria-invalid={rowError?.quantity ? true : undefined}
                            onChange={(event) =>
                              handleUpdateRow(row.key, {
                                quantityText: event.target.value,
                              })
                            }
                          />
                          {rowError?.quantity ? (
                            <p role="alert" className="text-xs text-danger">
                              {t('quotes.validation.quantityInvalid')}
                            </p>
                          ) : null}
                        </div>

                        <div className="space-y-1 sm:col-span-3">
                          <Label htmlFor={`item-price-${row.key}`}>
                            {t('quotes.form.itemUnitPriceLabel').replace(
                              '{currency}',
                              effectiveCurrencyCode,
                            )}
                          </Label>
                          <Input
                            id={`item-price-${row.key}`}
                            inputMode="decimal"
                            value={row.unitPriceText}
                            disabled={isSubmitting}
                            aria-invalid={
                              rowError?.unitPriceCents ? true : undefined
                            }
                            onChange={(event) =>
                              handleUpdateRow(row.key, {
                                unitPriceText: event.target.value,
                              })
                            }
                          />
                          {rowError?.unitPriceCents ? (
                            <p role="alert" className="text-xs text-danger">
                              {t('quotes.validation.priceInvalid')}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-2 text-xs">
                        <span className="text-text-muted">
                          {t('quotes.form.itemLineTotalLabel')}:
                        </span>
                        <span className="font-semibold tabular-nums text-text-primary">
                          {rowLineTotalFormatted}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Notes */}
          <div className="space-y-1.5">
            <Label htmlFor="quote-notes">{t('quotes.form.notesLabel')}</Label>
            <Textarea
              id="quote-notes"
              rows={3}
              value={notes}
              maxLength={QUOTE_NOTES_MAX_LENGTH}
              placeholder={t('quotes.form.notesPlaceholder')}
              disabled={isSubmitting}
              aria-invalid={fieldErrors?.notes ? true : undefined}
              onChange={(event) => setNotes(event.target.value)}
            />
            <p className="text-xs text-text-muted">
              {t('quotes.form.notesHint')}
            </p>
            {fieldErrors?.notes ? (
              <p role="alert" className="text-xs text-danger">
                {t('quotes.validation.notesTooLong')}
              </p>
            ) : null}
          </div>

          {/* Live exact summary + snapshot freeze notice */}
          <div className="rounded-lg border border-border bg-surface-muted/40 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-text-primary">
              {t('quotes.form.summaryTitle')}
            </h3>

            <div className="space-y-1.5 text-sm">
              <div className="flex items-center justify-between gap-4">
                <span className="text-text-secondary">
                  {t('quotes.form.subtotalLabel')}
                </span>
                <span
                  data-testid="quote-form-subtotal"
                  className="font-medium tabular-nums text-text-primary"
                >
                  {liveTotals
                    ? formatMoney(
                        liveTotals.subtotalCents,
                        primaryCurrencyConfig,
                        locale,
                      )
                    : '—'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-4">
                <span className="text-text-secondary">
                  {t('quotes.form.taxLabelWithRate')
                    .replace('{label}', effectiveTaxLabel)
                    .replace('{rate}', taxRateDisplay)}
                </span>
                <span
                  data-testid="quote-form-tax"
                  className="font-medium tabular-nums text-text-primary"
                >
                  {liveTotals
                    ? formatMoney(
                        liveTotals.taxCents,
                        primaryCurrencyConfig,
                        locale,
                      )
                    : '—'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-4 border-t border-border pt-2 text-base font-bold text-text-primary">
                <span>{t('quotes.form.totalLabel')}</span>
                <span data-testid="quote-form-total" className="tabular-nums">
                  {liveTotalDual ? liveTotalDual.primaryFormatted : '—'}
                </span>
              </div>

              {effectiveDualCurrency && liveTotalDual?.secondaryFormatted ? (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-text-secondary">
                  <span>
                    {t('quotes.form.dualCurrencyRateLabel').replace(
                      '{rate}',
                      formatExchangeRateDisplay(
                        effectiveCurrencyCode,
                        effectiveDualCurrency.secondaryCurrencySymbol,
                        effectiveDualCurrency.exchangeRateMicros,
                        locale,
                      ),
                    )}
                  </span>
                  <span
                    data-testid="quote-form-dual-total"
                    className="font-semibold tabular-nums text-text-primary"
                  >
                    {t('quotes.form.dualCurrencyApprox').replace(
                      '{amount}',
                      liveTotalDual.secondaryFormatted,
                    )}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="flex items-start gap-2 rounded-md border border-primary/20 bg-primary/5 p-3 text-xs text-text-secondary">
              <Info
                className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <p className="break-words">
                {t('quotes.form.freezeNotice')
                  .replace('{taxLabel}', effectiveTaxLabel)
                  .replace('{taxRate}', taxRateDisplay)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="default" disabled={isSubmitting}>
              {isSubmitting
                ? t('quotes.form.submittingButton')
                : mode === 'edit'
                  ? t('quotes.form.submitEditButton')
                  : t('quotes.form.submitCreateButton')}
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={onCancel}
            >
              {t('quotes.form.cancelButton')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
