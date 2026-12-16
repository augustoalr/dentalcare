import type { InvoiceStatus, PaymentMethod } from '@/domain/invoices';
import type { TranslationKey } from '@/i18n';
import type { BadgeProps } from '@/ui/components/ui/badge';

export function getInvoiceStatusLabelKey(status: InvoiceStatus): TranslationKey {
  switch (status) {
    case 'draft':
      return 'billing.statuses.draft';
    case 'issued':
      return 'billing.statuses.issued';
    case 'partially_paid':
      return 'billing.statuses.partially_paid';
    case 'paid':
      return 'billing.statuses.paid';
    case 'void':
      return 'billing.statuses.void';
  }
}

export function getInvoiceStatusBadgeVariant(
  status: InvoiceStatus,
): NonNullable<BadgeProps['variant']> {
  switch (status) {
    case 'draft':
      return 'default';
    case 'issued':
      return 'primary';
    case 'partially_paid':
      return 'warning';
    case 'paid':
      return 'success';
    case 'void':
      return 'medical';
  }
}

export function getPaymentMethodLabelKey(method: PaymentMethod): TranslationKey {
  switch (method) {
    case 'cash':
      return 'billing.paymentMethods.cash';
    case 'card':
      return 'billing.paymentMethods.card';
    case 'bank_transfer':
      return 'billing.paymentMethods.bank_transfer';
    case 'mobile_payment':
      return 'billing.paymentMethods.mobile_payment';
    case 'other':
      return 'billing.paymentMethods.other';
  }
}
