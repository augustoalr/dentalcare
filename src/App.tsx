import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { DEFAULT_AUTHENTICATED_PATH, getNavigationItems } from '@/domain/auth';
import { AuthProvider } from '@/features/auth/AuthContext';
import { LoginPage } from '@/features/auth/LoginPage';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { BillingPage } from '@/features/billing/BillingPage';
import { InvoiceDetailPage } from '@/features/billing/InvoiceDetailPage';
import { InvoiceRepositoryProvider } from '@/features/billing/InvoiceRepositoryContext';
import { PatientDetailPage } from '@/features/patients/PatientDetailPage';
import { PatientFileRepositoryProvider } from '@/features/patients/PatientFileRepositoryContext';
import { PatientRepositoryProvider } from '@/features/patients/PatientRepositoryContext';
import { PatientsPage } from '@/features/patients/PatientsPage';
import { QuoteDetailPage } from '@/features/quotes/QuoteDetailPage';
import { QuoteRepositoryProvider } from '@/features/quotes/QuoteRepositoryContext';
import { QuotesPage } from '@/features/quotes/QuotesPage';
import { AppointmentRepositoryProvider } from '@/features/schedule/AppointmentRepositoryContext';
import { SchedulePage } from '@/features/schedule/SchedulePage';
import { WhatsAppServiceProvider } from '@/features/schedule/WhatsAppServiceContext';
import { ClinicSettingsPage } from '@/features/settings/ClinicSettingsPage';
import { ClinicShell } from '@/features/shell/ClinicShell';
import { SectionPlaceholderPage } from '@/features/shell/SectionPlaceholderPage';
import { TreatmentRepositoryProvider } from '@/features/treatments/TreatmentRepositoryContext';
import { TreatmentsPage } from '@/features/treatments/TreatmentsPage';
import { I18nProvider } from '@/i18n';
import type { IImageOptimizer } from '@/services/media/imageOptimizer';
import type { IAppointmentRepository } from '@/services/repositories/appointmentRepository';
import type { IInvoiceRepository } from '@/services/repositories/invoiceRepository';
import type { IPatientFileRepository } from '@/services/repositories/patientFileRepository';
import type { IPatientRepository } from '@/services/repositories/patientRepository';
import type { IQuoteRepository } from '@/services/repositories/quoteRepository';
import type { ITreatmentRepository } from '@/services/repositories/treatmentRepository';
import type { IWhatsAppService } from '@/services/whatsapp/whatsappService';
import { LocalizedAppErrorBoundary } from '@/ui/components/states/AppErrorBoundary';

export interface AppRoutesProps {
  readonly patientRepository?: IPatientRepository | null;
  readonly patientFileRepository?: IPatientFileRepository | null;
  readonly treatmentRepository?: ITreatmentRepository | null;
  readonly appointmentRepository?: IAppointmentRepository | null;
  readonly quoteRepository?: IQuoteRepository | null;
  readonly invoiceRepository?: IInvoiceRepository | null;
  readonly whatsappService?: IWhatsAppService;
  readonly imageOptimizer?: IImageOptimizer;
}

export function AppRoutes({
  patientRepository,
  patientFileRepository,
  treatmentRepository,
  appointmentRepository,
  quoteRepository,
  invoiceRepository,
  whatsappService,
  imageOptimizer,
}: AppRoutesProps = {}) {
  const navItems = getNavigationItems();

  return (
    <PatientRepositoryProvider repository={patientRepository}>
      <PatientFileRepositoryProvider repository={patientFileRepository}>
        <TreatmentRepositoryProvider repository={treatmentRepository}>
          <AppointmentRepositoryProvider repository={appointmentRepository}>
            <QuoteRepositoryProvider repository={quoteRepository}>
              <InvoiceRepositoryProvider repository={invoiceRepository}>
                <WhatsAppServiceProvider service={whatsappService}>
                  <Routes>
                    <Route path="/login" element={<LoginPage />} />
                    <Route
                      element={
                        <ProtectedRoute>
                          <ClinicShell />
                        </ProtectedRoute>
                      }
                    >
                      <Route
                        index
                        element={<Navigate to={DEFAULT_AUTHENTICATED_PATH} replace />}
                      />
                      {navItems.map((item) => (
                        <Route
                          key={item.id}
                          path={item.path}
                          element={
                            item.id === 'schedule' ? (
                              <SchedulePage />
                            ) : item.id === 'patients' ? (
                              <PatientsPage />
                            ) : item.id === 'treatments' ? (
                              <TreatmentsPage />
                            ) : item.id === 'quotes' ? (
                              <QuotesPage />
                            ) : item.id === 'billing' ? (
                              <BillingPage />
                            ) : item.id === 'settings' ? (
                              <ClinicSettingsPage />
                            ) : (
                              <SectionPlaceholderPage sectionId={item.id} />
                            )
                          }
                        />
                      ))}
                      <Route
                        path="/patients/:patientId"
                        element={<PatientDetailPage imageOptimizer={imageOptimizer} />}
                      />
                      <Route
                        path="/quotes/:quoteId"
                        element={<QuoteDetailPage />}
                      />
                      <Route
                        path="/billing/:invoiceId"
                        element={<InvoiceDetailPage />}
                      />
                      <Route
                        path="*"
                        element={<Navigate to={DEFAULT_AUTHENTICATED_PATH} replace />}
                      />
                    </Route>
                  </Routes>
                </WhatsAppServiceProvider>
              </InvoiceRepositoryProvider>
            </QuoteRepositoryProvider>
          </AppointmentRepositoryProvider>
        </TreatmentRepositoryProvider>
      </PatientFileRepositoryProvider>
    </PatientRepositoryProvider>
  );
}

export function App() {
  return (
    <I18nProvider>
      <LocalizedAppErrorBoundary>
        <AuthProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </AuthProvider>
      </LocalizedAppErrorBoundary>
    </I18nProvider>
  );
}

export default App;
