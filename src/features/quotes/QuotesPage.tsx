import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  FileText,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import type { ClinicProvider } from '@/domain/appointments';
import type { PatientRecord } from '@/domain/patients';
import {
  filterQuotes,
  isQuoteStatus,
  QUOTE_STATUSES,
  type ArchivedQuoteRecord,
  type QuoteRecord,
  type QuoteStatusFilter,
  type QuoteWithItems,
  type ValidatedQuoteFormInput,
} from '@/domain/quotes';
import type { TreatmentRecord } from '@/domain/treatments';
import { useAuth } from '@/features/auth/AuthContext';
import { usePatientRepository } from '@/features/patients/PatientRepositoryContext';
import { ArchivedQuoteCard } from '@/features/quotes/ArchivedQuoteCard';
import { QuoteCard } from '@/features/quotes/QuoteCard';
import { QuoteForm } from '@/features/quotes/QuoteForm';
import { getQuoteStatusLabelKey } from '@/features/quotes/quoteI18n';
import { useQuoteRepository } from '@/features/quotes/QuoteRepositoryContext';
import { useTreatmentRepository } from '@/features/treatments/TreatmentRepositoryContext';
import { useI18n, type TranslationKey } from '@/i18n';
import type { IPatientRepository } from '@/services/repositories/patientRepository';
import type { IQuoteRepository } from '@/services/repositories/quoteRepository';
import type { ITreatmentRepository } from '@/services/repositories/treatmentRepository';
import { EmptyState } from '@/ui/components/states/EmptyState';
import { ErrorState } from '@/ui/components/states/ErrorState';
import { LoadingState } from '@/ui/components/states/LoadingState';
import { Badge } from '@/ui/components/ui/badge';
import { Button } from '@/ui/components/ui/button';
import { Input } from '@/ui/components/ui/input';
import { Label } from '@/ui/components/ui/label';
import { Select } from '@/ui/components/ui/select';

export interface QuotesPageProps {
  readonly quoteRepository?: IQuoteRepository | null;
  readonly patientRepository?: IPatientRepository | null;
  readonly treatmentRepository?: ITreatmentRepository | null;
}

type QuotesTab = 'active' | 'archived';
type FeedbackKind = 'none' | 'created' | 'updated' | 'archived' | 'restored';

interface FeedbackState {
  readonly kind: FeedbackKind;
  readonly quoteNumber?: string;
}

const FEEDBACK_KEYS: Readonly<
  Record<
    Exclude<FeedbackKind, 'none'>,
    { readonly title: TranslationKey; readonly description: TranslationKey }
  >
> = Object.freeze({
  created: {
    title: 'quotes.feedback.createdTitle',
    description: 'quotes.feedback.createdDescription',
  },
  updated: {
    title: 'quotes.feedback.updatedTitle',
    description: 'quotes.feedback.updatedDescription',
  },
  archived: {
    title: 'quotes.feedback.archivedTitle',
    description: 'quotes.feedback.archivedDescription',
  },
  restored: {
    title: 'quotes.feedback.restoredTitle',
    description: 'quotes.feedback.restoredDescription',
  },
});

