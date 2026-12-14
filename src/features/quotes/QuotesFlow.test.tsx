import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '@/App';
import type { ClinicProvider } from '@/domain/appointments';
import type { AuthSessionUser } from '@/domain/auth';
import type { SupportedLocale } from '@/domain/locale';
import type { PatientRecord } from '@/domain/patients';
import {
  calculateQuoteTotalsCents,
  type ArchivedQuoteRecord,
  type QuoteItemRecord,
  type QuoteRecord,
  type QuoteStatus,
  type QuoteWithItems,
} from '@/domain/quotes';
import type { TreatmentRecord } from '@/domain/treatments';
import { AuthProvider } from '@/features/auth/AuthContext';
import { I18nProvider } from '@/i18n';
import en from '@/i18n/locales/en.json';
import es from '@/i18n/locales/es.json';
import type { IAuthService } from '@/services/auth/authService';
import type {
  ClinicSummary,
  IClinicAccessRepository,
  UserProfile,
} from '@/services/repositories/clinicAccessRepository';
import type { IPatientRepository } from '@/services/repositories/patientRepository';
import type {
  CreateQuoteInput,
  IQuoteRepository,
  UpdateDraftQuoteInput,
} from '@/services/repositories/quoteRepository';
import type { ITreatmentRepository } from '@/services/repositories/treatmentRepository';
import { InMemoryStorageAdapter } from '@/services/storage/storageAdapter';
import type { ClinicRole } from '@/services/supabase/database.types';

const SYNTHETIC_USER: AuthSessionUser = Object.freeze({
  id: '00000000-0000-0000-0000-000000001001',
  email: 'admin.quotes@dentalcare.test',
});

const SYNTHETIC_CLINIC_DUAL: ClinicSummary = Object.freeze({
  id: '00000000-0000-0000-0000-000000000100',
  name: 'Clínica Sintética Caracas Dual',
  currencyCode: 'USD',
  currencySymbol: '$',
  taxRateBps: 500,
  taxLabel: 'VAT',
  timezone: 'America/Caracas',
  defaultLocale: 'en',
  secondaryCurrencyCode: 'VES',
  secondaryCurrencySymbol: 'Bs.',
  exchangeRateMicros: 50_000_000,
  exchangeRateUpdatedAt: '2026-12-13T08:00:00Z',
});

const SEED_PATIENTS: readonly PatientRecord[] = Object.freeze([
  Object.freeze({
    id: 'patient-1',
    clinicId: SYNTHETIC_CLINIC_DUAL.id,
    fullName: 'Sofía Martínez Sintética',
    phone: '+58 412 000 1001',
    email: 'sofia.synthetic@dentalcare.test',
    dateOfBirth: '1991-04-10',
    medicalAlerts: 'CRITICAL SECRET PENICILLIN ALLERGY',
    generalNotes: 'Private clinical general note',
    createdAt: '2026-11-26T08:00:00Z',
    updatedAt: '2026-11-26T08:00:00Z',
  }),
  Object.freeze({
    id: 'patient-2',
    clinicId: SYNTHETIC_CLINIC_DUAL.id,
    fullName: 'Tariq Al Mansoor Synthetic',
    phone: '+971 50 000 2002',
    email: 'tariq.synthetic@dentalcare.test',
    dateOfBirth: '1988-09-14',
    medicalAlerts: null,
    generalNotes: null,
    createdAt: '2026-11-26T08:00:00Z',
    updatedAt: '2026-11-26T08:00:00Z',
  }),
]);

const SEED_PROVIDERS: readonly ClinicProvider[] = Object.freeze([
  Object.freeze({
    id: SYNTHETIC_USER.id,
    fullName: 'Dr. Nur Synthetic',
    role: 'admin',
  }),
  Object.freeze({
    id: 'dentist-2',
    fullName: 'Dr. Rami Synthetic',
    role: 'dentist',
  }),
]);

const SEED_TREATMENTS: readonly TreatmentRecord[] = Object.freeze([
  Object.freeze({
    id: 'tr-clean-1',
    clinicId: SYNTHETIC_CLINIC_DUAL.id,
    code: 'CLEAN-01',
    nameEn: 'Ultrasonic Cleaning',
    nameEs: 'Limpieza Ultrasónica',
    category: 'preventive',
    defaultPriceCents: 10_000, // $100.00
    defaultDurationMin: 45,
    isActive: true,
    createdAt: '2026-11-27T08:00:00Z',
    updatedAt: '2026-11-27T08:00:00Z',
  }),
]);

