import {
  captureException as sentryCaptureException,
  captureMessage as sentryCaptureMessage,
  init as sentryInit,
  setTag as sentrySetTag,
  type Breadcrumb,
  type BrowserOptions,
  type ErrorEvent,
} from '@sentry/browser';
import type { UserRole } from '@/domain/auth';
import {
  readErrorMonitoringConfig,
  sanitizeErrorInstanceForMonitoring,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeTextForMonitoring,
  sanitizeUnknownForMonitoring,
  type ErrorMonitoringConfig,
  type MonitoringEnvSource,
  type SanitizableBreadcrumb,
  type SanitizableSentryEvent,
} from '@/domain/errorSanitizer';
import type { SupportedLocale } from '@/domain/locale';

export interface ErrorMonitoringContext {
  readonly feature?: string;
  readonly action?: string;
  readonly extra?: Readonly<Record<string, unknown>>;
}

export interface NonPiiSessionTags {
  readonly role: UserRole | null;
  readonly locale: SupportedLocale;
}

export interface IErrorMonitoringService {
  isEnabled(): boolean;
  init(): void;
  captureException(error: unknown, context?: ErrorMonitoringContext): void;
  captureMessage(message: string, context?: ErrorMonitoringContext): void;
  setSessionTags(tags: NonPiiSessionTags): void;
}

export interface SentryCaptureScope {
  readonly tags?: Record<string, string>;
  readonly extra?: Record<string, unknown>;
}

export interface ISentryBrowserSdk {
  init(options: BrowserOptions): void;
  captureException(exception: unknown, captureContext?: SentryCaptureScope): unknown;
  captureMessage(message: string, captureContext?: SentryCaptureScope): unknown;
  setTag(key: string, value: string): void;
}

const defaultSentryBrowserSdk: ISentryBrowserSdk = {
  init: (options) => {
    sentryInit(options);
  },
  captureException: (exception, captureContext) =>
    sentryCaptureException(exception, captureContext),
  captureMessage: (message, captureContext) =>
    sentryCaptureMessage(message, captureContext),
  setTag: (key, value) => {
    sentrySetTag(key, value);
  },
};

function buildSanitizedCaptureContext(
  context?: ErrorMonitoringContext,
): SentryCaptureScope | undefined {
  if (!context) {
    return undefined;
  }

  const tags: Record<string, string> = {};
  if (typeof context.feature === 'string' && context.feature.trim().length > 0) {
    tags.feature = sanitizeTextForMonitoring(context.feature.trim());
  }
  if (typeof context.action === 'string' && context.action.trim().length > 0) {
    tags.action = sanitizeTextForMonitoring(context.action.trim());
  }

  let extra: Record<string, unknown> | undefined;
  if (context.extra && typeof context.extra === 'object') {
    const cleanedExtra = sanitizeUnknownForMonitoring(context.extra);
    if (
      cleanedExtra &&
      typeof cleanedExtra === 'object' &&
      !Array.isArray(cleanedExtra)
    ) {
      extra = { ...(cleanedExtra as Record<string, unknown>) };
    }
  }

  if (Object.keys(tags).length === 0 && extra === undefined) {
    return undefined;
  }

  return {
    ...(Object.keys(tags).length > 0 ? { tags } : {}),
    ...(extra !== undefined ? { extra } : {}),
  };
}

/**
 * Safe fallback adapter used when `VITE_SENTRY_DSN` is missing or invalid.
 * Guarantees zero outbound monitoring traffic and zero runtime failures.
 */
export class NoopErrorMonitoringAdapter implements IErrorMonitoringService {
  isEnabled(): boolean {
    return false;
  }

  init(): void {
    // Intentionally empty no-op
  }

  captureException(_error: unknown, _context?: ErrorMonitoringContext): void {
    void _error;
    void _context;
  }

  captureMessage(_message: string, _context?: ErrorMonitoringContext): void {
    void _message;
    void _context;
  }

  setSessionTags(_tags: NonPiiSessionTags): void {
    void _tags;
  }
}

/**
 * Explicit zero-PII data collection policy for `@sentry/browser` v11+, which
 * replaced the legacy `sendDefaultPii` boolean with granular `dataCollection`
 * options that default to `true` unless disabled.
 */