export function QuotesPage({
  quoteRepository,
  patientRepository,
  treatmentRepository,
}: QuotesPageProps) {
  const { status: authStatus, clinic, profile } = useAuth();
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const quoteRepo = useQuoteRepository(quoteRepository);
  const patientRepo = usePatientRepository(patientRepository);
  const treatmentRepo = useTreatmentRepository(treatmentRepository);

  const isAdmin = profile?.role === 'admin';
  const clinicId = clinic?.id ?? null;

  const [activeTab, setActiveTab] = useState<QuotesTab>('active');
  const [quotes, setQuotes] = useState<readonly QuoteRecord[]>([]);
  const [patients, setPatients] = useState<readonly PatientRecord[]>([]);
  const [providers, setProviders] = useState<readonly ClinicProvider[]>([]);
  const [treatments, setTreatments] = useState<readonly TreatmentRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoadError, setHasLoadError] = useState(false);

  const [archivedQuotes, setArchivedQuotes] = useState<
    readonly ArchivedQuoteRecord[]
  >([]);
  const [isLoadingArchived, setIsLoadingArchived] = useState(false);
  const [hasArchivedLoadError, setHasArchivedLoadError] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<QuoteStatusFilter>('all');

  const [isCreateFormOpen, setIsCreateFormOpen] = useState(false);
  const [preselectedPatientId, setPreselectedPatientId] = useState<
    string | undefined
  >(undefined);
  const [editingQuoteWithItems, setEditingQuoteWithItems] =
    useState<QuoteWithItems | null>(null);
  const [isLoadingDraftForEdit, setIsLoadingDraftForEdit] = useState(false);
  const [hasDraftLoadError, setHasDraftLoadError] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>({ kind: 'none' });

  const activeRequestIdRef = useRef(0);
  const archivedRequestIdRef = useRef(0);
  const effectiveTab: QuotesTab = isAdmin ? activeTab : 'active';

  const loadActiveData = useCallback(async () => {
    if (!clinicId || !quoteRepo || !patientRepo) {
      setIsLoading(false);
      return;
    }

    const requestId = ++activeRequestIdRef.current;
    setIsLoading(true);
    setHasLoadError(false);

    try {
      const [loadedQuotes, loadedPatients, loadedProviders, loadedTreatments] =
        await Promise.all([
          quoteRepo.listQuotes(clinicId),
          patientRepo.listPatients(clinicId),
          quoteRepo.listClinicProviders(clinicId),
          treatmentRepo
            ? treatmentRepo.listTreatments(clinicId)
            : Promise.resolve<readonly TreatmentRecord[]>([]),
        ]);

      if (requestId === activeRequestIdRef.current) {
        setQuotes(loadedQuotes);
        setPatients(loadedPatients);
        setProviders(loadedProviders);
        setTreatments(loadedTreatments);
        setIsLoading(false);
      }
    } catch {
      if (requestId === activeRequestIdRef.current) {
        setHasLoadError(true);
        setIsLoading(false);
      }
    }
  }, [clinicId, patientRepo, quoteRepo, treatmentRepo]);

  const loadArchivedQuotes = useCallback(async () => {
    if (!clinicId || !quoteRepo || !isAdmin) {
      setArchivedQuotes([]);
      setIsLoadingArchived(false);
      return;
    }

    const requestId = ++archivedRequestIdRef.current;
    setIsLoadingArchived(true);
    setHasArchivedLoadError(false);

    try {
      const records = await quoteRepo.listArchivedQuotes(clinicId);
      if (requestId === archivedRequestIdRef.current) {
        setArchivedQuotes(records);
        setIsLoadingArchived(false);
      }
    } catch {
      if (requestId === archivedRequestIdRef.current) {
        setHasArchivedLoadError(true);
        setIsLoadingArchived(false);
      }
    }
  }, [clinicId, isAdmin, quoteRepo]);

  useEffect(() => {
    void loadActiveData();
  }, [loadActiveData]);

  useEffect(() => {
    if (effectiveTab === 'archived' && isAdmin) {
      void loadArchivedQuotes();
    }
  }, [effectiveTab, isAdmin, loadArchivedQuotes]);

  const patientNamesById = useMemo(
    () => new Map(patients.map((patient) => [patient.id, patient.fullName])),
    [patients],
  );

  const providerNamesById = useMemo(
    () => new Map(providers.map((provider) => [provider.id, provider.fullName])),
    [providers],
  );

  const activeTreatments = useMemo(
    () => treatments.filter((treatment) => treatment.isActive),
    [treatments],
  );

  // Safe deep-link handling: `/quotes?newQuote=1&patientId=<id>`
  const shouldOpenNewQuoteFromUrl = searchParams.get('newQuote') === '1';
  const requestedPatientIdFromUrl = searchParams.get('patientId')?.trim() ?? '';

  useEffect(() => {
    if (
      !shouldOpenNewQuoteFromUrl ||
      isLoading ||
      hasLoadError ||
      !clinicId ||
      !quoteRepo ||
      !patientRepo
    ) {
      return;
    }

    const validPatientId =
      requestedPatientIdFromUrl.length > 0 &&
      patientNamesById.has(requestedPatientIdFromUrl)
        ? requestedPatientIdFromUrl
        : undefined;

    setActiveTab('active');
    setEditingQuoteWithItems(null);
    setPreselectedPatientId(validPatientId);
    setIsCreateFormOpen(true);

    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('newQuote');
    nextParams.delete('patientId');
    setSearchParams(nextParams, { replace: true });
  }, [
    clinicId,
    hasLoadError,
    isLoading,
    patientNamesById,
    patientRepo,
    quoteRepo,
    requestedPatientIdFromUrl,
    searchParams,
    setSearchParams,
    shouldOpenNewQuoteFromUrl,
  ]);

  const filteredQuotes = useMemo(
    () =>
      filterQuotes(quotes, {
        query: searchQuery,
        status: statusFilter,
        patientNamesById,
      }),
    [patientNamesById, quotes, searchQuery, statusFilter],
  );

  const pageHeader = (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight text-text-primary break-words">
            {t('sections.quotes.title')}
          </h1>
          {!isLoading && !hasLoadError && quoteRepo && patientRepo ? (
            <Badge variant="default" className="shrink-0">
              {(quotes.length === 1
                ? t('quotes.countSingle')
                : t('quotes.countPlural')
              ).replace('{count}', String(quotes.length))}
            </Badge>
          ) : null}
        </div>
        <p className="text-sm text-text-secondary break-words">
          {t('sections.quotes.description')}
        </p>
      </div>

      {!isLoading &&
      !hasLoadError &&
      clinic &&
      quoteRepo &&
      patientRepo &&
      effectiveTab === 'active' ? (
        <Button
          type="button"
          variant={isCreateFormOpen ? 'outline' : 'default'}
          size="sm"
          className="self-start shrink-0"
          onClick={() => {
            setFeedback({ kind: 'none' });
            setEditingQuoteWithItems(null);
            setPreselectedPatientId(undefined);
            setIsCreateFormOpen((prev) => !prev);
          }}
        >
          {isCreateFormOpen ? (
            <>
              <X className="h-4 w-4" aria-hidden="true" />
              <span>{t('quotes.closeFormButton')}</span>
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t('quotes.newQuoteButton')}</span>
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
          title={t('quotes.loadingTitle')}
          description={t('quotes.loadingDescription')}
        />
      </section>
    );
  }

  if (!clinic || !profile || !quoteRepo || !patientRepo) {
    return (
      <section className="space-y-6">
        {pageHeader}
        <EmptyState
          icon={<FileText className="h-6 w-6" aria-hidden="true" />}
          title={t('quotes.unconfiguredTitle')}
          description={t('quotes.unconfiguredDescription')}
        />
      </section>
    );
  }

  if (hasLoadError) {
    return (
      <section className="space-y-6">
        {pageHeader}
        <ErrorState
          title={t('quotes.errors.loadTitle')}
          description={t('quotes.errors.loadDescription')}
          retryLabel={t('states.retry')}
          onRetry={() => void loadActiveData()}
        />
      </section>
    );
  }

  const handleCreateQuote = async (input: ValidatedQuoteFormInput) => {
    const created = await quoteRepo.createDraftQuoteWithItems(clinic.id, input);
    setQuotes((prev) => [created.quote, ...prev]);
    setIsCreateFormOpen(false);
    setPreselectedPatientId(undefined);
    setFeedback({ kind: 'created', quoteNumber: created.quote.quoteNumber });
  };

  const handleStartEditDraft = async (quote: QuoteRecord) => {
    setFeedback({ kind: 'none' });
    setIsCreateFormOpen(false);
    setHasDraftLoadError(false);
    setIsLoadingDraftForEdit(true);
    try {
      const hydrated = await quoteRepo.getQuoteWithItems(quote.id);
      if (hydrated && hydrated.quote.status === 'draft' && !hydrated.deletedAt) {
        setEditingQuoteWithItems(hydrated);
      } else {
        setHasDraftLoadError(true);
      }
    } catch {
      setHasDraftLoadError(true);
    } finally {
      setIsLoadingDraftForEdit(false);
    }
  };

  const handleUpdateDraft = async (input: ValidatedQuoteFormInput) => {
    if (!editingQuoteWithItems) {
      return;
    }

    const updated = await quoteRepo.updateDraftQuote(
      editingQuoteWithItems.quote.id,
      {
        dentistId: input.dentistId,
        validUntil: input.validUntil,
        notes: input.notes,
        items: input.items,
      },
    );

    setQuotes((prev) =>
      prev.map((q) => (q.id === updated.quote.id ? updated.quote : q)),
    );
    setEditingQuoteWithItems(null);
    setFeedback({ kind: 'updated', quoteNumber: updated.quote.quoteNumber });
  };

  const handleArchiveQuote = async (quoteId: string) => {
    await quoteRepo.archiveQuote(quoteId);
    setQuotes((prev) => prev.filter((q) => q.id !== quoteId));
    if (editingQuoteWithItems?.quote.id === quoteId) {
      setEditingQuoteWithItems(null);
    }
    setFeedback({ kind: 'archived' });
  };

  const handleRestoreQuote = async (quoteId: string) => {
    await quoteRepo.restoreQuote(quoteId);
    setArchivedQuotes((prev) => prev.filter((q) => q.id !== quoteId));
    setFeedback({ kind: 'restored' });
    await loadActiveData();
  };

  const activeFeedback =
    feedback.kind !== 'none' ? FEEDBACK_KEYS[feedback.kind] : null;

  return (
    <section className="space-y-6">
      {pageHeader}

      {isAdmin ? (
        <div
          role="tablist"
          aria-label={t('quotes.tabs.ariaLabel')}
          className="inline-flex rounded-lg border border-border bg-surface-card p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === 'active'}
            onClick={() => setActiveTab('active')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              effectiveTab === 'active'
                ? 'bg-primary text-primary-foreground'
                : 'text-text-secondary hover:bg-surface-muted hover:text-text-primary'
            }`}
          >
            <span>{t('quotes.tabs.active')}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === 'archived'}
            onClick={() => {
              setIsCreateFormOpen(false);
              setEditingQuoteWithItems(null);
              setActiveTab('archived');
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              effectiveTab === 'archived'
                ? 'bg-primary text-primary-foreground'
                : 'text-text-secondary hover:bg-surface-muted hover:text-text-primary'
            }`}
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('quotes.tabs.archived')}</span>
          </button>
        </div>
      ) : null}

      {activeFeedback ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start justify-between gap-3 rounded-lg border border-success-border bg-success-bg p-3.5 text-success-foreground"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-success"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-0.5 text-xs">
              <p className="font-semibold break-words">
                {t(activeFeedback.title)}
              </p>
              <p className="text-success-foreground/90 break-words">
                {t(activeFeedback.description).replace(
                  '{number}',
                  feedback.quoteNumber ?? '',
                )}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setFeedback({ kind: 'none' })}
            aria-label={t('shell.dismissNotice')}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      {hasDraftLoadError ? (
        <ErrorState
          title={t('quotes.detail.loadErrorTitle')}
          description={t('quotes.detail.editDraftError')}
        />
      ) : null}

      {effectiveTab === 'active' ? (
        <>
          {isCreateFormOpen ? (
            <QuoteForm
              mode="create"
              clinic={clinic}
              patients={patients}
              providers={providers}
              activeTreatments={activeTreatments}
              preselectedPatientId={preselectedPatientId}
              defaultDentistId={
                profile.role === 'dentist' || profile.role === 'admin'
                  ? profile.id
                  : undefined
              }
              onSubmit={handleCreateQuote}
              onCancel={() => {
                setIsCreateFormOpen(false);
                setPreselectedPatientId(undefined);
              }}
            />
          ) : null}

          {isLoadingDraftForEdit ? (
            <LoadingState
              title={t('quotes.detail.loadingTitle')}
              description={t('quotes.detail.loadingDescription')}
            />
          ) : editingQuoteWithItems ? (
            <QuoteForm
              key={editingQuoteWithItems.quote.updatedAt}
              mode="edit"
              clinic={clinic}
              patients={patients}
              providers={providers}
              activeTreatments={activeTreatments}
              initialQuoteWithItems={editingQuoteWithItems}
              onSubmit={handleUpdateDraft}
              onCancel={() => setEditingQuoteWithItems(null)}
            />
          ) : null}

          {/* Search and status filter */}
          <div className="grid gap-3 rounded-lg border border-border bg-surface-card p-4 sm:grid-cols-12">
            <div className="space-y-1.5 sm:col-span-8">
              <Label htmlFor="quotes-search-input">
                {t('quotes.filters.searchLabel')}
              </Label>
              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute left-3 h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                <Input
                  id="quotes-search-input"
                  value={searchQuery}
                  placeholder={t('quotes.filters.searchPlaceholder')}
                  className="pl-9 pr-9"
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
                {searchQuery.length > 0 ? (
                  <button
                    type="button"
                    aria-label={t('quotes.filters.clearSearch')}
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 rounded p-1 text-text-muted hover:bg-surface-muted hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>

            <div className="space-y-1.5 sm:col-span-4">
              <Label htmlFor="quotes-status-filter">
                {t('quotes.filters.statusLabel')}
              </Label>
              <Select
                id="quotes-status-filter"
                value={statusFilter}
                onChange={(event) => {
                  const val = event.target.value;
                  setStatusFilter(
                    val === 'all' || isQuoteStatus(val) ? val : 'all',
                  );
                }}
              >
                <option value="all">{t('quotes.statuses.all')}</option>
                {QUOTE_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(getQuoteStatusLabelKey(status))}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {quotes.length === 0 ? (
            <EmptyState
              icon={<FileText className="h-6 w-6" aria-hidden="true" />}
              title={t('quotes.empty.noQuotesTitle')}
              description={t('quotes.empty.noQuotesDescription')}
              action={
                !isCreateFormOpen ? (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    onClick={() => setIsCreateFormOpen(true)}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{t('quotes.newQuoteButton')}</span>
                  </Button>
                ) : undefined
              }
            />
          ) : filteredQuotes.length === 0 ? (
            <EmptyState
              icon={<Search className="h-6 w-6" aria-hidden="true" />}
              title={t('quotes.empty.noFilterResultsTitle')}
              description={t('quotes.empty.noFilterResultsDescription')}
            />
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-text-muted">
                {t('quotes.filters.resultsCount')
                  .replace('{shown}', String(filteredQuotes.length))
                  .replace('{total}', String(quotes.length))}
              </p>

              {filteredQuotes.map((quote) => (
                <QuoteCard
                  key={quote.id}
                  quote={quote}
                  patientName={patientNamesById.get(quote.patientId) ?? null}
                  dentistName={providerNamesById.get(quote.dentistId) ?? null}
                  onEditDraft={(target) => void handleStartEditDraft(target)}
                  onArchive={handleArchiveQuote}
                />
              ))}
            </div>
          )}
        </>
      ) : isLoadingArchived ? (
        <LoadingState
          title={t('quotes.loadingTitle')}
          description={t('quotes.loadingDescription')}
        />
      ) : hasArchivedLoadError ? (
        <ErrorState
          title={t('quotes.archived.loadErrorTitle')}
          description={t('quotes.archived.loadErrorDescription')}
          retryLabel={t('states.retry')}
          onRetry={() => void loadArchivedQuotes()}
        />
      ) : archivedQuotes.length === 0 ? (
        <EmptyState
          icon={<Archive className="h-6 w-6" aria-hidden="true" />}
          title={t('quotes.archived.emptyTitle')}
          description={t('quotes.archived.emptyDescription')}
        />
      ) : (
        <div className="space-y-3">
          <Badge variant="warning">
            {(archivedQuotes.length === 1
              ? t('quotes.archived.countSingle')
              : t('quotes.archived.countPlural')
            ).replace('{count}', String(archivedQuotes.length))}
          </Badge>

          {archivedQuotes.map((quote) => (
            <ArchivedQuoteCard
              key={quote.id}
              quote={quote}
              patientName={patientNamesById.get(quote.patientId) ?? null}
              onRestore={handleRestoreQuote}
            />
          ))}
        </div>
      )}
    </section>
  );
}
