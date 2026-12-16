import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  Plus,
  Receipt,
  Search,
  X,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  calculateInvoicesSummaryStats,
  canManageBilling,
  filterInvoices,
  type InvoiceRecord,
  type InvoiceStatusFilter,
  type ValidatedInvoiceFormInput,
} from '@/domain/invoices';
import { formatMoney } from '@/domain/money';
import type { PatientRecord } from '@/domain/patients';
import type { QuoteWithItems } from '@/domain/quotes';
import type { TreatmentRecord } from '@/domain/treatments';
import { useAuth } from '@/features/auth/AuthContext';
import { InvoiceCard } from '@/features/billing/InvoiceCard';
import { InvoiceForm } from '@/features/billing/InvoiceForm';
import { useInvoiceRepository } from '@/features/billing/InvoiceRepositoryContext';
import { usePatientRepository } from '@/features/patients/PatientRepositoryContext';
import { useQuoteRepository } from '@/features/quotes/QuoteRepositoryContext';
import { useTreatmentRepository } from '@/features/treatments/TreatmentRepositoryContext';
import { useI18n } from '@/i18n';
import type { IInvoiceRepository } from '@/services/repositories/invoiceRepository';
import type { IPatientRepository } from '@/services/repositories/patientRepository';
import type { IQuoteRepository } from '@/services/repositories/quoteRepository';
import type { ITreatmentRepository } from '@/services/repositories/treatmentRepository';
import { EmptyState } from '@/ui/components/states/EmptyState';
import { ErrorState } from '@/ui/components/states/ErrorState';
import { LoadingState } from '@/ui/components/states/LoadingState';
import { Button } from '@/ui/components/ui/button';
import { Card, CardContent } from '@/ui/components/ui/card';
import { Input } from '@/ui/components/ui/input';

export interface BillingPageProps {
  readonly invoiceRepository?: IInvoiceRepository | null;
  readonly patientRepository?: IPatientRepository | null;
  readonly treatmentRepository?: ITreatmentRepository | null;
  readonly quoteRepository?: IQuoteRepository | null;
}

const STATUS_FILTER_OPTIONS: readonly InvoiceStatusFilter[] = Object.freeze([
  'all',
  'issued',
  'partially_paid',
  'paid',
  'void',
] as const);

