import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MONITORING_RELEASE,
  MAX_MONITORING_TEXT_LENGTH,
  isSensitiveKey,
  parseMonitoringEnvironment,
  readErrorMonitoringConfig,
  sanitizeErrorInstanceForMonitoring,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeTextForMonitoring,
  sanitizeUnknownForMonitoring,
  sanitizeUrlForMonitoring,
  type SanitizableSentryEvent,
} from './errorSanitizer';

describe('T-12 pure anti-PII errorSanitizer domain', () => {
  describe('parseMonitoringEnvironment & readErrorMonitoringConfig', () => {
    it('parses valid environments and falls back safely to local', () => {
      expect(parseMonitoringEnvironment('local')).toBe('local');
      expect(parseMonitoringEnvironment('PREVIEW')).toBe('preview');
      expect(parseMonitoringEnvironment('  production  ')).toBe('production');
      expect(parseMonitoringEnvironment('staging')).toBe('local');
      expect(parseMonitoringEnvironment('')).toBe('local');
      expect(parseMonitoringEnvironment(undefined)).toBe('local');
    });

    it('returns an immutable config for a valid https Sentry DSN', () => {
      const config = readErrorMonitoringConfig({
        VITE_SENTRY_DSN: 'https://abc123def456@o987654.ingest.sentry.io/1234567',
        VITE_APP_ENV: 'preview',
      });

      expect(config).toEqual({
        dsn: 'https://abc123def456@o987654.ingest.sentry.io/1234567',
        environment: 'preview',
        release: DEFAULT_MONITORING_RELEASE,
      });
      expect(Object.isFrozen(config)).toBe(true);
    });

    it('supports a custom release and defaults invalid env to local', () => {
      const config = readErrorMonitoringConfig(
        {
          VITE_SENTRY_DSN: 'https://publickey@sentry.dentalcare.test/42',
          VITE_APP_ENV: 'invalid-env',
        },
        'dentalcare@0.2.0',
      );

      expect(config).toEqual({
        dsn: 'https://publickey@sentry.dentalcare.test/42',
        environment: 'local',
        release: 'dentalcare@0.2.0',
      });
    });

    it('rejects empty, non-https, malformed, credentialed, query/hash, or non-numeric project DSNs', () => {
      const invalidDsns = [
        '',
        '   ',
        'http://abc123@o123.ingest.sentry.io/456',
        'javascript:alert(1)',
        'data:text/plain;base64,SGVsbG8=',
        'https://o123.ingest.sentry.io/456',
        'https://key:secretpass@o123.ingest.sentry.io/456',
        'https://key@o123.ingest.sentry.io/456?sample=1',
        'https://key@o123.ingest.sentry.io/456?',
        'https://key@o123.ingest.sentry.io/456#frag',
        'https://key@o123.ingest.sentry.io/456#',
        'https://key@o123.ingest.sentry.io/',
        'https://key@o123.ingest.sentry.io/not-a-number',
        'https://key@localhost/123',
        'not-a-url',
      ];

      for (const dsn of invalidDsns) {
        expect(
          readErrorMonitoringConfig({ VITE_SENTRY_DSN: dsn }),
          `Expected DSN "${dsn}" to be rejected`,
        ).toBeNull();
      }
      expect(readErrorMonitoringConfig(undefined)).toBeNull();
    });
  });

  describe('sanitizeUrlForMonitoring', () => {
    it('strips credentials, query strings (PostgREST/deep links), and hashes while redacting UUIDs', () => {
      expect(
        sanitizeUrlForMonitoring(
          'https://user:secret@proj.supabase.co/rest/v1/patients?full_name=ilike.*Maria*&apikey=secret#top',
        ),
      ).toBe('https://proj.supabase.co/rest/v1/patients');

      expect(
        sanitizeUrlForMonitoring(
          '/patients/550e8400-e29b-41d4-a716-446655440000?fromQuote=660e8400-e29b-41d4-a716-446655440000#notes',
        ),
      ).toBe('/patients/:id');

      expect(
        sanitizeUrlForMonitoring(
          'https://app.dentalcare.test/billing/550E8400-E29B-41D4-A716-446655440000?patientId=123',
        ),
      ).toBe('https://app.dentalcare.test/billing/:id');
    });

    it('redacts ALL /storage/v1/object/... paths (signed, authenticated, public, and direct uploads)', () => {
      const storageUrls = [
        'https://proj.supabase.co/storage/v1/object/sign/patient-files/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/panoramic.png?token=eyJabc',
        'https://proj.supabase.co/storage/v1/object/authenticated/patient-files/clinic-a/patient-b/xray.pdf',
        'https://proj.supabase.co/storage/v1/object/public/patient-files/clinic-a/photo.jpg',
        'https://proj.supabase.co/storage/v1/object/patient-files/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/intraoral.webp',
      ];

      for (const url of storageUrls) {
        expect(sanitizeUrlForMonitoring(url)).toBe(
          'https://proj.supabase.co/storage/v1/object/[REDACTED_PATH]',
        );
      }

      expect(
        sanitizeUrlForMonitoring(
          '/storage/v1/object/patient-files/clinic-1/patient-2/xray.png',
        ),
      ).toBe('/storage/v1/object/[REDACTED_PATH]');
    });

    it('redacts wa.me and api.whatsapp.com links completely', () => {
      expect(
        sanitizeUrlForMonitoring(
          'https://wa.me/971501112222?text=Hola%20Maria%20cita%20manana',
        ),
      ).toBe('https://wa.me/[REDACTED]');

      expect(
        sanitizeUrlForMonitoring(
          'https://api.whatsapp.com/send?phone=584125551234&text=Reminder',
        ),
      ).toBe('https://wa.me/[REDACTED]');
    });

    it('falls back to text sanitization for non-URL strings', () => {
      expect(
        sanitizeUrlForMonitoring('invalid url for maria.synthetic@clinic.test'),
      ).toBe('invalid url for [REDACTED_EMAIL]');
    });
  });

  describe('sanitizeTextForMonitoring', () => {
    it('redacts emails, international/local phones, JWTs, Supabase keys, Bearer/key-value secrets, Postgres URLs, and embedded URLs', () => {
      const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.signaturePart99';
      const raw = [
        'DB postgresql://postgres:supersecret@db.internal:5432/dentalcare',
        'Email maria.lopez@clinic.test',
        'UAE +971 50 111 2222',
        'VE +58 412-555-1234',
        'ES +34 612 345 678',
        'Local 0501234567',
        `JWT ${jwt}`,
        'Key sb_secret_abc123XYZ',
        'Auth Bearer superSecretToken123',
        'Param password=MyPassword123',
      ].join(' | ');

      const cleaned = sanitizeTextForMonitoring(raw);

      expect(cleaned).toContain('[REDACTED_CONNECTION_STRING]');
      expect(cleaned).toContain('[REDACTED_EMAIL]');
      expect(cleaned).toContain('[REDACTED_PHONE]');
      expect(cleaned).toContain('[REDACTED_TOKEN]');
      expect(cleaned).toContain('[REDACTED_SECRET]');
      expect(cleaned).not.toContain('supersecret');
      expect(cleaned).not.toContain('maria.lopez');
      expect(cleaned).not.toContain('971');
      expect(cleaned).not.toContain('412');
      expect(cleaned).not.toContain('612');
      expect(cleaned).not.toContain('0501234567');
      expect(cleaned).not.toContain(jwt);
      expect(cleaned).not.toContain('sb_secret_');
      expect(cleaned).not.toContain('MyPassword123');
    });

    it('sanitizes embedded wa.me, api.whatsapp.com, Storage, and PostgREST URLs in free text', () => {
      const msg =
        'Failed GET https://proj.supabase.co/rest/v1/patients?full_name=ilike.*Maria*&apikey=secret123 and https://proj.supabase.co/storage/v1/object/patient-files/c1/p1/xray.png?token=xyz and https://api.whatsapp.com/send?phone=971501112222.';

      const cleaned = sanitizeTextForMonitoring(msg);

      expect(cleaned).toContain('https://proj.supabase.co/rest/v1/patients');
      expect(cleaned).toContain(
        'https://proj.supabase.co/storage/v1/object/[REDACTED_PATH]',
      );
      expect(cleaned).toContain('https://wa.me/[REDACTED]');
      expect(cleaned).not.toContain('Maria');
      expect(cleaned).not.toContain('secret123');
      expect(cleaned).not.toContain('xray.png');
      expect(cleaned).not.toContain('971501112222');
    });

    it('preserves ISO dates, Postgres error codes, and truncates texts over 500 characters', () => {
      const technical = 'Query failed on 2026-12-21 with PostgreSQL code 42501';
      expect(sanitizeTextForMonitoring(technical)).toBe(technical);

      const longText = 'A'.repeat(700);
      const truncated = sanitizeTextForMonitoring(longText);
      expect(truncated.length).toBeLessThanOrEqual(MAX_MONITORING_TEXT_LENGTH);
      expect(truncated.endsWith('... [TRUNCATED]')).toBe(true);
    });
  });

  describe('isSensitiveKey & sanitizeUnknownForMonitoring', () => {
    it('redacts all domain PII, clinical, free-text, search, and credential keys while preserving safe technical keys', () => {
      const dynamicDbUrlKey = ['SUPABASE', 'DB', 'URL'].join('_');
      const dynamicServiceRoleKey = ['SUPABASE', 'SERVICE', 'ROLE', 'KEY'].join(
        '_',
      );

      const payload: Record<string, unknown> = {
        feature: 'billing',
        action: 'record_payment',
        role: 'receptionist',
        locale: 'es',
        statusCode: 400,
        medicalAlerts: 'Severe penicillin allergy',
        clinicalNotes: 'Root canal molar 16',
        generalNotes: 'Prefers afternoon slots',
        void_reason: 'Patient requested cancel',
        reference: 'TRF-998877',
        patientFullName: 'Nadia Synthetic Al Harbi',
        patient_first_name: 'Nadia',
        clinicName: 'Al Noor Synthetic Dental',
        dentistName: 'Dr. Nur Synthetic',
        description: 'Endodontics molar 16',
        searchQuery: 'Al Harbi',
        launchedUrl: 'https://wa.me/971501112222?text=Hola',
        patientId: '550e8400-e29b-41d4-a716-446655440000',
        userId: '660e8400-e29b-41d4-a716-446655440000',
        recipient_phone_e164_digits: '971501112222',
        storage_path: 'clinic/patient/xray.png',
        file_name: 'panoramic.png',
        password: 'SuperSecretPassword!',
        authorization: 'Bearer tok_123',
        signed_url: 'https://proj.supabase.co/storage/v1/object/sign/a/b?token=1',
        [dynamicDbUrlKey]: 'postgresql://postgres:pw@host:5432/db',
        [dynamicServiceRoleKey]: 'sb_secret_123456',
      };

      expect(isSensitiveKey('feature')).toBe(false);
      expect(isSensitiveKey('statusCode')).toBe(false);
      expect(isSensitiveKey('medicalAlerts')).toBe(true);
      expect(isSensitiveKey('void_reason')).toBe(true);
      expect(isSensitiveKey(dynamicDbUrlKey)).toBe(true);
      expect(isSensitiveKey(dynamicServiceRoleKey)).toBe(true);

      const cleaned = sanitizeUnknownForMonitoring(payload) as Record<
        string,
        unknown
      >;

      expect(cleaned.feature).toBe('billing');
      expect(cleaned.action).toBe('record_payment');
      expect(cleaned.role).toBe('receptionist');
      expect(cleaned.locale).toBe('es');
      expect(cleaned.statusCode).toBe(400);

      for (const sensitiveKey of Object.keys(payload).filter(
        (k) => !['feature', 'action', 'role', 'locale', 'statusCode'].includes(k),
      )) {
        expect(
          cleaned[sensitiveKey],
          `Expected key "${sensitiveKey}" to be redacted`,
        ).toBe('[REDACTED]');
      }

      // Immutability check: original payload untouched
      expect(payload.medicalAlerts).toBe('Severe penicillin allergy');
      expect(Object.isFrozen(cleaned)).toBe(true);
    });

    it('handles circular references, maxDepth, Error instances, and Dates without throwing', () => {
      const circular: Record<string, unknown> = { label: 'root' };
      circular.self = circular;

      const sanitizedCircular = sanitizeUnknownForMonitoring(circular) as Record<
        string,
        unknown
      >;
      expect(sanitizedCircular.label).toBe('root');
      expect(sanitizedCircular.self).toBe('[CIRCULAR]');

      const deep = { a: { b: { c: { d: 'leaf' } } } };
      const shallowResult = sanitizeUnknownForMonitoring(deep, 2) as {
        a: { b: { c: unknown } };
      };
      expect(shallowResult.a.b.c).toBe('[MAX_DEPTH]');

      const originalErr = new Error('Crash for maria@clinic.test');
      const sanitizedErrObj = sanitizeUnknownForMonitoring(originalErr) as {
        name: string;
        message: string;
      };
      expect(sanitizedErrObj).toEqual({
        name: 'Error',
        message: 'Crash for [REDACTED_EMAIL]',
      });
      expect(originalErr.message).toBe('Crash for maria@clinic.test');
    });
  });

  describe('sanitizeErrorInstanceForMonitoring (B-02)', () => {
    it('creates a sanitized Error copy without mutating the original while preserving technical stack frames', () => {
      const original = new TypeError(
        'Cannot load maria@clinic.test at https://proj.supabase.co/storage/v1/object/patient-files/c1/p1/xray.png?token=abc',
      );
      original.stack = [
        'TypeError: Cannot load maria@clinic.test (+971 50 111 2222)',
        '    at loadFile (https://app.dentalcare.test/patients/550e8400-e29b-41d4-a716-446655440000/assets/index.js?token=secret:42:17)',
        '    at renderComponent (src/features/patients/PatientDetailPage.tsx:108:9)',
      ].join('\n');

      const snapshotMessage = original.message;
      const snapshotStack = original.stack;

      const sanitized = sanitizeErrorInstanceForMonitoring(original);

      expect(sanitized).not.toBe(original);
      expect(sanitized.name).toBe('TypeError');
      expect(sanitized.message).toContain('[REDACTED_EMAIL]');
      expect(sanitized.message).toContain(
        'https://proj.supabase.co/storage/v1/object/[REDACTED_PATH]',
      );
      expect(sanitized.message).not.toContain('maria@clinic.test');
      expect(sanitized.message).not.toContain('xray.png');

      expect(sanitized.stack).toContain('[REDACTED_EMAIL]');
      expect(sanitized.stack).toContain('[REDACTED_PHONE]');
      expect(sanitized.stack).toContain(
        'https://app.dentalcare.test/patients/:id/assets/index.js:42:17',
      );
      expect(sanitized.stack).toContain(
        'src/features/patients/PatientDetailPage.tsx:108:9',
      );
      expect(sanitized.stack).not.toContain('token=secret');
      expect(sanitized.stack).not.toContain('550e8400');

      // Original Error must remain completely unmutated
      expect(original.message).toBe(snapshotMessage);
      expect(original.stack).toBe(snapshotStack);
    });
  });

  describe('sanitizeSentryBreadcrumb (B-01 strict whitelist)', () => {
    it('drops ALL ui.* (ui.click, ui.input, ui.keydown) and console breadcrumbs', () => {
      expect(
        sanitizeSentryBreadcrumb({
          type: 'ui',
          category: 'ui.click',
          message:
            'select[aria-label="Status for Maria Lopez"] > option, button[title="xray-panoramic.png"]',
        }),
      ).toBeNull();

      expect(
        sanitizeSentryBreadcrumb({
          category: 'ui.click',
          message: 'button[title="Al Noor Clinic - Dr. Nur"]',
        }),
      ).toBeNull();

      expect(
        sanitizeSentryBreadcrumb({
          category: 'ui.input',
          message: 'input#medical-alerts',
        }),
      ).toBeNull();

      expect(
        sanitizeSentryBreadcrumb({
          category: 'ui.keydown',
          message: 'textarea#clinical-notes',
        }),
      ).toBeNull();

      expect(
        sanitizeSentryBreadcrumb({
          category: 'console',
          message: 'Loaded patient Maria Lopez',
        }),
      ).toBeNull();

      expect(
        sanitizeSentryBreadcrumb({
          category: 'custom.unknown',
          message: 'anything',
        }),
      ).toBeNull();
    });

    it('keeps and sanitizes technical navigation, fetch, xhr, and http breadcrumbs', () => {
      const fetchCrumb = sanitizeSentryBreadcrumb({
        category: 'fetch',
        message: 'GET for maria@clinic.test',
        data: {
          method: 'GET',
          status_code: 500,
          url: 'https://proj.supabase.co/storage/v1/object/sign/patient-files/c1/p1/xray.png?token=secret',
          body: '{"medical_alerts":"Penicillin"}',
          requestBody: 'secret',
          responseBody: 'secret',
          headers: { authorization: 'Bearer tok' },
          cookies: 'sb=secret',
          patientName: 'Maria Lopez',
        },
      });

      expect(fetchCrumb).not.toBeNull();
      expect(fetchCrumb?.category).toBe('fetch');
      expect(fetchCrumb?.message).toBe('GET for [REDACTED_EMAIL]');
      expect(fetchCrumb?.data).toEqual({
        method: 'GET',
        status_code: 500,
        url: 'https://proj.supabase.co/storage/v1/object/[REDACTED_PATH]',
        patientName: '[REDACTED]',
      });
      expect(fetchCrumb?.data).not.toHaveProperty('body');
      expect(fetchCrumb?.data).not.toHaveProperty('requestBody');
      expect(fetchCrumb?.data).not.toHaveProperty('responseBody');
      expect(fetchCrumb?.data).not.toHaveProperty('headers');
      expect(fetchCrumb?.data).not.toHaveProperty('cookies');

      const navCrumb = sanitizeSentryBreadcrumb({
        category: 'navigation',
        data: {
          from: '/patients/550e8400-e29b-41d4-a716-446655440000?tab=files',
          to: '/quotes/660e8400-e29b-41d4-a716-446655440000?newQuote=1',
        },
      });

      expect(navCrumb?.data).toEqual({
        from: '/patients/:id',
        to: '/quotes/:id',
      });
    });
  });

  describe('sanitizeSentryEvent (B-02 full event sanitization & immutability)', () => {
    it('strips user/server_name, sanitizes logentry, request, exception frames, extra/contexts/tags, and filters breadcrumbs without mutating original', () => {
      const originalEvent: SanitizableSentryEvent = {
        event_id: 'evt-1',
        user: { id: 'u1', email: 'dr.nur@clinic.test', ip_address: '10.0.0.1' },
        server_name: 'internal-host-01',
        message: 'Failed saving patient maria@clinic.test (+971 50 111 2222)',
        logentry: {
          message: 'Error for %s',
          formatted:
            'Error for maria@clinic.test via https://wa.me/971501112222?text=Hi',
          params: ['maria@clinic.test', { clinicalNotes: 'Sensitive note' }],
        },
        request: {
          method: 'POST',
          url: 'https://proj.supabase.co/rest/v1/patients?full_name=ilike.*Maria*',
          cookies: { session: 'secret' },
          headers: { authorization: 'Bearer abc' },
          data: { medical_alerts: 'Latex' },
          query_string: 'full_name=ilike.*Maria*',
          env: { REMOTE_ADDR: '1.2.3.4' },
        },
        exception: {
          values: [
            {
              type: 'Error',
              value:
                'Upload failed at https://proj.supabase.co/storage/v1/object/patient-files/c1/p1/xray.png',
              stacktrace: {
                frames: [
                  {
                    filename:
                      'https://app.dentalcare.test/patients/550e8400-e29b-41d4-a716-446655440000/app.js?token=abc',
                    abs_path:
                      'https://app.dentalcare.test/patients/550e8400-e29b-41d4-a716-446655440000/app.js?token=abc',
                    lineno: 88,
                    colno: 12,
                    vars: { patientName: 'Maria Lopez' },
                  },
                ],
              },
            },
          ],
        },
        extra: {
          feature: 'patients',
          medicalAlerts: 'Penicillin allergy',
          clinicalNotes: 'Molar extraction',
        },
        contexts: {
          app: {
            clinicName: 'Al Noor Synthetic',
            status: 'ok',
          },
        },
        tags: {
          role: 'dentist',
          locale: 'en',
          email: 'dr.nur@clinic.test',
        },
        breadcrumbs: [
          {
            category: 'ui.click',
            message: 'button[aria-label="Status for Maria Lopez"]',
          },
          {
            category: 'console',
            message: 'console dump with maria@clinic.test',
          },
          {
            category: 'navigation',
            data: {
              from: '/patients/550e8400-e29b-41d4-a716-446655440000',
              to: '/schedule?newAppointment=1&patientId=550e8400-e29b-41d4-a716-446655440000',
            },
          },
        ],
      };

      const sanitized = sanitizeSentryEvent(originalEvent);

      expect(sanitized).not.toBe(originalEvent);
      expect(sanitized.user).toBeUndefined();
      expect('user' in sanitized).toBe(false);
      expect(sanitized.server_name).toBeUndefined();

      expect(sanitized.message).toBe(
        'Failed saving patient [REDACTED_EMAIL] ([REDACTED_PHONE])',
      );
      expect(sanitized.logentry).toEqual({
        message: 'Error for %s',
        formatted: 'Error for [REDACTED_EMAIL] via https://wa.me/[REDACTED]',
        params: ['[REDACTED_EMAIL]', { clinicalNotes: '[REDACTED]' }],
      });
      expect(sanitized.request).toEqual({
        method: 'POST',
        url: 'https://proj.supabase.co/rest/v1/patients',
      });

      const firstException = sanitized.exception?.values?.[0];
      expect(firstException?.value).toBe(
        'Upload failed at https://proj.supabase.co/storage/v1/object/[REDACTED_PATH]',
      );
      const firstFrame = firstException?.stacktrace?.frames?.[0];
      expect(firstFrame?.filename).toBe(
        'https://app.dentalcare.test/patients/:id/app.js',
      );
      expect(firstFrame?.abs_path).toBe(
        'https://app.dentalcare.test/patients/:id/app.js',
      );
      expect(firstFrame?.lineno).toBe(88);
      expect(firstFrame).not.toHaveProperty('vars');

      expect(sanitized.extra).toEqual({
        feature: 'patients',
        medicalAlerts: '[REDACTED]',
        clinicalNotes: '[REDACTED]',
      });
      expect(sanitized.contexts).toEqual({
        app: {
          clinicName: '[REDACTED]',
          status: 'ok',
        },
      });
      expect(sanitized.tags).toEqual({
        role: 'dentist',
        locale: 'en',
        email: '[REDACTED]',
      });

      expect(sanitized.breadcrumbs).toHaveLength(1);
      expect(sanitized.breadcrumbs?.[0]).toEqual({
        category: 'navigation',
        data: {
          from: '/patients/:id',
          to: '/schedule',
        },
      });

      // Original event untouched
      expect(originalEvent.user).toBeDefined();
      expect(originalEvent.breadcrumbs).toHaveLength(3);
      expect(originalEvent.extra?.medicalAlerts).toBe('Penicillin allergy');
    });
  });
});
