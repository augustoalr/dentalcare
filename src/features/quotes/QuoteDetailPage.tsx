import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  Lock,
  Pencil,
  Printer,
  Receipt,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ClinicProvider } from '@/domain/appointments';
import { canManageBilling, type InvoiceRecord } from '@/domain/invoices';
import type { PatientRecord } from '@/domain/patients';
import {
  getAllowedNextQuoteStatuses,
  type QuoteStatus,
  type QuoteWithItems,
  type ValidatedQuoteFormInput,
} from '@/domain/quotes';
import type { TreatmentRecord } from '@/domain/treatments';
import { useAuth } from '@/features/auth/AuthContext';
import { useInvoiceRepository } from '@/features/billing/InvoiceRepositoryContext';
import { usePatientRepository } from '@/features/patients/PatientRepositoryContext';
import { QuoteForm } from '@/features/quotes/QuoteForm';
import {
  getQuoteStatusBadgeVariant,
  getQuoteStatusLabelKey,
  getQuoteTransitionButtonLabelKey,
} from '@/features/quotes/quoteI18n';
import { QuotePrintableSheet } from '@/features/quotes/QuotePrintableSheet';
import { useQuoteRepository } from '@/features/quotes/QuoteRepositoryContext';
import { useTreatmentRepository } from '@/features/treatments/TreatmentRepositoryContext';
import { useI18n } from '@/i18n';
import {
  InvoiceRepositoryError,
  type IInvoiceRepository,
} from '@/services/repositories/invoiceRepository';
import type { IPatientRepository } from '@/services/repositories/patientRepository';
import type { IQuoteRepository } from '@/services/repositories/quoteRepository';
import type { ITreatmentRepository } from '@/services/repositories/treatmentRepository';
import { EmptyState } from '@/ui/components/states/EmptyState';
import { ErrorState } from '@/ui/components/states/ErrorState';
import { LoadingState } from '@/ui/components/states/LoadingState';
import { Badge } from '@/ui/components/ui/badge';
import { Button } from '@/ui/components/ui/button';

export interface QuoteDetailPageProps {
  readonly quoteRepository?: IQuoteRepository | null;
  readonly patientRepository?: IPatientRepository | null;
  readonly treatmentRepository?: ITreatmentRepository | null;
  readonly invoiceRepository?: IInvoiceRepository | null;
}

