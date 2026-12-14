import type { QuoteStatus } from '@/domain/quotes';
import type { TranslationKey } from '@/i18n';
import type { BadgeProps } from '@/ui/components/ui/badge';

export function getQuoteStatusLabelKey(status: QuoteStatus): TranslationKey {
  switch (status) {
    case 'draft':
      return 'quotes.statuses.draft';
    case 'sent':
      return 'quotes.statuses.sent';
    case 'accepted':
      return 'quotes.statuses.accepted';
    case 'rejected':
      return 'quotes.statuses.rejected';
    case 'expired':
      return 'quotes.statuses.expired';
  }
}

export function getQuoteStatusBadgeVariant(
  status: QuoteStatus,
): NonNullable<BadgeProps['variant']> {
  switch (status) {
    case 'draft':
      return 'default';
    case 'sent':
      return 'primary';
    case 'accepted':
      return 'success';
    case 'rejected':
      return 'medical';
    case 'expired':
      return 'warning';
  }
}

export function getQuoteTransitionButtonLabelKey(
  nextStatus: QuoteStatus,
): TranslationKey {
  switch (nextStatus) {
    case 'sent':
      return 'quotes.detail.markAsSentButton';
    case 'accepted':
      return 'quotes.detail.markAsAcceptedButton';
    case 'rejected':
      return 'quotes.detail.markAsRejectedButton';
    case 'expired':
      return 'quotes.detail.markAsExpiredButton';
    case 'draft':
      return 'quotes.statuses.draft';
  }
}