function createProfile(
  role: ClinicRole,
  preferredLocale: SupportedLocale = 'en',
): UserProfile {
  return Object.freeze({
    id: SYNTHETIC_USER.id,
    clinicId: SYNTHETIC_CLINIC_DUAL.id,
    fullName: `Synthetic ${role}`,
    role,
    preferredLocale,
    isActive: true,
  });
}

function createAuthRig(
  role: ClinicRole,
  preferredLocale: SupportedLocale = 'en',
  clinic: ClinicSummary = SYNTHETIC_CLINIC_DUAL,
) {
  const authService: IAuthService = {
    getCurrentSession: vi.fn().mockResolvedValue(SYNTHETIC_USER),
    signInWithPassword: vi.fn().mockResolvedValue(SYNTHETIC_USER),
    signOut: vi.fn().mockResolvedValue(undefined),
    onAuthStateChange: () => () => {},
  };

  const clinicRepository: IClinicAccessRepository = {
    getActiveClinic: vi.fn().mockResolvedValue(clinic),
    getCurrentProfile: vi
      .fn()
      .mockResolvedValue(createProfile(role, preferredLocale)),
    updatePreferredLocale: vi.fn().mockResolvedValue(undefined),
    updateClinicSettings: vi.fn(),
    updateClinicDualCurrency: vi.fn(),
    appendAuditLog: vi.fn().mockResolvedValue(undefined),
  };

  return { authService, clinicRepository };
}

function createMockPatientRepository(
  patients: readonly PatientRecord[] = SEED_PATIENTS,
): IPatientRepository {
  return {
    listPatients: vi.fn().mockResolvedValue(patients),
    listArchivedPatients: vi.fn().mockResolvedValue([]),
    getPatientById: vi.fn().mockImplementation(async (id: string) => {
      return patients.find((p) => p.id === id) ?? null;
    }),
    createPatient: vi.fn(),
    updatePatient: vi.fn(),
    archivePatient: vi.fn(),
    restorePatient: vi.fn(),
  };
}

function createMockTreatmentRepository(
  treatments: readonly TreatmentRecord[] = SEED_TREATMENTS,
): ITreatmentRepository {
  return {
    listTreatments: vi.fn().mockResolvedValue(treatments),
    listArchivedTreatments: vi.fn().mockResolvedValue([]),
    createTreatment: vi.fn(),
    updateTreatment: vi.fn(),
    archiveTreatment: vi.fn(),
    restoreTreatment: vi.fn(),
  };
}