export function QuoteDetailPage({
  quoteRepository,
  patientRepository,
  treatmentRepository,
  invoiceRepository,
}: QuoteDetailPageProps) {
  const { quoteId } = useParams<{ quoteId: string }>();
  const navigate = useNavigate();
  const { status: authStatus, clinic, profile } = useAuth();
  const { t } = useI18n();
  const quoteRepo = useQuoteRepository(quoteRepository);
  const patientRepo = usePatientRepository(patientRepository);
  const treatmentRepo = useTreatmentRepository(treatmentRepository);
  const invoiceRepo = useInvoiceRepository(invoiceRepository);
  const canGenerateInvoice = canManageBilling(profile?.role);

  const [quoteWithItems, setQuoteWithItems] = useState<QuoteWithItems | null>(
    null,
  );
  const [patient, setPatient] = useState<PatientRecord | null>(null);
  const [providers, setProviders] = useState<readonly ClinicProvider[]>([]);
  const [patients, setPatients] = useState<readonly PatientRecord[]>([]);
  const [treatments, setTreatments] = useState<readonly TreatmentRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoadError, setHasLoadError] = useState(false);

  const [isEditingDraft, setIsEditingDraft] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [hasStatusError, setHasStatusError] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<
    'none' | 'updated' | 'status_updated'
  >('none');

  const [isConfirmingArchive, setIsConfirmingArchive] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [hasArchiveError, setHasArchiveError] = useState(false);

  const [linkedInvoice, setLinkedInvoice] = useState<InvoiceRecord | null>(
    null,
  );
  const [isCheckingInvoice, setIsCheckingInvoice] = useState(false);
  const [isGeneratingInvoice, setIsGeneratingInvoice] = useState(false);
  const [invoiceGenError, setInvoiceGenError] = useState<
    'none' | 'already_invoiced' | 'generic'
  >('none');

  const requestIdRef = useRef(0);
  const clinicId = clinic?.id ?? null;

  const loadQuoteDetail = useCallback(async () => {
    if (!quoteId || !clinicId || !quoteRepo) {
      setQuoteWithItems(null);
      setIsLoading(false);
      return;
    }

    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setHasLoadError(false);

    try {
      const [loadedQuote, loadedProviders] = await Promise.all([
        quoteRepo.getQuoteWithItems(quoteId),
        quoteRepo.listClinicProviders(clinicId),
      ]);

      if (requestId !== requestIdRef.current) {
        return;
      }

      if (!loadedQuote) {
        setQuoteWithItems(null);
        setProviders(loadedProviders);
        setIsLoading(false);
        return;
      }

      let loadedPatient: PatientRecord | null = null;
      if (patientRepo) {
        loadedPatient = await patientRepo.getPatientById(
          loadedQuote.quote.patientId,
        );
      }

      if (requestId === requestIdRef.current) {
        setQuoteWithItems(loadedQuote);
        setProviders(loadedProviders);
        setPatient(loadedPatient);
        setIsLoading(false);
      }
    } catch {
      if (requestId === requestIdRef.current) {
        setHasLoadError(true);
        setIsLoading(false);
      }
    }
  }, [clinicId, patientRepo, quoteId, quoteRepo]);

  useEffect(() => {
    void loadQuoteDetail();
  }, [loadQuoteDetail]);

  // Check if an active non-void invoice already exists for this accepted quote
  useEffect(() => {
    const activeQuote = quoteWithItems?.quote;
    if (
      !clinicId ||
      !invoiceRepo ||
      !canGenerateInvoice ||
      !activeQuote ||
      quoteWithItems.deletedAt !== null ||
      activeQuote.status !== 'accepted'
    ) {
      setLinkedInvoice(null);
      setIsCheckingInvoice(false);
      return;
    }

    let cancelled = false;
    setIsCheckingInvoice(true);

    void invoiceRepo
      .getInvoiceByQuoteId(clinicId, activeQuote.id)
      .then((found) => {
        if (!cancelled) {
          setLinkedInvoice(found);
          setIsCheckingInvoice(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLinkedInvoice(null);
          setIsCheckingInvoice(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canGenerateInvoice, clinicId, invoiceRepo, quoteWithItems]);

  const dentistName = useMemo(() => {
    if (!quoteWithItems) {
      return null;
    }
    return (
      providers.find((provider) => provider.id === quoteWithItems.quote.dentistId)
        ?.fullName ?? null
    );
  }, [providers, quoteWithItems]);

  const activeTreatments = useMemo(
    () => treatments.filter((treatment) => treatment.isActive),
    [treatments],
  );

  const backLink = (
    <div className="print:hidden">
      <Link
        to="/quotes"
        className="inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('quotes.detail.backToList')}</span>
      </Link>
    </div>
  );

  if (authStatus === 'loading' || isLoading) {
    return (
      <section className="space-y-6">
        {backLink}
        <LoadingState
          title={t('quotes.detail.loadingTitle')}
          description={t('quotes.detail.loadingDescription')}
        />
      </section>
    );
  }

  if (!clinic || !quoteRepo) {
    return (
      <section className="space-y-6">
        {backLink}
        <EmptyState
          title={t('quotes.unconfiguredTitle')}
          description={t('quotes.unconfiguredDescription')}
        />
      </section>
    );
  }

  if (hasLoadError) {
    return (
      <section className="space-y-6">
        {backLink}
        <ErrorState
          title={t('quotes.detail.loadErrorTitle')}
          description={t('quotes.detail.loadErrorDescription')}
          retryLabel={t('states.retry')}
          onRetry={() => void loadQuoteDetail()}
        />
      </section>
    );
  }

  if (!quoteWithItems) {
    return (
      <section className="space-y-6">
        {backLink}
        <EmptyState
          title={t('quotes.detail.notFoundTitle')}
          description={t('quotes.detail.notFoundDescription')}
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate('/quotes')}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{t('quotes.detail.backToList')}</span>
            </Button>
          }
        />
      </section>
    );
  }

  const { quote, deletedAt, items } = quoteWithItems;
  const isArchived = deletedAt !== null;
  const allowedNextStatuses = isArchived
    ? []
    : getAllowedNextQuoteStatuses(quote.status, items.length);

  const handleOpenEditDraft = async () => {
    setStatusFeedback('none');
    setIsConfirmingArchive(false);

    if (patientRepo && patients.length === 0) {
      try {
        const list = await patientRepo.listPatients(clinic.id);
        setPatients(list);
      } catch {
        if (patient) {
          setPatients([patient]);
        }
      }
    } else if (patients.length === 0 && patient) {
      setPatients([patient]);
    }

    if (treatmentRepo && treatments.length === 0) {
      try {
        const list = await treatmentRepo.listTreatments(clinic.id);
        setTreatments(list);
      } catch {
        // Non-blocking: user can still edit existing or custom lines
      }
    }

    setIsEditingDraft(true);
  };

  const handleSaveDraft = async (input: ValidatedQuoteFormInput) => {
    const updated = await quoteRepo.updateDraftQuote(quote.id, {
      dentistId: input.dentistId,
      validUntil: input.validUntil,
      notes: input.notes,
      items: input.items,
    });
    setQuoteWithItems(updated);
    setIsEditingDraft(false);
    setStatusFeedback('updated');
  };

  const handleStatusTransition = async (nextStatus: QuoteStatus) => {
    if (isUpdatingStatus || isArchived) {
      return;
    }

    setIsUpdatingStatus(true);
    setHasStatusError(false);

    try {
      const updatedQuote = await quoteRepo.updateQuoteStatus(
        quote.id,
        nextStatus,
      );
      setQuoteWithItems({
        quote: updatedQuote,
        deletedAt: null,
        items,
      });
      setStatusFeedback('status_updated');
    } catch {
      setHasStatusError(true);
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (isArchiving || isArchived) {
      return;
    }

    setIsArchiving(true);
    setHasArchiveError(false);

    try {
      await quoteRepo.archiveQuote(quote.id);
      navigate('/quotes');
    } catch {
      setHasArchiveError(true);
      setIsArchiving(false);
    }
  };

  const handleGenerateInvoice = async () => {
    if (
      !invoiceRepo ||
      !canGenerateInvoice ||
      isGeneratingInvoice ||
      isArchived ||
      quote.status !== 'accepted' ||
      items.length === 0
    ) {
      return;
    }

    setIsGeneratingInvoice(true);
    setInvoiceGenError('none');

    try {
      const created = await invoiceRepo.createAndIssueInvoice(clinic.id, {
        patientId: quote.patientId,
        quoteId: quote.id,
        dueDate: null,
        notes: quote.notes,
        items: items.map((item) => ({
          treatmentId: item.treatmentId,
          treatmentCode: item.treatmentCode,
          description: item.description,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
        })),
      });
      setLinkedInvoice(created.invoice);
      navigate(`/billing/${encodeURIComponent(created.invoice.id)}`);
    } catch (error) {
      if (
        error instanceof InvoiceRepositoryError &&
        error.reason === 'quote_already_invoiced'
      ) {
        setInvoiceGenError('already_invoiced');
        try {
          const existing = await invoiceRepo.getInvoiceByQuoteId(
            clinic.id,
            quote.id,
          );
          if (existing) {
            setLinkedInvoice(existing);
          }
        } catch {
          // Best-effort refresh
        }
      } else {
        setInvoiceGenError('generic');
      }
      setIsGeneratingInvoice(false);
    }
  };

  // PRIVACY BY DESIGN: Pass ONLY contact details (never medicalAlerts or clinical notes)
  const printablePatientContact = patient
    ? {
        fullName: patient.fullName,
        phone: patient.phone,
        email: patient.email,
      }
    : null;

  return (
    <section className="space-y-6">
      {backLink}

      {/* Screen-only action bar (hidden on @media print) */}
      <div className="space-y-4 print:hidden">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-text-primary">
              {quote.quoteNumber}
            </h1>
            <Badge variant={getQuoteStatusBadgeVariant(quote.status)}>
              {t(getQuoteStatusLabelKey(quote.status))}
            </Badge>
            {invoiceGenError !== 'none' ? (
          <div
            role="alert"
            className="rounded-lg border border-danger-border bg-danger-bg p-3 text-xs text-danger-foreground"
          >
            <p className="font-medium break-words">
              {invoiceGenError === 'already_invoiced'
                ? t('quotes.detail.quoteAlreadyInvoicedError')
                : t('quotes.detail.generateInvoiceError')}
            </p>
          </div>
        ) : null}

        {isArchived ? (
              <Badge variant="warning">
                <Archive className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{t('quotes.archived.badge')}</span>
              </Badge>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isArchived &&
            quote.status === 'accepted' &&
            canGenerateInvoice &&
            invoiceRepo &&
            !isCheckingInvoice ? (
              linkedInvoice ? (
                <Link
                  to={`/billing/${encodeURIComponent(linkedInvoice.id)}`}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Receipt className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {t('quotes.detail.viewInvoiceButton').replace(
                      '{number}',
                      linkedInvoice.invoiceNumber,
                    )}
                  </span>
                </Link>
              ) : (
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={
                    isGeneratingInvoice ||
                    isUpdatingStatus ||
                    isArchiving ||
                    quote.totalCents <= 0
                  }
                  onClick={() => void handleGenerateInvoice()}
                >
                  <Receipt className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {isGeneratingInvoice
                      ? t('quotes.detail.generatingInvoiceButton')
                      : t('quotes.detail.generateInvoiceButton')}
                  </span>
                </Button>
              )
            ) : null}

            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => window.print()}
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>{t('quotes.detail.printButton')}</span>
            </Button>

            {/* M-04: Hide edit, status, and archive buttons when viewing an archived quote */}
            {!isArchived && quote.status === 'draft' && !isEditingDraft ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isUpdatingStatus || isArchiving}
                onClick={() => void handleOpenEditDraft()}
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
                <span>{t('quotes.detail.editDraftButton')}</span>
              </Button>
            ) : null}

            {!isArchived && !isConfirmingArchive ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-danger-border text-danger hover:bg-danger-bg hover:text-danger-foreground"
                disabled={isUpdatingStatus || isArchiving}
                onClick={() => {
                  setIsEditingDraft(false);
                  setHasArchiveError(false);
                  setIsConfirmingArchive(true);
                }}
              >
                <Archive className="h-4 w-4" aria-hidden="true" />
                <span>{t('quotes.detail.archiveButton')}</span>
              </Button>
            ) : null}
          </div>
        </div>

        {invoiceGenError !== 'none' ? (
          <div
            role="alert"
            className="rounded-lg border border-danger-border bg-danger-bg p-3 text-xs text-danger-foreground"
          >
            <p className="font-medium break-words">
              {invoiceGenError === 'already_invoiced'
                ? t('quotes.detail.quoteAlreadyInvoicedError')
                : t('quotes.detail.generateInvoiceError')}
            </p>
          </div>
        ) : null}

        {isArchived ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-warning-border bg-warning-bg p-3.5 text-xs text-warning-foreground"
          >
            <Archive
              className="mt-0.5 h-4 w-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold">
                {t('quotes.detail.archivedBannerTitle')}
              </p>
              <p className="text-warning-foreground/90 break-words">
                {t('quotes.detail.archivedBannerDescription')}
              </p>
            </div>
          </div>
        ) : null}

        {statusFeedback !== 'none' ? (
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
                {statusFeedback === 'updated'
                  ? t('quotes.feedback.updatedTitle')
                  : t('quotes.feedback.statusUpdatedTitle')}
              </p>
              <p className="text-success-foreground/90 break-words">
                {statusFeedback === 'updated'
                  ? t('quotes.feedback.updatedDescription').replace(
                      '{number}',
                      quote.quoteNumber,
                    )
                  : t('quotes.feedback.statusUpdatedDescription')}
              </p>
            </div>
          </div>
        ) : null}

        {/* Status transitions bar (only for active non-terminal quotes) */}
        {!isArchived && !isEditingDraft ? (
          allowedNextStatuses.length > 0 ? (
            <div className="rounded-lg border border-border bg-surface-card p-3.5 space-y-2.5">
              <p className="text-xs font-semibold text-text-secondary">
                {t('quotes.detail.statusSectionLabel')}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {allowedNextStatuses.map((nextStatus) => (
                  <Button
                    key={nextStatus}
                    type="button"
                    variant={
                      nextStatus === 'accepted' || nextStatus === 'sent'
                        ? 'default'
                        : 'outline'
                    }
                    size="sm"
                    disabled={isUpdatingStatus || isArchiving}
                    onClick={() => void handleStatusTransition(nextStatus)}
                  >
                    {isUpdatingStatus
                      ? t('quotes.detail.updatingStatusButton')
                      : t(getQuoteTransitionButtonLabelKey(nextStatus))}
                  </Button>
                ))}
              </div>
              {hasStatusError ? (
                <p role="alert" className="text-xs font-medium text-danger">
                  {t('quotes.detail.statusUpdateError')}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-muted/40 px-3.5 py-2.5 text-xs text-text-secondary">
              <Lock className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
              <span>{t('quotes.detail.frozenStatusHint')}</span>
            </div>
          )
        ) : null}

        {isConfirmingArchive ? (
          <div
            role="alert"
            className="space-y-3 rounded-lg border border-danger-border bg-danger-bg p-4 text-danger-foreground"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-danger"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 space-y-1 text-xs">
                <p className="font-semibold break-words">
                  {t('quotes.card.archiveConfirm.title').replace(
                    '{number}',
                    quote.quoteNumber,
                  )}
                </p>
                <p className="text-danger-foreground/90 break-words">
                  {t('quotes.card.archiveConfirm.description')}
                </p>
              </div>
            </div>

            {hasArchiveError ? (
              <p className="text-xs font-medium text-danger break-words">
                {t('quotes.card.archiveConfirm.errorDescription')}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={isArchiving}
                onClick={() => void handleConfirmArchive()}
              >
                {isArchiving
                  ? t('quotes.card.archiveConfirm.archivingButton')
                  : t('quotes.card.archiveConfirm.confirmButton')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isArchiving}
                onClick={() => {
                  setIsConfirmingArchive(false);
                  setHasArchiveError(false);
                }}
              >
                {t('quotes.card.archiveConfirm.cancelButton')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {isEditingDraft && !isArchived ? (
        <div className="print:hidden">
          <QuoteForm
            key={quote.updatedAt}
            mode="edit"
            clinic={clinic}
            patients={patients.length > 0 ? patients : patient ? [patient] : []}
            providers={providers}
            activeTreatments={activeTreatments}
            initialQuoteWithItems={quoteWithItems}
            onSubmit={handleSaveDraft}
            onCancel={() => setIsEditingDraft(false)}
          />
        </div>
      ) : (
        <QuotePrintableSheet
          clinicName={clinic.name}
          quote={quote}
          items={items}
          patient={printablePatientContact}
          dentistName={dentistName}
        />
      )}
    </section>
  );
}