export const ZERO_PII_DATA_COLLECTION: Readonly<
  NonNullable<BrowserOptions['dataCollection']>
> = Object.freeze({
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: Object.freeze({ document: false, variables: false }),
  genAI: Object.freeze({ inputs: false, outputs: false }),
  mcp: Object.freeze({ inputs: false, outputs: false }),
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
});

/**
 * Privacy-first Sentry browser adapter. Disables all default PII collection via
 * Sentry v11 `dataCollection`, disables Session Replay and Performance Tracing,
 * applies a strict technical breadcrumb whitelist, and sanitizes all events
 * before transmission.
 */
export class SentryErrorMonitoringAdapter implements IErrorMonitoringService {
  private readonly config: ErrorMonitoringConfig;
  private readonly sdk: ISentryBrowserSdk;
  private initialized = false;

  constructor(
    config: ErrorMonitoringConfig,
    sdk: ISentryBrowserSdk = defaultSentryBrowserSdk,
  ) {
    this.config = config;
    this.sdk = sdk;
  }

  isEnabled(): boolean {
    return true;
  }

  init(): void {
    if (this.initialized) {
      return;
    }

    try {
      this.sdk.init({
        dsn: this.config.dsn,
        environment: this.config.environment,
        release: this.config.release,
        dataCollection: {
          ...ZERO_PII_DATA_COLLECTION,
          httpBodies: [],
          graphQL: { document: false, variables: false },
          genAI: { inputs: false, outputs: false },
          mcp: { inputs: false, outputs: false },
        },
        enhanceFetchErrorMessages: false,
        tracesSampleRate: 0,
        maxBreadcrumbs: 20,
        attachStacktrace: true,
        beforeSend: (event: ErrorEvent): ErrorEvent =>
          sanitizeSentryEvent(
            event as unknown as SanitizableSentryEvent,
          ) as unknown as ErrorEvent,
        beforeBreadcrumb: (breadcrumb: Breadcrumb): Breadcrumb | null =>
          sanitizeSentryBreadcrumb(
            breadcrumb as unknown as SanitizableBreadcrumb,
          ) as unknown as Breadcrumb | null,
      });
      this.initialized = true;
    } catch {
      // Monitoring initialization must never crash or block the application
    }
  }

  captureException(error: unknown, context?: ErrorMonitoringContext): void {
    try {
      const sanitizedError =
        error instanceof Error
          ? sanitizeErrorInstanceForMonitoring(error)
          : new Error(sanitizeTextForMonitoring(String(error)));

      const captureContext = buildSanitizedCaptureContext(context);
      this.sdk.captureException(sanitizedError, captureContext);
    } catch {
      // Monitoring failures must never disrupt clinical workflows
    }
  }

  captureMessage(message: string, context?: ErrorMonitoringContext): void {
    try {
      const sanitizedMessage = sanitizeTextForMonitoring(message);
      const captureContext = buildSanitizedCaptureContext(context);
      this.sdk.captureMessage(sanitizedMessage, captureContext);
    } catch {
      // Monitoring failures must never disrupt clinical workflows
    }
  }

  setSessionTags(tags: NonPiiSessionTags): void {
    try {
      this.sdk.setTag('role', tags.role ?? 'anonymous');
      this.sdk.setTag('locale', tags.locale);
    } catch {
      // Monitoring failures must never disrupt clinical workflows
    }
  }
}

export function createErrorMonitoringService(
  env: MonitoringEnvSource = import.meta.env,
  sdk: ISentryBrowserSdk = defaultSentryBrowserSdk,
): IErrorMonitoringService {
  const config = readErrorMonitoringConfig(env);
  if (!config) {
    return new NoopErrorMonitoringAdapter();
  }

  return new SentryErrorMonitoringAdapter(config, sdk);
}

let cachedService: IErrorMonitoringService | null = null;

export function getErrorMonitoringService(): IErrorMonitoringService {
  if (!cachedService) {
    cachedService = createErrorMonitoringService();
  }
  return cachedService;
}

export function resetErrorMonitoringServiceForTests(): void {
  cachedService = null;
}
