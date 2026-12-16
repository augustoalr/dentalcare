import { useState, type FormEvent } from 'react';
import { Banknote } from 'lucide-react';
import {
  getInvoiceDualCurrencyConfig,
  PAYMENT_METHODS,
  PAYMENT_REFERENCE_MAX_LENGTH,
  validatePaymentInput,
  type InvoiceRecord,
  type PaymentFieldErrors,
  type PaymentMethod,
  type ValidatedPaymentInput,
} from '@/domain/invoices';
import {
  centsToInputString,
  formatDualMoney,
  formatMoney,
  moneyStringToCents,
} from '@/domain/money';
import { getPaymentMethodLabelKey } from '@/features/billing/billingI18n';
import { useI18n } from '@/i18n';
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

export interface RecordPaymentFormProps {
  readonly invoice: InvoiceRecord;
  readonly onSubmit: (input: ValidatedPaymentInput) => Promise<void>;
}

const EMPTY_PAYMENT_ERRORS: PaymentFieldErrors = Object.freeze({
  amountCents: null,
  method: null,
  reference: null,
});

export function RecordPaymentForm({
  invoice,
  onSubmit,
}: RecordPaymentFormProps) {
  const { locale, t } = useI18n();

  const [amountText, setAmountText] = useState(() =>
    centsToInputString(invoice.balanceCents),
  );
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [errors, setErrors] = useState<PaymentFieldErrors>(EMPTY_PAYMENT_ERRORS);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<
    'none' | 'overpayment' | 'generic'
  >('none');

  const primaryCurrency = {
    currencyCode: invoice.currencyCode,
    currencySymbol: invoice.currencySymbol,
  };
  const dualCurrency = getInvoiceDualCurrencyConfig(invoice);
  const formattedBalance = formatMoney(
    invoice.balanceCents,
    primaryCurrency,
    locale,
  );

  const parsedAmountCents = moneyStringToCents(amountText);
  const liveDualPreview =
    dualCurrency && parsedAmountCents !== null && parsedAmountCents > 0
      ? formatDualMoney(parsedAmountCents, primaryCurrency, dualCurrency, locale)
          .secondaryFormatted
      : null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    setServerError('none');
    const validation = validatePaymentInput(
      {
        amountCents: parsedAmountCents,
        method,
        reference,
      },
      invoice.balanceCents,
    );

    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    setErrors(EMPTY_PAYMENT_ERRORS);
    setIsSubmitting(true);

    try {
      await onSubmit(validation.value);
      setReference('');
    } catch (error) {
      if (
        error instanceof InvoiceRepositoryError &&
        error.reason === 'payment_exceeds_balance'
      ) {
        setServerError('overpayment');
      } else {
        setServerError('generic');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Card className="print:hidden">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Banknote
            className="h-4 w-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <span>{t('billing.payment.formTitle')}</span>
        </CardTitle>
        <CardDescription>
          {t('billing.payment.formDescription').replace(
            '{balance}',
            formattedBalance,
          )}
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="payment-amount"
                className="block text-sm font-medium text-text-primary"
              >
                {t('billing.payment.amountLabel').replace(
                  '{currency}',
                  invoice.currencyCode,
                )}
              </label>
              <Input
                id="payment-amount"
                type="text"
                inputMode="decimal"
                value={amountText}
                disabled={isSubmitting}
                placeholder={t('billing.payment.amountPlaceholder')}
                onChange={(e) => {
                  setAmountText(e.target.value);
                  if (errors.amountCents) {
                    setErrors((prev) => ({ ...prev, amountCents: null }));
                  }
                }}
              />
              {liveDualPreview ? (
                <p className="text-xs text-text-secondary">
                  {t('billing.payment.dualApproxHint').replace(
                    '{amount}',
                    liveDualPreview,
                  )}
                </p>
              ) : null}
              {errors.amountCents ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {errors.amountCents === 'amount_required'
                    ? t('billing.validation.paymentAmountRequired')
                    : errors.amountCents === 'amount_exceeds_balance'
                      ? t('billing.validation.paymentExceedsBalance').replace(
                          '{balance}',
                          formattedBalance,
                        )
                      : t('billing.validation.paymentAmountInvalid')}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="payment-method"
                className="block text-sm font-medium text-text-primary"
              >
                {t('billing.payment.methodLabel')}
              </label>
              <select
                id="payment-method"
                value={method}
                disabled={isSubmitting}
                onChange={(e) => {
                  setMethod(e.target.value as PaymentMethod);
                  if (errors.method) {
                    setErrors((prev) => ({ ...prev, method: null }));
                  }
                }}
                className="flex h-10 w-full rounded-md border border-input bg-surface-card px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {PAYMENT_METHODS.map((option) => (
                  <option key={option} value={option}>
                    {t(getPaymentMethodLabelKey(option))}
                  </option>
                ))}
              </select>
              {errors.method ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {t('billing.validation.paymentMethodInvalid')}
                </p>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="payment-reference"
              className="block text-sm font-medium text-text-primary"
            >
              {t('billing.payment.referenceLabel')}
            </label>
            <Input
              id="payment-reference"
              type="text"
              maxLength={PAYMENT_REFERENCE_MAX_LENGTH}
              value={reference}
              disabled={isSubmitting}
              placeholder={t('billing.payment.referencePlaceholder')}
              onChange={(e) => {
                setReference(e.target.value);
                if (errors.reference) {
                  setErrors((prev) => ({ ...prev, reference: null }));
                }
              }}
            />
            <p className="text-xs text-text-muted">
              {t('billing.payment.referenceHint')}
            </p>
            {errors.reference ? (
              <p role="alert" className="text-xs font-medium text-danger">
                {t('billing.validation.paymentReferenceTooLong')}
              </p>
            ) : null}
          </div>

          {serverError !== 'none' ? (
            <div
              role="alert"
              className="rounded-lg border border-danger-border bg-danger-bg p-3 text-xs text-danger-foreground"
            >
              <p className="font-semibold">{t('billing.payment.errorTitle')}</p>
              <p className="mt-0.5 text-danger-foreground/90">
                {serverError === 'overpayment'
                  ? t('billing.payment.overpaymentServerError')
                  : t('billing.payment.errorDescription')}
              </p>
            </div>
          ) : null}

          <div className="flex justify-end">
            <Button type="submit" disabled={isSubmitting}>
              <Banknote className="h-4 w-4" aria-hidden="true" />
              <span>
                {isSubmitting
                  ? t('billing.payment.submittingButton')
                  : t('billing.payment.submitButton')}
              </span>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
