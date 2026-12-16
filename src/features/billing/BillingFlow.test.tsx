import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '@/App';
import type { ClinicProvider } from '@/domain/appointments';
import type { AuthSessionUser } from '@/domain/auth';
import {
  calculateInvoiceTotalsCents,
  type InvoiceItemRecord,
  type InvoiceRecord,
  type InvoiceWithDetails,
  type PaymentRecord,
} from '@/domain/invoices';
import type { SupportedLocale } from '@/domain/locale';
import type { PatientRecord } from '@/domain/patients';
import type { QuoteWithItems } from '@/domain/quotes';
import type { TreatmentRecord } from '@/domain/treatments';
import { AuthProvider } from '@/features/auth/AuthContext';
import { I18nProvider } from '@/i18n';
import en from '@/i18n/locales/en.json';
import type { IAuthService } from '@/services/auth/authService';
import type {
  ClinicSummary,
  IClinicAccessRepository,
  UserProfile,
} from '@/services/repositories/clinicAccessRepository';
import {
  InvoiceRepositoryError,
  type CreateInvoiceInput,
  type GetInvoiceDetailsOptions,
  type IInvoiceRepository,
  type RecordPaymentInput,
} from '@/services/repositories/invoiceRepository';
import type { IPatientRepository } from '@/services/repositories/patientRepository';
import type { IQuoteRepository } from '@/services/repositories/quoteRepository';
import type { ITreatmentRepository } from '@/services/repositories/treatmentRepository';
import { InMemoryStorageAdapter } from '@/services/storage/storageAdapter';
import type { ClinicRole } from '@/services/supabase/database.types';

const SYNTHETIC_USER: AuthSessionUser = Object.freeze({
  id: '00000000-0000-0000-0000-000000002001',
  email: 'admin.billing@dentalcare.test',
});

const SYNTHETIC_CLINIC: ClinicSummary = Object.freeze({
  id: '00000000-0000-0000-0000-000000000200',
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
  exchangeRateUpdatedAt: '2026-12-14T08:00:00Z',
});

const SEED_PATIENTS: readonly PatientRecord[] = Object.freeze([
  Object.freeze({
    id: 'patient-1',
    clinicId: SYNTHETIC_CLINIC.id,
    fullName: 'Sofía Martínez Sintética',
    phone: '+58 412 000 1001',
    email: 'sofia.synthetic@dentalcare.test',
    dateOfBirth: '1991-04-10',
    medicalAlerts: 'SECRET ANAPHYLACTIC PENICILLIN ALLERGY',
    generalNotes: 'Private clinical note',
    createdAt: '2026-11-26T08:00:00Z',
    updatedAt: '2026-11-26T08:00:00Z',
  }),
]);

