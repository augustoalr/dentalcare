import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { DEFAULT_AUTHENTICATED_PATH } from '@/domain/auth';
import { useI18n } from '@/i18n';
import {
  getErrorMonitoringService,
  type IErrorMonitoringService,
} from '@/services/monitoring/errorMonitoringService';
import { Button } from '@/ui/components/ui/button';

export interface AppErrorBoundaryLabels {
  readonly title: string;
  readonly description: string;
  readonly retryButton: string;
  readonly homeButton: string;
}

export interface AppErrorBoundaryProps {
  readonly children: ReactNode;
  readonly labels: AppErrorBoundaryLabels;
  readonly monitoringService: IErrorMonitoringService;
  readonly homeHref?: string;
  readonly onRetry?: () => void;
}

interface AppErrorBoundaryState {
  readonly hasError: boolean;
}

export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  override state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, _errorInfo: ErrorInfo): void {
    // Intentionally omit raw componentStack/props/state so rendered PII or
    // clinical text can never be forwarded to monitoring.
    void _errorInfo;
    this.props.monitoringService.captureException(error, {
      feature: 'ui',
      action: 'render_boundary',
    });
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false });
    this.props.onRetry?.();
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { labels, homeHref = DEFAULT_AUTHENTICATED_PATH } = this.props;

    return (
      <div className="min-h-screen bg-surface-canvas px-4 py-10 flex items-center justify-center">
        <div
          role="alert"
          className="w-full max-w-lg rounded-lg border border-danger-border bg-surface-card p-6 sm:p-8 shadow-sm text-center flex flex-col items-center gap-4"
        >
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-danger-bg border border-danger-border">
            <AlertTriangle
              className="h-6 w-6 text-danger"
              aria-hidden="true"
            />
          </div>

          <div className="min-w-0 max-w-full space-y-2">
            <h1 className="text-lg font-semibold text-text-primary break-words">
              {labels.title}
            </h1>
            <p className="text-sm text-text-secondary break-words">
              {labels.description}
            </p>
          </div>

          <div className="flex w-full flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-2">
            <Button
              variant="default"
              onClick={this.handleRetry}
              className="w-full sm:w-auto"
            >
              <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{labels.retryButton}</span>
            </Button>

            <a
              href={homeHref}
              className="inline-flex h-10 w-full sm:w-auto items-center justify-center gap-2 whitespace-nowrap rounded-md border border-border bg-surface-card px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{labels.homeButton}</span>
            </a>
          </div>
        </div>
      </div>
    );
  }
}

export interface LocalizedAppErrorBoundaryProps {
  readonly children: ReactNode;
  readonly monitoringService?: IErrorMonitoringService;
  readonly homeHref?: string;
  readonly onRetry?: () => void;
}

export function LocalizedAppErrorBoundary({
  children,
  monitoringService,
  homeHref = DEFAULT_AUTHENTICATED_PATH,
  onRetry,
}: LocalizedAppErrorBoundaryProps) {
  const { t } = useI18n();
  const resolvedService = monitoringService ?? getErrorMonitoringService();

  return (
    <AppErrorBoundary
      monitoringService={resolvedService}
      homeHref={homeHref}
      onRetry={onRetry}
      labels={{
        title: t('errorBoundary.title'),
        description: t('errorBoundary.description'),
        retryButton: t('errorBoundary.retryButton'),
        homeButton: t('errorBoundary.homeButton'),
      }}
    >
      {children}
    </AppErrorBoundary>
  );
}
