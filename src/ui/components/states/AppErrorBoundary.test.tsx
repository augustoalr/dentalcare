import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import en from '@/i18n/locales/en.json';
import es from '@/i18n/locales/es.json';
import type { IErrorMonitoringService } from '@/services/monitoring/errorMonitoringService';
import { InMemoryStorageAdapter } from '@/services/storage/storageAdapter';
import { LocalizedAppErrorBoundary } from './AppErrorBoundary';

function createMockMonitoringService(): {
  service: IErrorMonitoringService;
  captureExceptionMock: ReturnType<typeof vi.fn>;
} {
  const captureExceptionMock = vi.fn();
  const service: IErrorMonitoringService = {
    isEnabled: () => true,
    init: vi.fn(),
    captureException: captureExceptionMock,
    captureMessage: vi.fn(),
    setSessionTags: vi.fn(),
  };

  return { service, captureExceptionMock };
}

function ProblematicWidget({
  shouldThrow,
  message = 'Internal crash for maria.synthetic@clinic.test (Penicillin allergy)',
}: {
  shouldThrow: boolean;
  message?: string;
}) {
  if (shouldThrow) {
    throw new Error(message);
  }
  return <div data-testid="healthy-content">Clinic workspace healthy</div>;
}

describe('T-12 AppErrorBoundary', () => {
  it('renders localized EN fallback without leaking technical error or PII, notifies monitoring, and recovers on Retry', async () => {
    const user = userEvent.setup();
    const { service, captureExceptionMock } = createMockMonitoringService();
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    try {
      let shouldThrow = true;
      function ControlledChild() {
        return <ProblematicWidget shouldThrow={shouldThrow} />;
      }

      render(
        <I18nProvider storage={new InMemoryStorageAdapter()} initialLocale="en">
          <LocalizedAppErrorBoundary monitoringService={service}>
            <ControlledChild />
          </LocalizedAppErrorBoundary>
        </I18nProvider>,
      );

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(en.errorBoundary.title);
      expect(alert).toHaveTextContent(en.errorBoundary.description);

      // Must never expose internal error message, PII, or stack trace in UI
      expect(alert.textContent).not.toContain('maria.synthetic@clinic.test');
      expect(alert.textContent).not.toContain('Penicillin allergy');
      expect(alert.textContent).not.toContain('Internal crash');

      // Native anchor to /schedule (works outside BrowserRouter)
      const homeLink = screen.getByRole('link', {
        name: en.errorBoundary.homeButton,
      });
      expect(homeLink).toHaveAttribute('href', '/schedule');

      // Monitoring notified with error and safe technical context (no componentStack)
      expect(captureExceptionMock).toHaveBeenCalledTimes(1);
      const [capturedError, capturedContext] = captureExceptionMock.mock
        .calls[0] as [Error, Record<string, unknown>];
      expect(capturedError).toBeInstanceOf(Error);
      expect(capturedContext).toEqual({
        feature: 'ui',
        action: 'render_boundary',
      });
      expect(capturedContext).not.toHaveProperty('componentStack');

      // Clicking Retry resets boundary and recovers when child no longer throws
      shouldThrow = false;
      await user.click(
        screen.getByRole('button', { name: en.errorBoundary.retryButton }),
      );

      expect(screen.getByTestId('healthy-content')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('renders localized ES fallback cleanly when locale is es', () => {
    const { service } = createMockMonitoringService();
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    try {
      render(
        <I18nProvider storage={new InMemoryStorageAdapter()} initialLocale="es">
          <LocalizedAppErrorBoundary monitoringService={service}>
            <ProblematicWidget
              shouldThrow={true}
              message="Sensitive Spanish patient note +58 412-555-1234"
            />
          </LocalizedAppErrorBoundary>
        </I18nProvider>,
      );

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(es.errorBoundary.title);
      expect(alert).toHaveTextContent(es.errorBoundary.description);
      expect(alert.textContent).not.toContain('412-555-1234');
      expect(
        screen.getByRole('button', { name: es.errorBoundary.retryButton }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: es.errorBoundary.homeButton }),
      ).toHaveAttribute('href', '/schedule');
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
