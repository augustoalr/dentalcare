import { useState, type FormEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  INVOICE_VOID_REASON_MAX_LENGTH,
  validateVoidReason,
} from '@/domain/invoices';
import { useI18n } from '@/i18n';
import { Button } from '@/ui/components/ui/button';

export interface VoidInvoiceConfirmPanelProps {
  readonly invoiceNumber: string;
  readonly isVoiding: boolean;
  readonly hasError: boolean;
  readonly onConfirm: (voidReason: string | null) => Promise<void>;
  readonly onCancel: () => void;
}

export function VoidInvoiceConfirmPanel({
  invoiceNumber,
  isVoiding,
  hasError,
  onConfirm,
  onCancel,
}: VoidInvoiceConfirmPanelProps) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isVoiding) {
      return;
    }

    const validation = validateVoidReason(reason);
    if (!validation.valid) {
      setReasonError(true);
      return;
    }

    setReasonError(false);
    await onConfirm(validation.value);
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      role="alert"
      className="space-y-3 rounded-lg border border-danger-border bg-danger-bg p-4 text-danger-foreground print:hidden"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle
          className="mt-0.5 h-4 w-4 shrink-0 text-danger"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 space-y-1 text-xs">
          <p className="font-semibold break-words">
            {t('billing.voidPanel.title').replace('{number}', invoiceNumber)}
          </p>
          <p className="text-danger-foreground/90 break-words">
            {t('billing.voidPanel.description')}
          </p>
        </div>
      </div>

      <div className="space-y-1">
        <label
          htmlFor="void-invoice-reason"
          className="block text-xs font-medium text-danger-foreground"
        >
          {t('billing.voidPanel.reasonLabel')}
        </label>
        <textarea
          id="void-invoice-reason"
          rows={2}
          maxLength={INVOICE_VOID_REASON_MAX_LENGTH}
          value={reason}
          disabled={isVoiding}
          onChange={(e) => {
            setReason(e.target.value);
            if (reasonError) {
              setReasonError(false);
            }
          }}
          placeholder={t('billing.voidPanel.reasonPlaceholder')}
          className="w-full rounded-md border border-danger-border bg-surface-card px-3 py-2 text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p className="text-[11px] text-danger-foreground/80">
          {t('billing.voidPanel.reasonHint')}
        </p>
        {reasonError ? (
          <p className="text-xs font-medium text-danger">
            {t('billing.validation.voidReasonTooLong')}
          </p>
        ) : null}
      </div>

      {hasError ? (
        <p className="text-xs font-medium text-danger break-words">
          {t('billing.voidPanel.errorDescription')}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          variant="destructive"
          size="sm"
          disabled={isVoiding}
        >
          {isVoiding
            ? t('billing.voidPanel.voidingButton')
            : t('billing.voidPanel.confirmButton')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isVoiding}
          onClick={onCancel}
        >
          {t('billing.voidPanel.cancelButton')}
        </Button>
      </div>
    </form>
  );
}