export function BillingPage({
  invoiceRepository,
  patientRepository,
  treatmentRepository,
  quoteRepository,
}: BillingPageProps = {}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { status: authStatus, clinic, profile } = useAuth();
  const { locale, t } = useI18n();

  const invoiceRepo = useInvoiceRepository(invoiceRepository);
  const patientRepo = usePatientRepository(patientRepository);
  const treatmentRepo = useTreatmentRepository(treatmentRepository);
  const quoteRepo = useQuoteRepository(quoteRepository);

  const canManage = canManageBilling(profile?.role);

  const [invoices, setInvoices] = useState<readonly InvoiceRecord[]>([]);
  const [patients, setPatients] = useState<readonly PatientRecord[]>([]);
  const [treatments, setTreatments] = useState<readonly TreatmentRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  const [statusFilter, setStatusFilter] = useState<InvoiceStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [defaultPatientId, setDefaultPatientId] = useState<string | null>(null);
  const [sourceQuote, setSourceQuote] = useState<QuoteWithItems | null>(null);
  const [createdBannerNumber, setCreatedBannerNumber] = useState<string | null>(
    null,
  );

  const requestIdRef = useRef(0);
  const clinicId = clinic?.id ?? null;

  const loadBillingData = useCallback(async () => {
    if (!clinicId || !invoiceRepo) {
      setInvoices([]);
      setIsLoading(false);
      return;
    }

    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setHasError(false);

    try {
      const [loadedInvoices, loadedPatients, loadedTreatments] =
        await Promise.all([
          invoiceRepo.listInvoices(clinicId),
          patientRepo ? patientRepo.listPatients(clinicId) : Promise.resolve([]),
          treatmentRepo
            ? treatmentRepo.listTreatments(clinicId)
            : Promise.resolve([]),
        ]);

      if (requestId === requestIdRef.current) {
        setInvoices(loadedInvoices);
        setPatients(loadedPatients);
        setTreatments(loadedTreatments);
        setIsLoading(false);
      }
    } catch {
      if (requestId === requestIdRef.current) {
        setHasError(true);
        setIsLoading(false);
      }
    }
  }, [clinicId, invoiceRepo, patientRepo, treatmentRepo]);

  useEffect(() => {
    void loadBillingData();
  }, [loadBillingData]);

  // Handle deep links: /billing?newInvoice=1&patientId=<id> and /billing?fromQuote=<quoteId>
  useEffect(() => {
    if (!canManage || !clinicId || isLoading) {
      return;
    }

    const newInvoiceParam = searchParams.get('newInvoice');
    const patientIdParam = searchParams.get('patientId');
    const fromQuoteParam = searchParams.get('fromQuote');

    if (fromQuoteParam && quoteRepo) {
      let cancelled = false;
      void quoteRepo.getQuoteWithItems(fromQuoteParam).then((loaded) => {
        if (cancelled) {
          return;
        }
        if (
          loaded &&
          loaded.quote.clinicId === clinicId &&
          loaded.quote.status === 'accepted' &&
          loaded.deletedAt === null
        ) {
          setSourceQuote(loaded);
          setDefaultPatientId(loaded.quote.patientId);
          setIsFormOpen(true);
        }
        setSearchParams({}, { replace: true });
      });

      return () => {
        cancelled = true;
      };
    }

    if (newInvoiceParam === '1') {
      const validPatient =
        patientIdParam && patients.some((p) => p.id === patientIdParam)
          ? patientIdParam
          : null;
      setSourceQuote(null);
      setDefaultPatientId(validPatient);
      setIsFormOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [
    canManage,
    clinicId,
    isLoading,
    patients,
    quoteRepo,
    searchParams,
    setSearchParams,
  ]);

  const patientNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const patient of patients) {
      map.set(patient.id, patient.fullName);
    }
    return map;
  }, [patients]);

  const activeTreatments = useMemo(
    () => treatments.filter((item) => item.isActive),
    [treatments],
  );

  const summaryStats = useMemo(
    () => calculateInvoicesSummaryStats(invoices),
    [invoices],
  );

  const filteredInvoices = useMemo(
    () =>
      filterInvoices(invoices, {
        query: searchQuery,
        status: statusFilter,
        patientNameById,
      }),
    [invoices, patientNameById, searchQuery, statusFilter],
  );

  const pageHeader = (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-text-primary">
          {t('sections.billing.title')}
        </h1>
        <p className="text-sm text-text-secondary break-words">
          {t('sections.billing.description')}
        </p>
      </div>

      {clinic && invoiceRepo && canManage ? (
        <Button
          type="button"
          size="sm"
          className="self-start shrink-0"
          onClick={() => {
            setCreatedBannerNumber(null);
            setSourceQuote(null);
            setDefaultPatientId(null);
            setIsFormOpen((open) => !open);
          }}
        >
          {isFormOpen ? (
            <>
              <X className="h-4 w-4" aria-hidden="true" />
              <span>{t('billing.closeFormButton')}</span>
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t('billing.newInvoiceButton')}</span>
            </>
          )}
        </Button>
      ) : null}
    </div>
  );

  if (authStatus === 'loading' || isLoading) {
    return (
      <section className="space-y-6">
        {pageHeader}
        <LoadingState
          title={t('billing.loadingTitle')}
          description={t('billing.loadingDescription')}
        />
      </section>
    );
  }

  // Degraded mode MUST keep rendering <h1> sections.billing.title (AuthFlow.test.tsx)
  if (!clinic || !invoiceRepo) {
    return (
      <section className="space-y-6">
        {pageHeader}
        <EmptyState
          icon={<Receipt className="h-5 w-5" aria-hidden="true" />}
          title={t('billing.unconfiguredTitle')}
          description={t('billing.unconfiguredDescription')}
        />
      </section>
    );
  }

  if (hasError) {
    return (
      <section className="space-y-6">
        {pageHeader}
        <ErrorState
          title={t('billing.errors.loadTitle')}
          description={t('billing.errors.loadDescription')}
          retryLabel={t('states.retry')}
          onRetry={() => void loadBillingData()}
        />
      </section>
    );
  }

  const clinicCurrency = {
    currencyCode: clinic.currencyCode,
    currencySymbol: clinic.currencySymbol,
  };

  const handleCreateInvoice = async (input: ValidatedInvoiceFormInput) => {
    const created = await invoiceRepo.createAndIssueInvoice(clinic.id, {
      patientId: input.patientId,
      quoteId: input.quoteId,
      dueDate: input.dueDate,
      notes: input.notes,
      items: input.items,
    });
    setInvoices((prev) => [created.invoice, ...prev]);
    setIsFormOpen(false);
    setSourceQuote(null);
    setDefaultPatientId(null);
    setCreatedBannerNumber(created.invoice.invoiceNumber);
    navigate(`/billing/${encodeURIComponent(created.invoice.id)}`);
  };

  return (
    <section className="space-y-6">
      {pageHeader}

      {!canManage ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-muted/40 p-3.5 text-xs text-text-secondary"
        >
          <Lock
            className="mt-0.5 h-4 w-4 shrink-0 text-text-muted"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold text-text-primary">
              {t('billing.readOnlyNoticeTitle')}
            </p>
            <p className="break-words">
              {t('billing.readOnlyNoticeDescription')}
            </p>
          </div>
        </div>
      ) : null}

      {createdBannerNumber ? (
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
            <p className="font-semibold">{t('billing.feedback.createdTitle')}</p>
            <p className="text-success-foreground/90 break-words">
              {t('billing.feedback.createdDescription').replace(
                '{number}',
                createdBannerNumber,
              )}
            </p>
          </div>
        </div>
      ) : null}

      {/* Top KPI Summary Cards */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4 space-y-1">
            <p className="text-xs font-medium text-text-muted">
              {t('billing.summary.totalBilledLabel')}
            </p>
            <p className="text-xl font-bold tabular-nums text-text-primary">
              {formatMoney(
                summaryStats.totalBilledCents,
                clinicCurrency,
                locale,
              )}
            </p>
            <p className="text-[11px] text-text-muted">
              {t('billing.summary.excludesVoidHint')}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 space-y-1">
            <p className="text-xs font-medium text-text-muted">
              {t('billing.summary.totalCollectedLabel')}
            </p>
            <p className="text-xl font-bold tabular-nums text-success">
              {formatMoney(
                summaryStats.totalCollectedCents,
                clinicCurrency,
                locale,
              )}
            </p>
            <p className="text-[11px] text-text-muted">
              {invoices.length === 1
                ? t('billing.countSingle')
                : t('billing.countPlural').replace(
                    '{count}',
                    String(invoices.length),
                  )}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 space-y-1">
            <p className="text-xs font-medium text-text-muted">
              {t('billing.summary.totalOutstandingLabel')}
            </p>
            <p className="text-xl font-bold tabular-nums text-warning-foreground">
              {formatMoney(
                summaryStats.totalOutstandingCents,
                clinicCurrency,
                locale,
              )}
            </p>
            <p className="text-[11px] text-text-muted">
              {summaryStats.openCount === 1
                ? t('billing.summary.openCountSingle')
                : t('billing.summary.openCountPlural').replace(
                    '{count}',
                    String(summaryStats.openCount),
                  )}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Create & Issue Form */}
      {isFormOpen && canManage ? (
        <InvoiceForm
          key={`${sourceQuote?.quote.id ?? 'direct'}-${defaultPatientId ?? 'none'}`}
          clinic={clinic}
          patients={patients}
          activeTreatments={activeTreatments}
          defaultPatientId={defaultPatientId}
          sourceQuote={sourceQuote}
          onSubmit={handleCreateInvoice}
          onCancel={() => {
            setIsFormOpen(false);
            setSourceQuote(null);
            setDefaultPatientId(null);
          }}
        />
      ) : null}

      {/* Search & Status Filters */}
      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
              aria-hidden="true"
            />
            <Input
              type="search"
              aria-label={t('billing.filters.searchLabel')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('billing.filters.searchPlaceholder')}
              className="pl-9 pr-8"
            />
            {searchQuery.length > 0 ? (
              <button
                type="button"
                aria-label={t('billing.filters.clearSearch')}
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-text-muted hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <p className="text-xs text-text-muted shrink-0">
            {t('billing.filters.resultsCount')
              .replace('{shown}', String(filteredInvoices.length))
              .replace('{total}', String(invoices.length))}
          </p>
        </div>

        <div
          role="group"
          aria-label={t('billing.filters.statusLabel')}
          className="flex flex-wrap items-center gap-1.5"
        >
          {STATUS_FILTER_OPTIONS.map((option) => {
            const isSelected = statusFilter === option;
            const labelKey =
              option === 'all'
                ? 'billing.statuses.all'
                : option === 'issued'
                  ? 'billing.statuses.issued'
                  : option === 'partially_paid'
                    ? 'billing.statuses.partially_paid'
                    : option === 'paid'
                      ? 'billing.statuses.paid'
                      : 'billing.statuses.void';

            return (
              <Button
                key={option}
                type="button"
                size="sm"
                variant={isSelected ? 'default' : 'outline'}
                aria-pressed={isSelected}
                onClick={() => setStatusFilter(option)}
              >
                {t(labelKey)}
              </Button>
            );
          })}
        </div>
      </div>

      {/* Invoices List */}
      {invoices.length === 0 ? (
        <EmptyState
          icon={<Receipt className="h-5 w-5" aria-hidden="true" />}
          title={t('billing.empty.noInvoicesTitle')}
          description={t('billing.empty.noInvoicesDescription')}
          action={
            canManage ? (
              <Button
                type="button"
                size="sm"
                onClick={() => setIsFormOpen(true)}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{t('billing.newInvoiceButton')}</span>
              </Button>
            ) : undefined
          }
        />
      ) : filteredInvoices.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" aria-hidden="true" />}
          title={t('billing.empty.noFilterResultsTitle')}
          description={t('billing.empty.noFilterResultsDescription')}
        />
      ) : (
        <div className="space-y-3">
          {filteredInvoices.map((invoice) => (
            <InvoiceCard
              key={invoice.id}
              invoice={invoice}
              patientName={patientNameById.get(invoice.patientId) ?? null}
            />
          ))}
        </div>
      )}
    </section>
  );
}
