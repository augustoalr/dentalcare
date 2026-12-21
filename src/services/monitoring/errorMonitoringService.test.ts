import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NoopErrorMonitoringAdapter,
  SentryErrorMonitoringAdapter,
  ZERO_PII_DATA_COLLECTION,
  createErrorMonitoringService,
  getErrorMonitoringService,
  resetErrorMonitoringServiceForTests,
  type ISentryBrowserSdk,
} from './errorMonitoringService';

function collectSourceFiles(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry);
    const stats = statSync(fullPath);
    if (stats.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry)) {
      files.push(fullPath);
    }
  }

  return files;
}

function createMockSentrySdk() {
  const initMock = vi.fn();
  const captureExceptionMock = vi.fn();
  const captureMessageMock = vi.fn();
  const setTagMock = vi.fn();

  const sdk: ISentryBrowserSdk = {
    init: initMock,
    captureException: captureExceptionMock,
    captureMessage: captureMessageMock,
    setTag: setTagMock,
  };

  return {
    sdk,
    initMock,
    captureExceptionMock,
    captureMessageMock,
    setTagMock,
  };
}

describe('T-12 errorMonitoringService wrapper & architecture guardrails', () => {
  beforeEach(() => {
    resetErrorMonitoringServiceForTests();
  });

  it('1. degrades safely to NoopErrorMonitoringAdapter when VITE_SENTRY_DSN is missing or invalid', () => {
    const mock = createMockSentrySdk();

    const emptyService = createErrorMonitoringService({}, mock.sdk);
    expect(emptyService).toBeInstanceOf(NoopErrorMonitoringAdapter);
    expect(emptyService.isEnabled()).toBe(false);
    emptyService.init();
    emptyService.captureException(new Error('boom'));
    emptyService.captureMessage('test');
    emptyService.setSessionTags({ role: 'admin', locale: 'es' });

    const invalidService = createErrorMonitoringService(
      { VITE_SENTRY_DSN: 'http://insecure@sentry.io/123' },
      mock.sdk,
    );
    expect(invalidService).toBeInstanceOf(NoopErrorMonitoringAdapter);
    expect(invalidService.isEnabled()).toBe(false);
    invalidService.init();

    expect(mock.initMock).not.toHaveBeenCalled();
    expect(mock.captureExceptionMock).not.toHaveBeenCalled();
    expect(mock.captureMessageMock).not.toHaveBeenCalled();
    expect(mock.setTagMock).not.toHaveBeenCalled();

    // Singleton factory returns a valid service without crashing
    const singleton = getErrorMonitoringService();
    expect(typeof singleton.isEnabled).toBe('function');
  });

  it('2. configures Sentry idempotently with zero-PII dataCollection (Sentry v11), tracesSampleRate:0, and strict anti-PII beforeSend/beforeBreadcrumb hooks', () => {
    const mock = createMockSentrySdk();
    const service = createErrorMonitoringService(
      {
        VITE_SENTRY_DSN: 'https://publickey123@o111222.ingest.sentry.io/333444',
        VITE_APP_ENV: 'preview',
      },
      mock.sdk,
    );

    expect(service).toBeInstanceOf(SentryErrorMonitoringAdapter);
    expect(service.isEnabled()).toBe(true);

    service.init();
    service.init(); // idempotent

    expect(mock.initMock).toHaveBeenCalledTimes(1);

    const initOptions = mock.initMock.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(initOptions.dsn).toBe(
      'https://publickey123@o111222.ingest.sentry.io/333444',
    );
    expect(initOptions.environment).toBe('preview');
    expect(initOptions.release).toBe('dentalcare@0.1.0');
    expect(initOptions.dataCollection).toEqual(ZERO_PII_DATA_COLLECTION);
    expect(initOptions.enhanceFetchErrorMessages).toBe(false);
    expect(initOptions.tracesSampleRate).toBe(0);
    expect(initOptions.maxBreadcrumbs).toBe(20);
    expect(initOptions.attachStacktrace).toBe(true);

    const beforeSend = initOptions.beforeSend as (
      event: Record<string, unknown>,
    ) => Record<string, unknown>;
    const beforeBreadcrumb = initOptions.beforeBreadcrumb as (
      breadcrumb: Record<string, unknown>,
    ) => Record<string, unknown> | null;

    // Verify beforeSend strips user, PII, clinical keys, logentry, Storage paths, and ui.*/console breadcrumbs
    const dirtyEvent = {
      user: { id: 'u-1', email: 'dr.nur@clinic.test' },
      message: 'Failed for maria@clinic.test (+971 50 111 2222)',
      logentry: {
        formatted:
          'Storage upload https://proj.supabase.co/storage/v1/object/patient-files/c1/p1/xray.png',
        params: ['maria@clinic.test'],
      },
      request: {
        url: 'https://proj.supabase.co/storage/v1/object/sign/patient-files/c1/p1/xray.png?token=secret',
        cookies: 'sb=abc',
        headers: { authorization: 'Bearer tok' },
      },
      extra: {
        medicalAlerts: 'Penicillin allergy',
        clinicalNotes: 'Molar extraction',
        email: 'maria@clinic.test',
        phone: '+971 50 111 2222',
        feature: 'patients',
      },
      breadcrumbs: [
        {
          category: 'ui.click',
          message: 'button[aria-label="Status for Maria Lopez"]',
        },
        { category: 'ui.input', message: 'input#medical-alerts' },
        { category: 'console', message: 'debug maria@clinic.test' },
        {
          category: 'fetch',
          data: {
            url: 'https://proj.supabase.co/rest/v1/patients?full_name=ilike.*Maria*',
            method: 'GET',
          },
        },
      ],
    };

    const cleanedEvent = beforeSend(dirtyEvent);
    expect(cleanedEvent.user).toBeUndefined();
    expect(cleanedEvent.message).toBe(
      'Failed for [REDACTED_EMAIL] ([REDACTED_PHONE])',
    );
    expect(cleanedEvent.logentry).toEqual({
      formatted:
        'Storage upload https://proj.supabase.co/storage/v1/object/[REDACTED_PATH]',
      params: ['[REDACTED_EMAIL]'],
    });
    expect(cleanedEvent.request).toEqual({
      url: 'https://proj.supabase.co/storage/v1/object/[REDACTED_PATH]',
    });
    expect(cleanedEvent.extra).toEqual({
      medicalAlerts: '[REDACTED]',
      clinicalNotes: '[REDACTED]',
      email: '[REDACTED]',
      phone: '[REDACTED]',
      feature: 'patients',
    });
    expect(cleanedEvent.breadcrumbs).toEqual([
      {
        category: 'fetch',
        data: {
          url: 'https://proj.supabase.co/rest/v1/patients',
          method: 'GET',
        },
      },
    ]);

    // Verify beforeBreadcrumb explicitly discards ui.click, ui.input, and console
    expect(
      beforeBreadcrumb({
        category: 'ui.click',
        message: 'button[title="xray-panoramic.png"]',
      }),
    ).toBeNull();
    expect(
      beforeBreadcrumb({ category: 'ui.input', message: 'input' }),
    ).toBeNull();
    expect(
      beforeBreadcrumb({ category: 'console', message: 'log' }),
    ).toBeNull();
    expect(
      beforeBreadcrumb({
        category: 'navigation',
        data: {
          from: '/patients/550e8400-e29b-41d4-a716-446655440000',
          to: '/billing',
        },
      }),
    ).toEqual({
      category: 'navigation',
      data: {
        from: '/patients/:id',
        to: '/billing',
      },
    });
  });

  it('3. setSessionTags only sets non-PII role and locale tags (anonymous when signed out)', () => {
    const mock = createMockSentrySdk();
    const service = createErrorMonitoringService(
      {
        VITE_SENTRY_DSN: 'https://publickey123@o111222.ingest.sentry.io/333444',
        VITE_APP_ENV: 'production',
      },
      mock.sdk,
    );

    service.setSessionTags({ role: 'dentist', locale: 'es' });
    expect(mock.setTagMock).toHaveBeenNthCalledWith(1, 'role', 'dentist');
    expect(mock.setTagMock).toHaveBeenNthCalledWith(2, 'locale', 'es');

    service.setSessionTags({ role: null, locale: 'en' });
    expect(mock.setTagMock).toHaveBeenNthCalledWith(3, 'role', 'anonymous');
    expect(mock.setTagMock).toHaveBeenNthCalledWith(4, 'locale', 'en');
  });

  it('4. captureException and captureMessage sanitize Error/stack/extra without mutating originals and swallow internal SDK errors', () => {
    const mock = createMockSentrySdk();
    const service = createErrorMonitoringService(
      {
        VITE_SENTRY_DSN: 'https://publickey123@o111222.ingest.sentry.io/333444',
      },
      mock.sdk,
    );

    const originalError = new Error(
      'Failed loading patient maria@clinic.test (+971 50 111 2222)',
    );
    originalError.stack = [
      'Error: Failed loading patient maria@clinic.test (+971 50 111 2222)',
      '    at loadPatient (https://app.dentalcare.test/patients/550e8400-e29b-41d4-a716-446655440000/chunk.js?token=abc:10:5)',
    ].join('\n');
    const originalMessage = originalError.message;
    const originalStack = originalError.stack;

    service.captureException(originalError, {
      feature: 'patients',
      action: 'load_chart',
      extra: {
        medicalAlerts: 'Latex allergy',
        httpStatus: 500,
      },
    });

    expect(mock.captureExceptionMock).toHaveBeenCalledTimes(1);
    const [capturedError, captureScope] = mock.captureExceptionMock.mock
      .calls[0] as [Error, { tags?: Record<string, string>; extra?: Record<string, unknown> }];

    expect(capturedError).toBeInstanceOf(Error);
    expect(capturedError).not.toBe(originalError);
    expect(capturedError.message).toBe(
      'Failed loading patient [REDACTED_EMAIL] ([REDACTED_PHONE])',
    );
    expect(capturedError.stack).toContain('[REDACTED_EMAIL]');
    expect(capturedError.stack).toContain('/patients/:id/chunk.js:10:5');
    expect(capturedError.stack).not.toContain('token=abc');
    expect(captureScope).toEqual({
      tags: { feature: 'patients', action: 'load_chart' },
      extra: { medicalAlerts: '[REDACTED]', httpStatus: 500 },
    });

    // Original error was NOT mutated
    expect(originalError.message).toBe(originalMessage);
    expect(originalError.stack).toBe(originalStack);

    // Non-Error values and captureMessage are also sanitized
    service.captureException('Raw string with maria@clinic.test');
    const [capturedStringErr] = mock.captureExceptionMock.mock.calls[1] as [
      Error,
    ];
    expect(capturedStringErr).toBeInstanceOf(Error);
    expect(capturedStringErr.message).toBe('Raw string with [REDACTED_EMAIL]');

    service.captureMessage('Notice for +58 412-555-1234', {
      feature: 'billing',
      extra: { void_reason: 'Duplicate' },
    });
    expect(mock.captureMessageMock).toHaveBeenCalledWith(
      'Notice for [REDACTED_PHONE]',
      {
        tags: { feature: 'billing' },
        extra: { void_reason: '[REDACTED]' },
      },
    );

    // SDK failures must never propagate out of monitoring methods
    mock.initMock.mockImplementation(() => {
      throw new Error('SDK init exploded');
    });
    mock.captureExceptionMock.mockImplementation(() => {
      throw new Error('SDK capture exploded');
    });
    mock.captureMessageMock.mockImplementation(() => {
      throw new Error('SDK message exploded');
    });
    mock.setTagMock.mockImplementation(() => {
      throw new Error('SDK tag exploded');
    });

    expect(() => service.init()).not.toThrow();
    expect(() => service.captureException(new Error('x'))).not.toThrow();
    expect(() => service.captureMessage('x')).not.toThrow();
    expect(() =>
      service.setSessionTags({ role: 'admin', locale: 'en' }),
    ).not.toThrow();
  });

  it('5. static architecture guardrails (R-12 / M-02): @sentry/* isolated to errorMonitoringService.ts, no forbidden PII SDK APIs, sourcemap:false, and vercel.json headers + SPA rewrite', () => {
    const rootDir = process.cwd();
    const srcRoot = path.resolve(rootDir, 'src');
    const allowedSentryWrapperFile = path.resolve(
      srcRoot,
      'services',
      'monitoring',
      'errorMonitoringService.ts',
    );
    const currentTestFile = path.resolve(
      srcRoot,
      'services',
      'monitoring',
      'errorMonitoringService.test.ts',
    );

    const sentryPackagePrefix = ['@sentry', '/'].join('');
    const setUserIdentifier = ['set', 'User'].join('');
    const forbiddenGlobalSentryApis = [
      ['replay', 'Integration'].join(''),
      ['feedback', 'Integration'].join(''),
    ];
    const forbiddenSentrySetUserPatterns = [
      new RegExp(`(?:Sentry|sentry|sdk)\\.${setUserIdentifier}\\b`, 'i'),
      new RegExp(`\\bsentry${setUserIdentifier}\\b`, 'i'),
    ];

    const sourceFiles = collectSourceFiles(srcRoot);
    expect(sourceFiles.length).toBeGreaterThan(0);

    for (const filePath of sourceFiles) {
      const resolvedPath = path.resolve(filePath);
      if (resolvedPath === currentTestFile) {
        continue;
      }

      const content = readFileSync(resolvedPath, 'utf8');

      if (resolvedPath === allowedSentryWrapperFile) {
        expect(content).toContain(`${sentryPackagePrefix}browser`);
        expect(
          content.includes(setUserIdentifier),
          `Forbidden Sentry "${setUserIdentifier}" reference found in ${resolvedPath}`,
        ).toBe(false);
      } else {
        expect(
          content.includes(sentryPackagePrefix),
          `Direct ${sentryPackagePrefix}* import/reference found outside wrapper in ${resolvedPath}`,
        ).toBe(false);
      }

      for (const forbiddenApi of forbiddenGlobalSentryApis) {
        expect(
          content.includes(forbiddenApi),
          `Forbidden Sentry PII API "${forbiddenApi}" found in ${resolvedPath}`,
        ).toBe(false);
      }

      for (const pattern of forbiddenSentrySetUserPatterns) {
        expect(
          pattern.test(content),
          `Forbidden Sentry "${setUserIdentifier}" invocation found in ${resolvedPath}`,
        ).toBe(false);
      }
    }

    // Verify vite.config.ts explicitly sets build.sourcemap: false
    const viteConfigContent = readFileSync(
      path.resolve(rootDir, 'vite.config.ts'),
      'utf8',
    );
    expect(viteConfigContent).toMatch(/sourcemap\s*:\s*false/);

    // Verify vercel.json preserves SPA rewrite and defines all 4 HTTP security headers
    const vercelConfig = JSON.parse(
      readFileSync(path.resolve(rootDir, 'vercel.json'), 'utf8'),
    ) as {
      rewrites?: Array<{ source: string; destination: string }>;
      headers?: Array<{
        source: string;
        headers: Array<{ key: string; value: string }>;
      }>;
    };

    expect(vercelConfig.rewrites).toEqual(
      expect.arrayContaining([
        { source: '/(.*)', destination: '/index.html' },
      ]),
    );

    const globalHeaderRule = vercelConfig.headers?.find(
      (rule) => rule.source === '/(.*)',
    );
    expect(globalHeaderRule).toBeDefined();
    expect(globalHeaderRule?.headers).toEqual(
      expect.arrayContaining([
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        {
          key: 'Referrer-Policy',
          value: 'strict-origin-when-cross-origin',
        },
        {
          key: 'Permissions-Policy',
          value: 'camera=(), microphone=(), geolocation=()',
        },
      ]),
    );
  });
});
