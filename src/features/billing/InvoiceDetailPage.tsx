import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  FileText,
  Printer,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  canManageBilling,
  canRecordPaymentOnInvoice,
  canVoidInvoice,
  type InvoiceWithDetails,
  type ValidatedPaymentInput,
} from '@/domain/invoices';
import {
  formatCalendarDateForLocale,
  type PatientRecord,
} from '@/domain/patients';
import { useAuth } from '@/features/auth/AuthContext';
import {
  getInvoiceStatusBadgeVariant,
  getInvoiceStatusLabelKey,
} from '@/features/billing/billingI18n';
import { InvoicePaymentsList } from '@/features/billing/InvoicePaymentsList';
import { InvoicePrintableSheet } from '@/features/billing/InvoicePrintableSheet';
import { useInvoiceRepository } from '@/features/billing/InvoiceRepositoryContext';
import { RecordPaymentForm } from '@/features/billing/RecordPaymentForm';
import { VoidInvoiceConfirmPanel } from '@/features/billing/VoidInvoiceConfirmPanel';
import { usePatientRepository } from '@/features/patients/PatientRepositoryContext';
import { useI18n } from '@/i18n';
import type { IInvoiceRepository } from '@/services/repositories/invoiceRepository';
import type { IPatientRepository } from '@/services/repositories/patientRepository';
import { EmptyState } from '@/ui/components/states/EmptyState';
import { ErrorState } from '@/ui/components/states/ErrorState';
import { LoadingState } from '@/ui/components/states/LoadingState';
import { Badge } from '@/ui/components/ui/badge';
import { Button } from '@/ui/components/ui/button';

export interface InvoiceDetailPageProps {
  readonly invoiceRepository?: IInvoiceRepository | null;
  readonly patientRepository?: IPatientRepository | null;
}