function createInMemoryQuoteRepository(
  clinic: ClinicSummary = SYNTHETIC_CLINIC_DUAL,
  seed: readonly QuoteWithItems[] = [],
) {
  const store = new Map<string, QuoteWithItems>();
  for (const entry of seed) {
    store.set(entry.quote.id, entry);
  }
  let seq = seed.length;
  let itemSeq = 100;

  const repo: IQuoteRepository = {
    listClinicProviders: vi.fn().mockResolvedValue(SEED_PROVIDERS),
    listQuotes: vi.fn().mockImplementation(async (clinicId: string) => {
      return Object.freeze(
        [...store.values()]
          .filter(
            (entry) =>
              entry.quote.clinicId === clinicId && entry.deletedAt === null,
          )
          .map((entry) => entry.quote),
      );
    }),
    listArchivedQuotes: vi.fn().mockImplementation(async (clinicId: string) => {
      return Object.freeze(
        [...store.values()]
          .filter(
            (entry) =>
              entry.quote.clinicId === clinicId && entry.deletedAt !== null,
          )
          .map(
            (entry): ArchivedQuoteRecord =>
              Object.freeze({
                ...entry.quote,
                deletedAt: entry.deletedAt!,
              }),
          ),
      );
    }),
    getQuoteWithItems: vi.fn().mockImplementation(async (quoteId: string) => {
      return store.get(quoteId) ?? null;
    }),
    listQuotesByPatient: vi
      .fn()
      .mockImplementation(async (clinicId: string, patientId: string) => {
        return Object.freeze(
          [...store.values()]
            .filter(
              (entry) =>
                entry.quote.clinicId === clinicId &&
                entry.quote.patientId === patientId &&
                entry.deletedAt === null,
            )
            .map((entry) => entry.quote),
        );
      }),
    createDraftQuoteWithItems: vi
      .fn()
      .mockImplementation(async (clinicId: string, input: CreateQuoteInput) => {
        seq += 1;
        const quoteId = `quote-${seq}`;
        const quoteNumber = `Q-${String(seq).padStart(5, '0')}`;
        const totals = calculateQuoteTotalsCents(
          input.items,
          clinic.taxRateBps,
        );
        const nowIso = '2026-12-13T10:00:00Z';

        const quote: QuoteRecord = Object.freeze({
          id: quoteId,
          clinicId,
          patientId: input.patientId,
          dentistId: input.dentistId,
          quoteNumber,
          status: 'draft',
          currencyCode: clinic.currencyCode,
          currencySymbol: clinic.currencySymbol,
          taxRateBps: clinic.taxRateBps,
          taxLabel: clinic.taxLabel,
          secondaryCurrencyCode: clinic.secondaryCurrencyCode ?? null,
          secondaryCurrencySymbol: clinic.secondaryCurrencySymbol ?? null,
          exchangeRateMicros: clinic.exchangeRateMicros ?? null,
          subtotalCents: totals.subtotalCents,
          taxCents: totals.taxCents,
          totalCents: totals.totalCents,
          validUntil: input.validUntil,
          notes: input.notes,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        const items: QuoteItemRecord[] = input.items.map((item, idx) =>
          Object.freeze({
            id: `qi-${++itemSeq}`,
            clinicId,
            quoteId,
            treatmentId: item.treatmentId,
            sortOrder: idx,
            treatmentCode: item.treatmentCode,
            description: item.description,
            quantity: item.quantity,
            unitPriceCents: item.unitPriceCents,
            lineTotalCents: totals.lineTotalsCents[idx] ?? 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        );

        const hydrated: QuoteWithItems = Object.freeze({
          quote,
          deletedAt: null,
          items: Object.freeze(items),
        });
        store.set(quoteId, hydrated);
        return hydrated;
      }),
    updateDraftQuote: vi
      .fn()
      .mockImplementation(
        async (quoteId: string, input: UpdateDraftQuoteInput) => {
          const current = store.get(quoteId);
          if (!current) {
            throw new Error('Quote not found');
          }
          const totals = calculateQuoteTotalsCents(
            input.items,
            current.quote.taxRateBps,
          );
          const nowIso = '2026-12-13T11:00:00Z';
          const updatedQuote: QuoteRecord = Object.freeze({
            ...current.quote,
            dentistId: input.dentistId,
            validUntil: input.validUntil,
            notes: input.notes,
            subtotalCents: totals.subtotalCents,
            taxCents: totals.taxCents,
            totalCents: totals.totalCents,
            updatedAt: nowIso,
          });
          const updatedItems: QuoteItemRecord[] = input.items.map((item, idx) =>
            Object.freeze({
              id: item.id ?? `qi-${++itemSeq}`,
              clinicId: current.quote.clinicId,
              quoteId,
              treatmentId: item.treatmentId,
              sortOrder: idx,
              treatmentCode: item.treatmentCode,
              description: item.description,
              quantity: item.quantity,
              unitPriceCents: item.unitPriceCents,
              lineTotalCents: totals.lineTotalsCents[idx] ?? 0,
              createdAt: nowIso,
              updatedAt: nowIso,
            }),
          );
          const hydrated: QuoteWithItems = Object.freeze({
            quote: updatedQuote,
            deletedAt: null,
            items: Object.freeze(updatedItems),
          });
          store.set(quoteId, hydrated);
          return hydrated;
        },
      ),
    updateQuoteStatus: vi
      .fn()
      .mockImplementation(async (quoteId: string, status: QuoteStatus) => {
        const current = store.get(quoteId);
        if (!current) {
          throw new Error('Quote not found');
        }
        const updatedQuote: QuoteRecord = Object.freeze({
          ...current.quote,
          status,
          updatedAt: '2026-12-13T12:00:00Z',
        });
        store.set(
          quoteId,
          Object.freeze({
            ...current,
            quote: updatedQuote,
          }),
        );
        return updatedQuote;
      }),
    archiveQuote: vi.fn().mockImplementation(async (quoteId: string) => {
      const current = store.get(quoteId);
      if (current) {
        store.set(
          quoteId,
          Object.freeze({
            ...current,
            deletedAt: '2026-12-13T13:00:00Z',
          }),
        );
      }
    }),
    restoreQuote: vi.fn().mockImplementation(async (quoteId: string) => {
      const current = store.get(quoteId);
      if (current) {
        store.set(
          quoteId,
          Object.freeze({
            ...current,
            deletedAt: null,
          }),
        );
      }
    }),
  };

  return repo;
}

function renderQuotesApp(options: {
  initialRoute?: string;
  role?: ClinicRole;
  locale?: SupportedLocale;
  clinic?: ClinicSummary;
  quoteRepository?: IQuoteRepository | null;
  patientRepository?: IPatientRepository | null;
  treatmentRepository?: ITreatmentRepository | null;
}) {
  const { authService, clinicRepository } = createAuthRig(
    options.role ?? 'admin',
    options.locale ?? 'en',
    options.clinic ?? SYNTHETIC_CLINIC_DUAL,
  );
  const storage = new InMemoryStorageAdapter();
  storage.setItem('dentalcare.locale', options.locale ?? 'en');

  return render(
    <I18nProvider storage={storage} initialLocale={options.locale ?? 'en'}>
      <AuthProvider
        authService={authService}
        clinicAccessRepository={clinicRepository}
      >
        <MemoryRouter initialEntries={[options.initialRoute ?? '/quotes']}>
          <AppRoutes
            quoteRepository={options.quoteRepository}
            patientRepository={
              options.patientRepository !== undefined
                ? options.patientRepository
                : createMockPatientRepository()
            }
            treatmentRepository={
              options.treatmentRepository !== undefined
                ? options.treatmentRepository
                : createMockTreatmentRepository()
            }
          />
        </MemoryRouter>
      </AuthProvider>
    </I18nProvider>,
  );
}

describe('T-10 Quotes UI & Printable Flow', () => {
  it('renders Loading, Error (with Retry), and Empty states while always preserving the Quotes H1 heading', async () => {
    const user = userEvent.setup();
    let resolveLoad: ((value: readonly QuoteRecord[]) => void) | null = null;
    const baseRepo = createInMemoryQuoteRepository();

    const listQuotesSpy = vi
      .fn<IQuoteRepository['listQuotes']>()
      .mockImplementationOnce(
        () =>
          new Promise<readonly QuoteRecord[]>((resolve) => {
            resolveLoad = resolve;
          }),
      )
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce([]);

    const repo: IQuoteRepository = {
      ...baseRepo,
      listQuotes: listQuotesSpy,
    };

    const firstRender = renderQuotesApp({ quoteRepository: repo });

    // Loading state + H1 always visible
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: en.sections.quotes.title,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(en.quotes.loadingTitle)).toBeInTheDocument();

    await waitFor(() => {
      expect(listQuotesSpy).toHaveBeenCalledTimes(1);
    });

    // Resolve initial load -> Empty state
    resolveLoad!([]);
    expect(
      await screen.findByText(en.quotes.empty.noQuotesTitle),
    ).toBeInTheDocument();

    firstRender.unmount();

    // Re-render with failing load -> Error state + Retry succeeds to Empty state
    const failingRepo: IQuoteRepository = {
      ...baseRepo,
      listQuotes: vi
        .fn<IQuoteRepository['listQuotes']>()
        .mockRejectedValueOnce(new Error('DB timeout'))
        .mockResolvedValueOnce([]),
    };

    renderQuotesApp({ quoteRepository: failingRepo });
    expect(
      await screen.findByText(en.quotes.errors.loadTitle),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: en.states.retry }));
    expect(
      await screen.findByText(en.quotes.empty.noQuotesTitle),
    ).toBeInTheDocument();
  });

  it('creates a multi-line quote (catalog + custom item), verifies live exact math & dual-currency preview, transitions Draft -> Sent -> Accepted, and prints without medical alerts', async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const quoteRepo = createInMemoryQuoteRepository();

    renderQuotesApp({ quoteRepository: quoteRepo, role: 'admin', locale: 'en' });

    // Open New quote form
    const newButtons = await screen.findAllByRole('button', {
      name: en.quotes.newQuoteButton,
    });
    await user.click(newButtons[0]!);

    // Add 1 line from catalog (CLEAN-01 = $100.00)
    await user.click(
      screen.getByRole('button', { name: en.quotes.form.addFromCatalogButton }),
    );

    // Add 1 custom line item ($50.00 x 2 = $100.00) -> combined subtotal = $200.00, 5% VAT = $10.00, total = $210.00, dual @ 50 Bs./$ = Bs. 10,500.00
    await user.click(
      screen.getByRole('button', { name: en.quotes.form.addManualItemButton }),
    );

    const descInputs = screen.getAllByLabelText(
      en.quotes.form.itemDescriptionLabel,
    );
    await user.type(descInputs[1]!, 'Custom Fluoride Tray');

    const qtyInputs = screen.getAllByLabelText(en.quotes.form.itemQuantityLabel);
    await user.clear(qtyInputs[1]!);
    await user.type(qtyInputs[1]!, '2');

    const priceInputs = screen.getAllByLabelText(
      en.quotes.form.itemUnitPriceLabel.replace('{currency}', 'USD'),
    );
    await user.clear(priceInputs[1]!);
    await user.type(priceInputs[1]!, '50.00');

    // Live exact totals & dual currency equivalent
    expect(screen.getByTestId('quote-form-subtotal')).toHaveTextContent(
      '$200.00',
    );
    expect(screen.getByTestId('quote-form-tax')).toHaveTextContent('$10.00');
    expect(screen.getByTestId('quote-form-total')).toHaveTextContent('$210.00');
    expect(screen.getByTestId('quote-form-dual-total')).toHaveTextContent(
      'Bs. 10,500.00',
    );

    await user.click(
      screen.getByRole('button', { name: en.quotes.form.submitCreateButton }),
    );

    // Newly created Q-00001 appears in list
    expect(await screen.findByText('Q-00001')).toBeInTheDocument();
    expect(screen.getByText('$210.00')).toBeInTheDocument();

    // Open printable detail view `/quotes/quote-1`
    await user.click(
      screen.getByRole('link', { name: en.quotes.card.viewPrintButton }),
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Q-00001' }),
    ).toBeInTheDocument();

    // Verify Print button triggers window.print()
    await user.click(
      screen.getByRole('button', { name: en.quotes.detail.printButton }),
    );
    expect(printSpy).toHaveBeenCalledTimes(1);

    // PRIVACY: Medical alerts MUST NEVER appear on the printable quote
    expect(
      screen.queryByText(/PENICILLIN/i),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Sofía Martínez Sintética')).toBeInTheDocument();
    expect(screen.getByText('Ultrasonic Cleaning')).toBeInTheDocument();
    expect(screen.getByText('Custom Fluoride Tray')).toBeInTheDocument();
    expect(screen.getByText(/Bs\. 10,500\.00/)).toBeInTheDocument();

    // Transition Draft -> Sent -> Accepted
    await user.click(
      screen.getByRole('button', { name: en.quotes.detail.markAsSentButton }),
    );
    expect(
      await screen.findByRole('button', {
        name: en.quotes.detail.markAsAcceptedButton,
      }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', {
        name: en.quotes.detail.markAsAcceptedButton,
      }),
    );

    // Accepted quote is terminal/frozen: Edit & status transition buttons disappear
    expect(
      await screen.findByText(en.quotes.detail.frozenStatusHint),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: en.quotes.detail.editDraftButton }),
    ).not.toBeInTheDocument();

    printSpy.mockRestore();
  });

  it('archives with inline UI confirmation, shows admin read-only archived view (M-04), restores, supports deep-link, and switches EN <-> ES', async () => {
    const user = userEvent.setup();
    const seededQuote: QuoteWithItems = Object.freeze({
      quote: Object.freeze({
        id: 'quote-seed-1',
        clinicId: SYNTHETIC_CLINIC_DUAL.id,
        patientId: 'patient-2',
        dentistId: SYNTHETIC_USER.id,
        quoteNumber: 'Q-00001',
        status: 'draft',
        currencyCode: 'USD',
        currencySymbol: '$',
        taxRateBps: 500,
        taxLabel: 'VAT',
        secondaryCurrencyCode: null,
        secondaryCurrencySymbol: null,
        exchangeRateMicros: null,
        subtotalCents: 10_000,
        taxCents: 500,
        totalCents: 10_500,
        validUntil: '2027-01-12',
        notes: null,
        createdAt: '2026-12-13T10:00:00Z',
        updatedAt: '2026-12-13T10:00:00Z',
      }),
      deletedAt: null,
      items: Object.freeze([
        Object.freeze({
          id: 'item-seed-1',
          clinicId: SYNTHETIC_CLINIC_DUAL.id,
          quoteId: 'quote-seed-1',
          treatmentId: 'tr-clean-1',
          sortOrder: 0,
          treatmentCode: 'CLEAN-01',
          description: 'Ultrasonic Cleaning',
          quantity: 1,
          unitPriceCents: 10_000,
          lineTotalCents: 10_000,
          createdAt: '2026-12-13T10:00:00Z',
          updatedAt: '2026-12-13T10:00:00Z',
        }),
      ]),
    });

    const quoteRepo = createInMemoryQuoteRepository(SYNTHETIC_CLINIC_DUAL, [
      seededQuote,
    ]);

    // 1. Deep-link `/quotes?newQuote=1&patientId=patient-2` opens create form preselected for patient-2
    renderQuotesApp({
      initialRoute: '/quotes?newQuote=1&patientId=patient-2',
      quoteRepository: quoteRepo,
      role: 'admin',
      locale: 'en',
    });

    const patientSelect = (await screen.findByLabelText(
      en.quotes.form.patientLabel,
    )) as HTMLSelectElement;
    expect(patientSelect.value).toBe('patient-2');

    // Close form to inspect list and test archiving
    await user.click(
      screen.getByRole('button', { name: en.quotes.form.cancelButton }),
    );

    expect(await screen.findByText('Q-00001')).toBeInTheDocument();

    // Archive via inline UI confirmation
    await user.click(
      screen.getByRole('button', { name: en.quotes.card.archiveButton }),
    );
    await user.click(
      screen.getByRole('button', {
        name: en.quotes.card.archiveConfirm.confirmButton,
      }),
    );

    await waitFor(() => {
      expect(screen.queryByText('Q-00001')).not.toBeInTheDocument();
    });

    // Switch to Archived tab (admin only)
    await user.click(
      screen.getByRole('tab', { name: en.quotes.tabs.archived }),
    );
    expect(await screen.findByText('Q-00001')).toBeInTheDocument();

    // Open archived quote detail -> M-04 read-only banner + NO edit/status/archive buttons
    await user.click(
      screen.getByRole('link', { name: en.quotes.card.viewPrintButton }),
    );
    expect(
      await screen.findByText(en.quotes.detail.archivedBannerTitle),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: en.quotes.detail.editDraftButton }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: en.quotes.detail.markAsSentButton }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: en.quotes.detail.archiveButton }),
    ).not.toBeInTheDocument();

    // Go back, switch to Archived tab, and restore quote
    await user.click(
      screen.getByRole('link', { name: en.quotes.detail.backToList }),
    );
    await user.click(
      await screen.findByRole('tab', { name: en.quotes.tabs.archived }),
    );
    await user.click(
      await screen.findByRole('button', {
        name: en.quotes.archived.restoreButton,
      }),
    );
    await user.click(
      screen.getByRole('button', {
        name: en.quotes.archived.restoreConfirm.confirmButton,
      }),
    );

    // Switch back to Active tab -> Q-00001 is restored
    await user.click(screen.getByRole('tab', { name: en.quotes.tabs.active }));
    expect(await screen.findByText('Q-00001')).toBeInTheDocument();

    // Switch language EN -> ES and verify Spanish labels render cleanly
    const header = screen.getByRole('banner');
    await user.click(
      within(header).getByRole('button', { name: en.language.switchToEs }),
    );
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: es.sections.quotes.title,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(es.quotes.statuses.draft).length,
    ).toBeGreaterThanOrEqual(2);
  });
});