const SEED_TREATMENTS: readonly TreatmentRecord[] = Object.freeze([
  Object.freeze({
    id: 'tr-clean-1',
    clinicId: SYNTHETIC_CLINIC.id,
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

const SEED_PROVIDERS: readonly ClinicProvider[] = Object.freeze([
  Object.freeze({
    id: SYNTHETIC_USER.id,
    fullName: 'Dr. Nur Synthetic',
    role: 'admin',
  }),
]);

const ACCEPTED_QUOTE: QuoteWithItems = Object.freeze({
  quote: Object.freeze({
    id: 'quote-accepted-1',
    clinicId: SYNTHETIC_CLINIC.id,
    patientId: 'patient-1',
    dentistId: SYNTHETIC_USER.id,
    quoteNumber: 'Q-00001',
    status: 'accepted',
    currencyCode: 'USD',
    currencySymbol: '$',
    taxRateBps: 500,
    taxLabel: 'VAT',
    secondaryCurrencyCode: 'VES',
    secondaryCurrencySymbol: 'Bs.',
    exchangeRateMicros: 50_000_000,
    subtotalCents: 20_000,
    taxCents: 1_000,
    totalCents: 21_000,
    validUntil: '2026-12-31',
    notes: 'Two sessions',
    createdAt: '2026-12-13T10:00:00Z',
    updatedAt: '2026-12-13T10:00:00Z',
  }),
  deletedAt: null,
  items: Object.freeze([
    Object.freeze({
      id: 'qi-1',
      clinicId: SYNTHETIC_CLINIC.id,
      quoteId: 'quote-accepted-1',
      treatmentId: 'tr-clean-1',
      sortOrder: 0,
      treatmentCode: 'CLEAN-01',
      description: 'Ultrasonic Cleaning',
      quantity: 2,
      unitPriceCents: 10_000,
      lineTotalCents: 20_000,
      createdAt: '2026-12-13T10:00:00Z',
      updatedAt: '2026-12-13T10:00:00Z',
    }),
  ]),
});

function createProfile(
  role: ClinicRole,
  preferredLocale: SupportedLocale = 'en',
): UserProfile {
  return Object.freeze({
    id: SYNTHETIC_USER.id,
    clinicId: SYNTHETIC_CLINIC.id,
    fullName: `Synthetic ${role}`,
    role,
    preferredLocale,
    isActive: true,
  });
}

function createAuthRig(role: ClinicRole) {
  const authService: IAuthService = {
    getCurrentSession: vi.fn().mockResolvedValue(SYNTHETIC_USER),
    signInWithPassword: vi.fn().mockResolvedValue(SYNTHETIC_USER),
    signOut: vi.fn().mockResolvedValue(undefined),
    onAuthStateChange: () => () => {},
  };

  const clinicAccessRepository: IClinicAccessRepository = {
    getCurrentProfile: vi.fn().mockResolvedValue(createProfile(role)),
    getActiveClinic: vi.fn().mockResolvedValue(SYNTHETIC_CLINIC),
    updatePreferredLocale: vi.fn().mockResolvedValue(undefined),
    updateClinicSettings: vi.fn().mockResolvedValue(SYNTHETIC_CLINIC),
    updateClinicDualCurrency: vi.fn().mockResolvedValue(SYNTHETIC_CLINIC),
    appendAuditLog: vi.fn().mockResolvedValue(undefined),
  };

  return { authService, clinicAccessRepository };
}

class InMemoryInvoiceRepository implements IInvoiceRepository {
  private seq = 0;
  private readonly store = new Map<string, InvoiceWithDetails>();
  readonly getDetailsSpy = vi.fn<
    (
      invoiceId: string,
      options?: GetInvoiceDetailsOptions,
    ) => Promise<InvoiceWithDetails | null>
  >();

  constructor(seed: readonly InvoiceWithDetails[] = []) {
    for (const entry of seed) {
      this.store.set(entry.invoice.id, entry);
      this.seq += 1;
    }
  }

  async listInvoices(clinicId: string): Promise<readonly InvoiceRecord[]> {
    return Object.freeze(
      Array.from(this.store.values())
        .map((e) => e.invoice)
        .filter((inv) => inv.clinicId === clinicId),
    );
  }

  async listInvoicesByPatient(
    clinicId: string,
    patientId: string,
  ): Promise<readonly InvoiceRecord[]> {
    return Object.freeze(
      Array.from(this.store.values())
        .map((e) => e.invoice)
        .filter(
          (inv) => inv.clinicId === clinicId && inv.patientId === patientId,
        ),
    );
  }

  async getInvoiceByQuoteId(
    clinicId: string,
    quoteId: string,
  ): Promise<InvoiceRecord | null> {
    const found = Array.from(this.store.values())
      .map((e) => e.invoice)
      .find(
        (inv) =>
          inv.clinicId === clinicId &&
          inv.quoteId === quoteId &&
          inv.status !== 'void',
      );
    return found ?? null;
  }

  async getInvoiceWithDetails(
    invoiceId: string,
    options?: GetInvoiceDetailsOptions,
  ): Promise<InvoiceWithDetails | null> {
    const entry = this.store.get(invoiceId) ?? null;
    const result = entry
      ? Object.freeze({
          invoice: entry.invoice,
          items: entry.items,
          payments:
            options?.includePayments === false
              ? Object.freeze([])
              : entry.payments,
        })
      : null;
    this.getDetailsSpy(invoiceId, options);
    return result;
  }

  async createAndIssueInvoice(
    clinicId: string,
    input: CreateInvoiceInput,
  ): Promise<InvoiceWithDetails> {
    if (input.quoteId) {
      const existing = await this.getInvoiceByQuoteId(clinicId, input.quoteId);
      if (existing) {
        throw new InvoiceRepositoryError(
          'quote_already_invoiced',
          'Accepted quote already invoiced (code: 23505)',
          '23505',
        );
      }
    }

    this.seq += 1;
    const id = `inv-${this.seq}`;
    const invoiceNumber = `INV-${String(this.seq).padStart(5, '0')}`;
    const totals = calculateInvoiceTotalsCents(
      input.items,
      SYNTHETIC_CLINIC.taxRateBps,
    );
    const now = '2026-12-14T10:00:00.000Z';

    const items: InvoiceItemRecord[] = input.items.map((item, idx) =>
      Object.freeze({
        id: `${id}-item-${idx}`,
        clinicId,
        invoiceId: id,
        treatmentId: item.treatmentId,
        sortOrder: idx,
        treatmentCode: item.treatmentCode,
        description: item.description,
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
        lineTotalCents: totals.lineTotalsCents[idx] ?? 0,
        createdAt: now,
        updatedAt: now,
      }),
    );

    const invoice: InvoiceRecord = Object.freeze({
      id,
      clinicId,
      patientId: input.patientId,
      quoteId: input.quoteId,
      invoiceNumber,
      status: 'issued',
      currencyCode: SYNTHETIC_CLINIC.currencyCode,
      currencySymbol: SYNTHETIC_CLINIC.currencySymbol,
      taxRateBps: SYNTHETIC_CLINIC.taxRateBps,
      taxLabel: SYNTHETIC_CLINIC.taxLabel,
      secondaryCurrencyCode: SYNTHETIC_CLINIC.secondaryCurrencyCode ?? null,
      secondaryCurrencySymbol: SYNTHETIC_CLINIC.secondaryCurrencySymbol ?? null,
      exchangeRateMicros: SYNTHETIC_CLINIC.exchangeRateMicros ?? null,
      subtotalCents: totals.subtotalCents,
      taxCents: totals.taxCents,
      totalCents: totals.totalCents,
      paidCents: 0,
      balanceCents: totals.totalCents,
      issuedAt: now,
      dueDate: input.dueDate,
      notes: input.notes,
      voidedAt: null,
      voidedBy: null,
      voidReason: null,
      createdAt: now,
      updatedAt: now,
    });

    const details: InvoiceWithDetails = Object.freeze({
      invoice,
      items: Object.freeze(items),
      payments: Object.freeze([]),
    });
    this.store.set(id, details);
    return details;
  }

  async recordPayment(
    clinicId: string,
    input: RecordPaymentInput,
  ): Promise<InvoiceWithDetails> {
    const existing = this.store.get(input.invoiceId);
    if (!existing) {
      throw new Error('Not found');
    }
    if (input.amountCents > existing.invoice.balanceCents) {
      throw new InvoiceRepositoryError(
        'payment_exceeds_balance',
        'Overpayment (code: 23514)',
        '23514',
      );
    }

    const payment: PaymentRecord = Object.freeze({
      id: `pay-${existing.payments.length + 1}`,
      clinicId,
      invoiceId: input.invoiceId,
      amountCents: input.amountCents,
      method: input.method,
      paidAt: '2026-12-14T12:00:00.000Z',
      reference: input.reference,
      recordedBy: SYNTHETIC_USER.id,
      createdAt: '2026-12-14T12:00:00.000Z',
    });

    const nextPaid = existing.invoice.paidCents + input.amountCents;
    const nextBalance = existing.invoice.totalCents - nextPaid;
    const nextStatus = nextBalance === 0 ? 'paid' : 'partially_paid';

    const updated: InvoiceWithDetails = Object.freeze({
      invoice: Object.freeze({
        ...existing.invoice,
        paidCents: nextPaid,
        balanceCents: nextBalance,
        status: nextStatus,
      }),
      items: existing.items,
      payments: Object.freeze([payment, ...existing.payments]),
    });

    this.store.set(input.invoiceId, updated);
    return updated;
  }

  async voidInvoice(
    invoiceId: string,
    voidReason: string | null,
  ): Promise<InvoiceRecord> {
    const existing = this.store.get(invoiceId);
    if (!existing) {
      throw new Error('Not found');
    }

    const voided: InvoiceRecord = Object.freeze({
      ...existing.invoice,
      status: 'void',
      voidedAt: '2026-12-14T15:00:00.000Z',
      voidedBy: SYNTHETIC_USER.id,
      voidReason,
    });

    this.store.set(
      invoiceId,
      Object.freeze({
        ...existing,
        invoice: voided,
      }),
    );
    return voided;
  }
}

function createPatientRepo(): IPatientRepository {
  return {
    listPatients: vi.fn().mockResolvedValue(SEED_PATIENTS),
    listArchivedPatients: vi.fn().mockResolvedValue([]),
    getPatientById: vi.fn().mockImplementation(async (id: string) => {
      return SEED_PATIENTS.find((p) => p.id === id) ?? null;
    }),
    createPatient: vi.fn(),
    updatePatient: vi.fn(),
    archivePatient: vi.fn(),
    restorePatient: vi.fn(),
  };
}

function createTreatmentRepo(): ITreatmentRepository {
  return {
    listTreatments: vi.fn().mockResolvedValue(SEED_TREATMENTS),
    listArchivedTreatments: vi.fn().mockResolvedValue([]),
    createTreatment: vi.fn(),
    updateTreatment: vi.fn(),
    archiveTreatment: vi.fn(),
    restoreTreatment: vi.fn(),
  };
}

function createQuoteRepo(): IQuoteRepository {
  return {
    listClinicProviders: vi.fn().mockResolvedValue(SEED_PROVIDERS),
    listQuotes: vi.fn().mockResolvedValue([ACCEPTED_QUOTE.quote]),
    listArchivedQuotes: vi.fn().mockResolvedValue([]),
    getQuoteWithItems: vi.fn().mockResolvedValue(ACCEPTED_QUOTE),
    listQuotesByPatient: vi.fn().mockResolvedValue([ACCEPTED_QUOTE.quote]),
    createDraftQuoteWithItems: vi.fn(),
    updateDraftQuote: vi.fn(),
    updateQuoteStatus: vi.fn(),
    archiveQuote: vi.fn(),
    restoreQuote: vi.fn(),
  };
}

function LocationObserver({
  onChange,
}: {
  readonly onChange: (location: { pathname: string; search: string }) => void;
}) {
  const location = useLocation();
  onChange({ pathname: location.pathname, search: location.search });
  return null;
}

function renderApp(options: {
  readonly role: ClinicRole;
  readonly initialEntry: string;
  readonly invoiceRepository: IInvoiceRepository | null;
  readonly quoteRepository?: IQuoteRepository;
  readonly onLocationChange?: (location: {
    pathname: string;
    search: string;
  }) => void;
}) {
  const { authService, clinicAccessRepository } = createAuthRig(options.role);

  return render(
    <I18nProvider storage={new InMemoryStorageAdapter()}>
      <AuthProvider
        authService={authService}
        clinicAccessRepository={clinicAccessRepository}
      >
        <MemoryRouter initialEntries={[options.initialEntry]}>
          {options.onLocationChange ? (
            <LocationObserver onChange={options.onLocationChange} />
          ) : null}
          <AppRoutes
            patientRepository={createPatientRepo()}
            treatmentRepository={createTreatmentRepo()}
            quoteRepository={options.quoteRepository ?? createQuoteRepo()}
            invoiceRepository={options.invoiceRepository}
            patientFileRepository={null}
            appointmentRepository={null}
          />
        </MemoryRouter>
      </AuthProvider>
    </I18nProvider>,
  );
}

describe('T-11 Billing & Payments UI Flow', () => {
  it('supports full admin/receptionist workflow: issue direct invoice, hide medical alerts on printable sheet, reject overpayment, record partial & final payment, and void invoice', async () => {
    const user = userEvent.setup();
    const invoiceRepo = new InMemoryInvoiceRepository();

    renderApp({
      role: 'receptionist',
      initialEntry: '/billing',
      invoiceRepository: invoiceRepo,
    });

    // Heading always rendered
    expect(
      await screen.findByRole('heading', { name: en.sections.billing.title }),
    ).toBeInTheDocument();

    // Open New Invoice form
    await user.click(
      screen.getByRole('button', { name: en.billing.newInvoiceButton }),
    );

    // Select patient
    await user.selectOptions(
      screen.getByLabelText(en.billing.form.patientLabel),
      'patient-1',
    );

    // Add item from catalog ($100.00 + 5% VAT = $105.00)
    await user.selectOptions(
      screen.getByLabelText(en.billing.form.catalogPickerLabel),
      'tr-clean-1',
    );
    await user.click(
      screen.getByRole('button', { name: en.billing.form.addFromCatalogButton }),
    );

    // Submit & issue
    await user.click(
      screen.getByRole('button', { name: en.billing.form.submitButton }),
    );

    // Navigates to /billing/inv-1
    expect(
      await screen.findByRole('heading', { name: 'INV-00001' }),
    ).toBeInTheDocument();

    // PRIVACY BY DESIGN: Printable invoice shows contact info, NEVER medicalAlerts
    expect(screen.getByText('Sofía Martínez Sintética')).toBeInTheDocument();
    expect(
      screen.queryByText(/PENICILLIN/i),
    ).not.toBeInTheDocument();

    // Attempt overpayment ($105.01 > $105.00) -> blocked by client validation
    const amountInput = screen.getByLabelText(/Amount \(USD\)/i);
    await user.clear(amountInput);
    await user.type(amountInput, '105.01');
    await user.click(
      screen.getByRole('button', { name: en.billing.payment.submitButton }),
    );
    expect(
      await screen.findByText(/cannot exceed the remaining balance/i),
    ).toBeInTheDocument();

    // Record partial payment ($40.00)
    await user.clear(amountInput);
    await user.type(amountInput, '40.00');
    await user.selectOptions(
      screen.getByLabelText(en.billing.payment.methodLabel),
      'card',
    );
    await user.type(
      screen.getByLabelText(en.billing.payment.referenceLabel),
      'POS-AUTH-77',
    );
    await user.click(
      screen.getByRole('button', { name: en.billing.payment.submitButton }),
    );

    await waitFor(() => {
      expect(
        screen.getAllByText(en.billing.statuses.partially_paid).length,
      ).toBeGreaterThan(0);
    });
    expect(screen.getByText(/Ref: POS-AUTH-77/)).toBeInTheDocument();

    // Prefilled remaining balance is $65.00 -> submit final payment
    const refreshedAmount = screen.getByLabelText(/Amount \(USD\)/i);
    expect(refreshedAmount).toHaveValue('65.00');
    await user.click(
      screen.getByRole('button', { name: en.billing.payment.submitButton }),
    );

    // Invoice is now paid in full; payment form disappears
    expect(
      await screen.findByText(en.billing.detail.paidInFullBannerTitle),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: en.billing.payment.submitButton }),
    ).not.toBeInTheDocument();

    // Void the invoice with reason
    await user.click(
      screen.getByRole('button', { name: en.billing.detail.voidButton }),
    );
    await user.type(
      screen.getByLabelText(en.billing.voidPanel.reasonLabel),
      'Test duplicate cancellation',
    );
    await user.click(
      screen.getByRole('button', { name: en.billing.voidPanel.confirmButton }),
    );

    expect(
      await screen.findByText(en.billing.print.voidWatermark),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Test duplicate cancellation/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: en.billing.detail.voidButton }),
    ).not.toBeInTheDocument();
  });

  it('converts an accepted quote from QuoteDetailPage and shows View invoice link afterward', async () => {
    const user = userEvent.setup();
    const invoiceRepo = new InMemoryInvoiceRepository();

    renderApp({
      role: 'admin',
      initialEntry: '/quotes/quote-accepted-1',
      invoiceRepository: invoiceRepo,
    });

    const genBtn = await screen.findByRole('button', {
      name: en.quotes.detail.generateInvoiceButton,
    });
    await user.click(genBtn);

    // Navigated to the newly issued invoice
    expect(
      await screen.findByRole('heading', { name: 'INV-00001' }),
    ).toBeInTheDocument();

    // Navigate back to source quote -> now displays "View invoice INV-00001" instead of Generate
    await user.click(
      screen.getByRole('link', { name: en.billing.detail.viewSourceQuoteLink }),
    );
    expect(
      await screen.findByRole('link', { name: 'View invoice INV-00001' }),
    ).toBeInTheDocument();
  });

  it('enforces read-only billing view for dentist without payment ledger access', async () => {
    const invoiceRepo = new InMemoryInvoiceRepository();
    const seeded = await invoiceRepo.createAndIssueInvoice(
      SYNTHETIC_CLINIC.id,
      {
        patientId: 'patient-1',
        quoteId: null,
        dueDate: null,
        notes: null,
        items: [
          {
            treatmentId: 'tr-clean-1',
            treatmentCode: 'CLEAN-01',
            description: 'Ultrasonic Cleaning',
            quantity: 1,
            unitPriceCents: 10_000,
          },
        ],
      },
    );

    renderApp({
      role: 'dentist',
      initialEntry: `/billing/${seeded.invoice.id}`,
      invoiceRepository: invoiceRepo,
    });

    expect(
      await screen.findByRole('heading', { name: 'INV-00001' }),
    ).toBeInTheDocument();

    // Repository was called with includePayments: false
    expect(invoiceRepo.getDetailsSpy).toHaveBeenCalledWith(seeded.invoice.id, {
      includePayments: false,
    });

    // No payment form and no void button
    expect(
      screen.queryByRole('button', { name: en.billing.payment.submitButton }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: en.billing.detail.voidButton }),
    ).not.toBeInTheDocument();

    // Restricted payment history banner shown
    expect(
      screen.getByText(en.billing.payment.historyRestrictedTitle),
    ).toBeInTheDocument();
  });

  it('keeps rendering the BillingPage h1 heading in degraded mode when invoiceRepository is null', async () => {
    renderApp({
      role: 'admin',
      initialEntry: '/billing',
      invoiceRepository: null,
    });

    expect(
      await screen.findByRole('heading', { name: en.sections.billing.title }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(en.billing.unconfiguredTitle),
    ).toBeInTheDocument();
  });

  it('renders a single alert when generating an invoice from an accepted quote fails (B-01)', async () => {
    const user = userEvent.setup();
    const invoiceRepo = new InMemoryInvoiceRepository();
    vi.spyOn(invoiceRepo, 'createAndIssueInvoice').mockRejectedValueOnce(
      new InvoiceRepositoryError(
        'quote_already_invoiced',
        'Accepted quote already invoiced (code: 23505)',
        '23505',
      ),
    );

    renderApp({
      role: 'admin',
      initialEntry: '/quotes/quote-accepted-1',
      invoiceRepository: invoiceRepo,
    });

    const genBtn = await screen.findByRole('button', {
      name: en.quotes.detail.generateInvoiceButton,
    });
    await user.click(genBtn);

    expect(
      await screen.findByText(en.quotes.detail.quoteAlreadyInvoicedError),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('handles rejected quote lookup in /billing?fromQuote=... gracefully and cleans the query string (B-02)', async () => {
    const invoiceRepo = new InMemoryInvoiceRepository();
    const failingQuoteRepo = createQuoteRepo();
    failingQuoteRepo.getQuoteWithItems = vi
      .fn()
      .mockRejectedValue(new Error('Invalid UUID syntax (code: 22P02)'));

    let latestLocation = { pathname: '/billing', search: '?fromQuote=invalid-id' };

    renderApp({
      role: 'admin',
      initialEntry: '/billing?fromQuote=invalid-id',
      invoiceRepository: invoiceRepo,
      quoteRepository: failingQuoteRepo,
      onLocationChange: (loc) => {
        latestLocation = loc;
      },
    });

    expect(
      await screen.findByRole('heading', { name: en.sections.billing.title }),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(failingQuoteRepo.getQuoteWithItems).toHaveBeenCalledWith(
        'invalid-id',
      );
      expect(latestLocation.search).toBe('');
    });

    // Form stays closed after failed quote lookup
    expect(
      screen.queryByRole('button', { name: en.billing.form.submitButton }),
    ).not.toBeInTheDocument();
  });
});