export function InvoiceDetailPage({
  invoiceRepository,
  patientRepository,
}: InvoiceDetailPageProps) {
  const { invoiceId } = useParams<{ invoiceId: string }>();
  const navigate = useNavigate();
  const { status: authStatus, clinic, profile } = useAuth();
  const { locale, t } = useI18n();
  const invoiceRepo = useInvoiceRepository(invoiceRepository);
  const patientRepo = usePatientRepository(patientRepository);

  const canManage = canManageBilling(profile?.role);

  const [details, setDetails] = useState<InvoiceWithDetails | null>(null);
  const [patient, setPatient] = useState<PatientRecord | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoadError, setHasLoadError] = useState(false);

  const [feedback, setFeedback] = useState<'none' | 'payment' | 'voided'>(
    'none',
  );
  const [isConfirmingVoid, setIsConfirmingVoid] = useState(false);
  const [isVoiding, setIsVoiding] = useState(false);
  const [hasVoidError, setHasVoidError] = useState(false);

  const requestIdRef = useRef(0);
  const clinicId = clinic?.id ?? null;

  const loadInvoice = useCallback(async () => {
    if (!invoiceId || !clinicId || !invoiceRepo) {
      setDetails(null);
      setIsLoading(false);
      return;
    }

    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setHasLoadError(false);

    try {
      const loaded = await invoiceRepo.getInvoiceWithDetails(invoiceId, {
        includePayments: canManage,
      });

      if (requestId !== requestIdRef.current) {
        return;
      }

      if (!loaded) {
        setDetails(null);
        setIsLoading(false);
        return;
      }

      let loadedPatient: PatientRecord | null = null;
      if (patientRepo) {
        loadedPatient = await patientRepo.getPatientById(
          loaded.invoice.patientId,
        );
      }

      if (requestId === requestIdRef.current) {
        setDetails(loaded);
        setPatient(loadedPatient);
        setIsLoading(false);
      }
    } catch {
      if (requestId === requestIdRef.current) {
        setHasLoadError(true);
        setIsLoading(false);
      }
    }
  }, [canManage, clinicId, invoiceId, invoiceRepo, patientRepo]);

  useEffect(() => {
    void loadInvoice();
  }, [loadInvoice]);

  const backLink = (
    <div className="print:hidden">
      <Link
        to="/billing"
        className="inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('billing.detail.backToList')}</span>
      </Link>
    </div>
  );

  if (authStatus === 'loading' || isLoading) {
    return (
      <section className="space-y-6">
        {backLink}
        <LoadingState
          title={t('billing.detail.loadingTitle')}
          description={t('billing.detail.loadingDescription')}
        />
      </section>
    );
  }

  if (!clinic || !invoiceRepo) {
    return (
      <section className="space-y-6">
        {backLink}
        <EmptyState
          title={t('billing.unconfiguredTitle')}
          description={t('billing.unconfiguredDescription')}
        />
      </section>
    );
  }

  if (hasLoadError) {
    return (
      <section className="space-y-6">
        {backLink}
        <ErrorState
          title={t('billing.detail.loadErrorTitle')}
          description={t('billing.detail.loadErrorDescription')}
          retryLabel={t('states.retry')}
          onRetry={() => void loadInvoice()}
        />
      </section>
    );
  }

  if (!details) {
    return (
      <section className="space-y-6">
        {backLink}
        <EmptyState
          title={t('billing.detail.notFoundTitle')}
          description={t('billing.detail.notFoundDescription')}
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate('/billing')}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{t('billing.detail.backToList')}</span>
            </Button>
          }
        />
      </section>
    );
  }

  const { invoice, items, payments } = details;
  const allowPayment = canManage && canRecordPaymentOnInvoice(invoice);
  const allowVoid = canManage && canVoidInvoice(invoice);

  const handleRecordPayment = async (input: ValidatedPaymentInput) => {
    const updated = await invoiceRepo.recordPayment(clinic.id, {
      invoiceId: invoice.id,
      amountCents: input.amountCents,
      method: input.method,
      reference: input.reference,
    });
    setDetails(updated);
    setFeedback('payment');
  };

  const handleConfirmVoid = async (voidReason: string | null) => {
    if (isVoiding) {
      return;
    }

    setIsVoiding(true);
    setHasVoidError(false);

    try {
      const voided = await invoiceRepo.voidInvoice(invoice.id, voidReason);
      setDetails({
        invoice: voided,
        items,
        payments,
      });
      setIsConfirmingVoid(false);
      setFeedback('voided');
    } catch {
      setHasVoidError(true);
    } finally {
      setIsVoiding(false);
    }
  };

  // PRIVACY BY DESIGN: Pass ONLY contact fields (never medicalAlerts or clinical notes)
  const printablePatientContact = patient
    ? {
        fullName: patient.fullName,
        phone: patient.phone,
        email: patient.email,
      }
    : null;

  const formattedVoidedDate = invoice.voidedAt
    ? formatCalendarDateForLocale(invoice.voidedAt.slice(0, 10), locale)
    : null;

  return (
    <section className="space-y-6">
      {backLink}

      {/* Screen-only action header */}
      <div className="space-y-4 print:hidden">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-text-primary">
              {invoice.invoiceNumber}
            </h1>
            <Badge variant={getInvoiceStatusBadgeVariant(invoice.status)}>
              {t(getInvoiceStatusLabelKey(invoice.status))}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {invoice.quoteId ? (
              <Link
                to={`/quotes/${encodeURIComponent(invoice.quoteId)}`}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-border bg-surface-card px-3 text-sm font-medium text-text-primary transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('billing.detail.viewSourceQuoteLink')}</span>
              </Link>
            ) : null}

            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => window.print()}
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>{t('billing.detail.printButton')}</span>
            </Button>

            {allowVoid && !isConfirmingVoid ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-danger-border text-danger hover:bg-danger-bg hover:text-danger-foreground"
                onClick={() => {
                  setHasVoidError(false);
                  setIsConfirmingVoid(true);
                }}
              >
                <Ban className="h-4 w-4" aria-hidden="true" />
                <span>{t('billing.detail.voidButton')}</span>
              </Button>
            ) : null}
          </div>
        </div>

        {feedback !== 'none' ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-2.5 rounded-lg border border-success-border bg-success-bg p-3.5 text-xs text-success-foreground"
          >
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-success"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold">
                {feedback === 'payment'
                  ? t('billing.payment.successTitle')
                  : t('billing.feedback.voidedTitle')}
              </p>
              <p className="text-success-foreground/90 break-words">
                {feedback === 'payment'
                  ? t('billing.payment.successDescription')
                  : t('billing.feedback.voidedDescription').replace(
                      '{number}',
                      invoice.invoiceNumber,
                    )}
              </p>
            </div>
          </div>
        ) : null}

        {invoice.status === 'paid' ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-success-border bg-success-bg p-3.5 text-xs text-success-foreground"
          >
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-success"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold">
                {t('billing.detail.paidInFullBannerTitle')}
              </p>
              <p className="text-success-foreground/90 break-words">
                {t('billing.detail.paidInFullBannerDescription')}
              </p>
            </div>
          </div>
        ) : null}

        {invoice.status === 'void' ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-danger-border bg-danger-bg p-3.5 text-xs text-danger-foreground"
          >
            <Ban
              className="mt-0.5 h-4 w-4 shrink-0 text-danger"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold">
                {t('billing.detail.voidedBannerTitle')}
              </p>
              <p className="text-danger-foreground/90 break-words">
                {t('billing.detail.voidedBannerDescription').replace(
                  '{date}',
                  formattedVoidedDate ?? invoice.voidedAt?.slice(0, 10) ?? '—',
                )}
              </p>
              {invoice.voidReason ? (
                <p className="font-medium break-words [overflow-wrap:anywhere]">
                  {t('billing.detail.voidedReasonLabel').replace(
                    '{reason}',
                    invoice.voidReason,
                  )}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {isConfirmingVoid && allowVoid ? (
          <VoidInvoiceConfirmPanel
            invoiceNumber={invoice.invoiceNumber}
            isVoiding={isVoiding}
            hasError={hasVoidError}
            onConfirm={handleConfirmVoid}
            onCancel={() => {
              setIsConfirmingVoid(false);
              setHasVoidError(false);
            }}
          />
        ) : null}
      </div>

      {/* Printable Invoice Sheet */}
      <InvoicePrintableSheet
        clinicName={clinic.name}
        invoice={invoice}
        items={items}
        patient={printablePatientContact}
      />

      {/* Payment Recording & History */}
      {allowPayment ? (
        <RecordPaymentForm
          key={`${invoice.id}-${invoice.balanceCents}`}
          invoice={invoice}
          onSubmit={handleRecordPayment}
        />
      ) : null}

      <InvoicePaymentsList
        invoice={invoice}
        payments={payments}
        canViewPayments={canManage}
      />
    </section>
  );
}
