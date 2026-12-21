export type MonitoringEnvironment = 'local' | 'preview' | 'production';

export interface ErrorMonitoringConfig {
  readonly dsn: string;
  readonly environment: MonitoringEnvironment;
  readonly release: string;
}

export interface MonitoringEnvSource {
  readonly VITE_SENTRY_DSN?: string;
  readonly VITE_APP_ENV?: string;
}

export interface SanitizableBreadcrumb {
  readonly type?: string;
  readonly category?: string;
  readonly level?: string;
  readonly message?: string;
  readonly timestamp?: number;
  readonly data?: Readonly<Record<string, unknown>>;
}

export interface SanitizableStackFrame {
  readonly filename?: string;
  readonly abs_path?: string;
  readonly function?: string;
  readonly lineno?: number;
  readonly colno?: number;
  readonly in_app?: boolean;
  readonly vars?: Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

export interface SanitizableExceptionValue {
  readonly type?: string;
  readonly value?: string;
  readonly stacktrace?: {
    readonly frames?: readonly SanitizableStackFrame[];
    readonly [key: string]: unknown;
  };
  readonly [key: string]: unknown;
}

export interface SanitizableLogEntry {
  readonly message?: string;
  readonly formatted?: string;
  readonly params?: readonly unknown[];
  readonly [key: string]: unknown;
}

export interface SanitizableRequest {
  readonly url?: string;
  readonly method?: string;
  readonly cookies?: unknown;
  readonly headers?: unknown;
  readonly data?: unknown;
  readonly query_string?: unknown;
  readonly env?: unknown;
  readonly [key: string]: unknown;
}

export interface SanitizableSentryEvent {
  readonly event_id?: string;
  readonly message?: string;
  readonly logentry?: SanitizableLogEntry;
  readonly user?: unknown;
  readonly server_name?: unknown;
  readonly request?: SanitizableRequest;
  readonly exception?: {
    readonly values?: readonly SanitizableExceptionValue[];
    readonly [key: string]: unknown;
  };
  readonly extra?: Readonly<Record<string, unknown>>;
  readonly contexts?: Readonly<Record<string, unknown>>;
  readonly tags?: Readonly<Record<string, unknown>>;
  readonly breadcrumbs?: readonly SanitizableBreadcrumb[];
  readonly [key: string]: unknown;
}

export const DEFAULT_MONITORING_RELEASE = 'dentalcare@0.1.0';
export const MAX_MONITORING_TEXT_LENGTH = 500;

const TRUNCATED_SUFFIX = '... [TRUNCATED]';
const RELATIVE_URL_BASE = 'https://dentalcare.invalid';

const UUID_REGEX =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const STORAGE_OBJECT_PREFIX_REGEX = /\/storage\/v1\/object(?:\/.*)?$/i;
const POSTGRES_CONNECTION_REGEX = /postgres(?:ql)?:\/\/\S+/gi;
const EMBEDDED_HTTP_URL_REGEX = /https?:\/\/[^\s"'<>`]+/gi;
const JWT_AND_SUPABASE_TOKEN_REGEX =
  /\b(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|sb_secret_[A-Za-z0-9_-]+|sb_publishable_[A-Za-z0-9_-]+|sbp_[A-Za-z0-9_-]+)\b/g;
const BEARER_SECRET_REGEX = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const KEY_VALUE_SECRET_REGEX =
  /\b(?:password|passwd|apikey|api_key|token|access_token|refresh_token|secret)\s*[:=]\s*[^\s,;'"&)]+/gi;
const EMAIL_REGEX =
  /[^\s@"'<>()[\],;]+@[^\s@"'<>()[\],;]+\.[A-Za-z]{2,}/g;
const PHONE_CANDIDATE_REGEX =
  /(?<![A-Za-z0-9_/-])(?:\+?\(?\d[\d\s().-]{5,22}\d)(?![A-Za-z0-9_-])/g;
const ISO_DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const VALID_HOSTNAME_REGEX = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
const TRAILING_URL_PUNCTUATION_REGEX = /[),.;:\]]+$/;
const STACK_LINE_COL_SUFFIX_REGEX = /:\d+(?::\d+)?$/;
const STACK_FRAME_LINE_REGEX = /^\s*(?:at\s+|[^\s@]*@)/;

export const ALLOWED_BREADCRUMB_CATEGORIES: readonly string[] = Object.freeze([
  'navigation',
  'fetch',
  'xhr',
  'http',
]);

const ALLOWED_BREADCRUMB_CATEGORY_SET: ReadonlySet<string> = new Set(
  ALLOWED_BREADCRUMB_CATEGORIES,
);

const DROPPED_BREADCRUMB_DATA_KEYS: ReadonlySet<string> = new Set([
  'body',
  'requestbody',
  'responsebody',
  'headers',
  'cookies',
  'cookie',
]);

const BREADCRUMB_URL_DATA_KEYS: ReadonlySet<string> = new Set([
  'url',
  'from',
  'to',
]);

function normalizeSensitiveKey(rawKey: string): string {
  return rawKey.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Exact normalized keys (lowercase, separators removed) that must always be
 * redacted in monitoring payloads. Keep all server secret identifiers in
 * lowercase here to respect static secret-scanning rules.
 */
export const SENSITIVE_EXACT_KEYS: readonly string[] = Object.freeze([
  // Identity / PII
  'fullname',
  'patientname',
  'patientfullname',
  'patientfirstname',
  'firstname',
  'lastname',
  'dentistname',
  'clinicname',
  'email',
  'phone',
  'patientphone',
  'recipientphone',
  'recipientphonee164digits',
  'mobile',
  'dateofbirth',
  'dob',
  'address',
  'ip',
  'ipaddress',
  'username',
  'user',
  'userid',
  'patientid',
  // Clinical / sensitive free text / search
  'medicalalerts',
  'clinicalnotes',
  'generalnotes',
  'notes',
  'diagnosis',
  'treatmentnotes',
  'reason',
  'voidreason',
  'reference',
  'description',
  'searchquery',
  'query',
  'storagepath',
  'filename',
  'launchedurl',
  // Credentials / tokens
  'password',
  'passwd',
  'secret',
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'apikey',
  'cookie',
  'cookies',
  'signedurl',
  'servicerole',
  'supabasedburl',
]);

const SENSITIVE_EXACT_KEY_SET: ReadonlySet<string> = new Set(
  SENSITIVE_EXACT_KEYS,
);

export const SENSITIVE_KEY_PATTERNS: readonly RegExp[] = Object.freeze([
  /(?:password|passwd|secret|token|apikey|authorization|cookie|servicerole|signedurl)/,
  /(?:medicalalert|clinicalnote|generalnote|treatmentnote|diagnosis)/,
  /(?:patientname|patientphone|patientemail|patientid|fullname|firstname|lastname|dentistname|clinicname)/,
  /(?:dateofbirth|ipaddress|storagepath|launchedurl|voidreason|searchquery)/,
  /(?:email|phone|mobile|address)/,
]);

export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeSensitiveKey(key);
  if (normalized.length === 0) {
    return false;
  }

  if (SENSITIVE_EXACT_KEY_SET.has(normalized)) {
    return true;
  }

  return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function parseMonitoringEnvironment(
  raw?: string,
): MonitoringEnvironment {
  if (typeof raw !== 'string') {
    return 'local';
  }

  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'local' ||
    normalized === 'preview' ||
    normalized === 'production'
  ) {
    return normalized;
  }

  return 'local';
}

export function readErrorMonitoringConfig(
  env: MonitoringEnvSource = {},
  release: string = DEFAULT_MONITORING_RELEASE,
): ErrorMonitoringConfig | null {
  const rawDsn =
    typeof env?.VITE_SENTRY_DSN === 'string' ? env.VITE_SENTRY_DSN.trim() : '';

  if (rawDsn.length === 0) {
    return null;
  }

  if (rawDsn.includes('?') || rawDsn.includes('#')) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawDsn);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') {
    return null;
  }

  if (
    parsed.username.length === 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    return null;
  }

  if (!VALID_HOSTNAME_REGEX.test(parsed.hostname)) {
    return null;
  }

  const pathSegments = parsed.pathname.split('/').filter(Boolean);
  if (pathSegments.length === 0) {
    return null;
  }

  const projectId = pathSegments[pathSegments.length - 1] ?? '';
  if (!/^\d+$/.test(projectId)) {
    return null;
  }

  const normalizedRelease =
    typeof release === 'string' && release.trim().length > 0
      ? release.trim()
      : DEFAULT_MONITORING_RELEASE;

  return Object.freeze({
    dsn: rawDsn,
    environment: parseMonitoringEnvironment(env?.VITE_APP_ENV),
    release: normalizedRelease,
  });
}

function isWhatsAppHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'wa.me' ||
    lower.endsWith('.wa.me') ||
    lower === 'api.whatsapp.com' ||
    lower === 'web.whatsapp.com' ||
    lower.endsWith('.whatsapp.com')
  );
}

function sanitizePathname(pathname: string): string {
  if (STORAGE_OBJECT_PREFIX_REGEX.test(pathname)) {
    return pathname.replace(
      STORAGE_OBJECT_PREFIX_REGEX,
      '/storage/v1/object/[REDACTED_PATH]',
    );
  }

  return pathname
    .replace(UUID_REGEX, ':id')
    .replace(EMAIL_REGEX, '[REDACTED_EMAIL]');
}

function trySanitizeHttpOrRelativeUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return '';
  }

  if (/^postgres(?:ql)?:\/\//i.test(trimmed)) {
    return '[REDACTED_CONNECTION_STRING]';
  }

  const isAbsoluteHttp = /^https?:\/\//i.test(trimmed);
  const isRelativePath = trimmed.startsWith('/') && !trimmed.startsWith('//');

  if (!isAbsoluteHttp && !isRelativePath) {
    return null;
  }

  try {
    const parsed = isAbsoluteHttp
      ? new URL(trimmed)
      : new URL(trimmed, RELATIVE_URL_BASE);

    if (isAbsoluteHttp) {
      if (isWhatsAppHost(parsed.hostname)) {
        return 'https://wa.me/[REDACTED]';
      }

      const cleanPath = sanitizePathname(parsed.pathname);
      return `${parsed.origin}${cleanPath}`;
    }

    if (parsed.origin !== RELATIVE_URL_BASE) {
      return null;
    }

    return sanitizePathname(parsed.pathname);
  } catch {
    return null;
  }
}

export function sanitizeUrlForMonitoring(rawUrl: string): string {
  if (typeof rawUrl !== 'string') {
    return '';
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return '';
  }

  const sanitizedUrl = trySanitizeHttpOrRelativeUrl(trimmed);
  if (sanitizedUrl !== null) {
    return sanitizedUrl;
  }

  return sanitizeTextForMonitoring(trimmed);
}

function redactEmbeddedUrls(text: string): string {
  return text.replace(EMBEDDED_HTTP_URL_REGEX, (fullMatch) => {
    const trailingMatch = fullMatch.match(TRAILING_URL_PUNCTUATION_REGEX);
    const trailing = trailingMatch ? trailingMatch[0] : '';
    const candidate =
      trailing.length > 0
        ? fullMatch.slice(0, fullMatch.length - trailing.length)
        : fullMatch;

    // Preserve technical ":line:col" suffixes in stack-trace URLs while still
    // stripping any query string, credentials, Storage paths, or UUIDs.
    const lineColMatch = candidate.match(STACK_LINE_COL_SUFFIX_REGEX);
    const lineColSuffix = lineColMatch ? lineColMatch[0] : '';
    const urlWithoutLineCol =
      lineColSuffix.length > 0
        ? candidate.slice(0, candidate.length - lineColSuffix.length)
        : candidate;

    const sanitized = trySanitizeHttpOrRelativeUrl(urlWithoutLineCol);
    if (sanitized !== null) {
      return `${sanitized}${lineColSuffix}${trailing}`;
    }

    return `[REDACTED_URL]${trailing}`;
  });
}

function redactPhones(text: string): string {
  return text.replace(PHONE_CANDIDATE_REGEX, (match) => {
    const trimmed = match.trim();
    if (ISO_DATE_ONLY_REGEX.test(trimmed)) {
      return match;
    }

    const digitCount = trimmed.replace(/\D/g, '').length;
    if (digitCount >= 7 && digitCount <= 15) {
      return '[REDACTED_PHONE]';
    }

    return match;
  });
}

function sanitizeTextWithoutTruncation(text: string): string {
  let result = text;

  // 1. PostgreSQL connection strings
  result = result.replace(
    POSTGRES_CONNECTION_REGEX,
    '[REDACTED_CONNECTION_STRING]',
  );

  // 2. Embedded HTTP(S) URLs (including wa.me, api.whatsapp.com, Storage, PostgREST)
  result = redactEmbeddedUrls(result);

  // 3. Relative Storage paths that might appear bare in error messages
  result = result.replace(
    /\/storage\/v1\/object\/[^\s"'<>`)]+/gi,
    '/storage/v1/object/[REDACTED_PATH]',
  );

  // 4. JWTs and Supabase key prefixes
  result = result.replace(JWT_AND_SUPABASE_TOKEN_REGEX, '[REDACTED_TOKEN]');

  // 5. Bearer headers and key=value secret pairs
  result = result.replace(BEARER_SECRET_REGEX, '[REDACTED_SECRET]');
  result = result.replace(KEY_VALUE_SECRET_REGEX, '[REDACTED_SECRET]');

  // 6. Email addresses
  result = result.replace(EMAIL_REGEX, '[REDACTED_EMAIL]');

  // 7. Phone numbers (>= 7 digits, preserving ISO dates and short codes)
  result = redactPhones(result);

  return result;
}

export function sanitizeTextForMonitoring(text: string): string {
  if (typeof text !== 'string') {
    return '';
  }

  const sanitized = sanitizeTextWithoutTruncation(text);

  if (sanitized.length <= MAX_MONITORING_TEXT_LENGTH) {
    return sanitized;
  }

  const sliceLength = Math.max(
    0,
    MAX_MONITORING_TEXT_LENGTH - TRUNCATED_SUFFIX.length,
  );
  return `${sanitized.slice(0, sliceLength)}${TRUNCATED_SUFFIX}`;
}

function sanitizeUnknownRecursive(
  value: unknown,
  depth: number,
  maxDepth: number,
  seen: WeakSet<object>,
): unknown {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    typeof value === 'number'
  ) {
    return value;
  }

  if (typeof value === 'string') {
    return sanitizeTextForMonitoring(value);
  }

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (typeof value === 'symbol' || typeof value === 'function') {
    return '[UNSERIALIZABLE]';
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? '[INVALID_DATE]'
      : value.toISOString();
  }

  if (value instanceof Error) {
    return Object.freeze({
      name: sanitizeTextForMonitoring(value.name || 'Error'),
      message: sanitizeTextForMonitoring(value.message || ''),
    });
  }

  if (depth > maxDepth) {
    return '[MAX_DEPTH]';
  }

  if (typeof value === 'object') {
    if (seen.has(value)) {
      return '[CIRCULAR]';
    }

    seen.add(value);
    try {
      if (Array.isArray(value)) {
        return Object.freeze(
          value.map((item) =>
            sanitizeUnknownRecursive(item, depth + 1, maxDepth, seen),
          ),
        );
      }

      const sanitizedRecord: Record<string, unknown> = {};
      for (const [key, entryValue] of Object.entries(value)) {
        if (isSensitiveKey(key)) {
          sanitizedRecord[key] = '[REDACTED]';
        } else {
          sanitizedRecord[key] = sanitizeUnknownRecursive(
            entryValue,
            depth + 1,
            maxDepth,
            seen,
          );
        }
      }
      return Object.freeze(sanitizedRecord);
    } finally {
      seen.delete(value);
    }
  }

  return '[UNSERIALIZABLE]';
}

export function sanitizeUnknownForMonitoring(
  value: unknown,
  maxDepth = 8,
): unknown {
  const safeMaxDepth =
    typeof maxDepth === 'number' && Number.isFinite(maxDepth) && maxDepth >= 0
      ? Math.floor(maxDepth)
      : 8;
  return sanitizeUnknownRecursive(value, 0, safeMaxDepth, new WeakSet<object>());
}

function sanitizeStackLine(line: string): string {
  if (STACK_FRAME_LINE_REGEX.test(line)) {
    const cleaned = sanitizeTextWithoutTruncation(line).replace(
      UUID_REGEX,
      ':id',
    );
    return cleaned.length > MAX_MONITORING_TEXT_LENGTH
      ? `${cleaned.slice(0, MAX_MONITORING_TEXT_LENGTH - TRUNCATED_SUFFIX.length)}${TRUNCATED_SUFFIX}`
      : cleaned;
  }

  return sanitizeTextForMonitoring(line);
}

/**
 * Returns a fresh Error copy with sanitized name, message, and stack header/URLs
 * without mutating the original Error instance or losing technical frames.
 */
export function sanitizeErrorInstanceForMonitoring(error: Error): Error {
  const sanitizedMessage = sanitizeTextForMonitoring(error.message ?? '');
  const sanitized = new Error(sanitizedMessage);
  sanitized.name = sanitizeTextForMonitoring(error.name || 'Error');

  if (typeof error.stack === 'string' && error.stack.length > 0) {
    const sanitizedLines = error.stack
      .split(/\r?\n/)
      .map((line) => sanitizeStackLine(line));
    sanitized.stack = sanitizedLines.join('\n');
  }

  return sanitized;
}

function sanitizeStackFramePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    return '';
  }

  const isHttpOrRelative =
    /^https?:\/\//i.test(trimmed) ||
    (trimmed.startsWith('/') && !trimmed.startsWith('//'));

  if (isHttpOrRelative) {
    const lineColMatch = trimmed.match(STACK_LINE_COL_SUFFIX_REGEX);
    const lineColSuffix = lineColMatch ? lineColMatch[0] : '';
    const withoutLineCol =
      lineColSuffix.length > 0
        ? trimmed.slice(0, trimmed.length - lineColSuffix.length)
        : trimmed;
    const sanitized = trySanitizeHttpOrRelativeUrl(withoutLineCol);
    if (sanitized !== null) {
      return `${sanitized}${lineColSuffix}`;
    }
  }

  return sanitizeTextWithoutTruncation(trimmed).replace(UUID_REGEX, ':id');
}

function sanitizeBreadcrumbData(
  data: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const cleaned: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(data)) {
    const normalized = normalizeSensitiveKey(key);
    if (DROPPED_BREADCRUMB_DATA_KEYS.has(normalized)) {
      continue;
    }

    if (BREADCRUMB_URL_DATA_KEYS.has(normalized) && typeof value === 'string') {
      cleaned[key] = sanitizeUrlForMonitoring(value);
      continue;
    }

    if (isSensitiveKey(key)) {
      cleaned[key] = '[REDACTED]';
      continue;
    }

    cleaned[key] = sanitizeUnknownForMonitoring(value);
  }

  return Object.freeze(cleaned);
}

/**
 * Enforces a strict technical whitelist for breadcrumbs (`navigation`, `fetch`,
 * `xhr`, `http`). Drops all `ui.*` (including `ui.click`, `ui.input`,
 * `ui.keydown`) and `console` breadcrumbs so DOM labels/titles/console logs
 * with patient or staff names can never leak to Sentry.
 */
export function sanitizeSentryBreadcrumb(
  breadcrumb: SanitizableBreadcrumb,
): SanitizableBreadcrumb | null {
  if (!breadcrumb || typeof breadcrumb !== 'object') {
    return null;
  }

  const normalizedCategory =
    typeof breadcrumb.category === 'string'
      ? breadcrumb.category.trim().toLowerCase()
      : '';
  const normalizedType =
    typeof breadcrumb.type === 'string'
      ? breadcrumb.type.trim().toLowerCase()
      : '';

  if (normalizedType === 'ui' || normalizedType === 'console') {
    return null;
  }

  if (!ALLOWED_BREADCRUMB_CATEGORY_SET.has(normalizedCategory)) {
    return null;
  }

  const sanitized: Record<string, unknown> = {
    ...breadcrumb,
    category: normalizedCategory,
  };

  if (typeof breadcrumb.message === 'string') {
    sanitized.message = sanitizeTextForMonitoring(breadcrumb.message);
  }

  if (
    breadcrumb.data &&
    typeof breadcrumb.data === 'object' &&
    !Array.isArray(breadcrumb.data)
  ) {
    sanitized.data = sanitizeBreadcrumbData(breadcrumb.data);
  } else {
    delete sanitized.data;
  }

  return sanitized as SanitizableBreadcrumb;
}

function sanitizeRequestObject(
  request: SanitizableRequest,
): SanitizableRequest {
  const cleaned: Record<string, unknown> = {};

  if (typeof request.url === 'string') {
    cleaned.url = sanitizeUrlForMonitoring(request.url);
  }

  if (typeof request.method === 'string') {
    cleaned.method = sanitizeTextForMonitoring(request.method);
  }

  return Object.freeze(cleaned as SanitizableRequest);
}

function sanitizeLogEntryObject(
  logentry: SanitizableLogEntry,
): SanitizableLogEntry {
  const cleaned: Record<string, unknown> = { ...logentry };

  if (typeof logentry.message === 'string') {
    cleaned.message = sanitizeTextForMonitoring(logentry.message);
  }

  if (typeof logentry.formatted === 'string') {
    cleaned.formatted = sanitizeTextForMonitoring(logentry.formatted);
  }

  if (Array.isArray(logentry.params)) {
    cleaned.params = Object.freeze(
      logentry.params.map((param) => sanitizeUnknownForMonitoring(param)),
    );
  }

  return Object.freeze(cleaned as SanitizableLogEntry);
}

function sanitizeStackFrame(frame: SanitizableStackFrame): SanitizableStackFrame {
  const cleaned: Record<string, unknown> = { ...frame };
  delete cleaned.vars;

  if (typeof frame.abs_path === 'string') {
    cleaned.abs_path = sanitizeStackFramePath(frame.abs_path);
  }

  if (typeof frame.filename === 'string') {
    cleaned.filename = sanitizeStackFramePath(frame.filename);
  }

  return Object.freeze(cleaned as SanitizableStackFrame);
}

function sanitizeExceptionSection(
  exception: NonNullable<SanitizableSentryEvent['exception']>,
): NonNullable<SanitizableSentryEvent['exception']> {
  const cleaned: Record<string, unknown> = { ...exception };

  if (Array.isArray(exception.values)) {
    cleaned.values = Object.freeze(
      exception.values.map((item: SanitizableExceptionValue) => {
        const cleanedItem: Record<string, unknown> = { ...item };

        if (typeof item.type === 'string') {
          cleanedItem.type = sanitizeTextForMonitoring(item.type);
        }

        if (typeof item.value === 'string') {
          cleanedItem.value = sanitizeTextForMonitoring(item.value);
        }

        if (item.stacktrace && typeof item.stacktrace === 'object') {
          const cleanedStacktrace: Record<string, unknown> = {
            ...item.stacktrace,
          };
          if (Array.isArray(item.stacktrace.frames)) {
            cleanedStacktrace.frames = Object.freeze(
              item.stacktrace.frames.map((frame: SanitizableStackFrame) =>
                sanitizeStackFrame(frame),
              ),
            );
          }
          cleanedItem.stacktrace = Object.freeze(cleanedStacktrace);
        }

        return Object.freeze(cleanedItem as SanitizableExceptionValue);
      }),
    );
  }

  return Object.freeze(cleaned as NonNullable<SanitizableSentryEvent['exception']>);
}

/**
 * Returns a deeply sanitized immutable copy of a Sentry event without mutating
 * the input object. Strips user identity, server metadata, sensitive request
 * fields, PII/clinical text, sensitive keys, and non-whitelisted breadcrumbs.
 */
export function sanitizeSentryEvent<T extends SanitizableSentryEvent>(
  event: T,
): T {
  const cleaned: Record<string, unknown> = { ...event };

  delete cleaned.user;
  delete cleaned.server_name;

  if (typeof event.message === 'string') {
    cleaned.message = sanitizeTextForMonitoring(event.message);
  }

  if (event.logentry && typeof event.logentry === 'object') {
    cleaned.logentry = sanitizeLogEntryObject(event.logentry);
  }

  if (event.request && typeof event.request === 'object') {
    cleaned.request = sanitizeRequestObject(event.request);
  }

  if (event.exception && typeof event.exception === 'object') {
    cleaned.exception = sanitizeExceptionSection(event.exception);
  }

  if (event.extra && typeof event.extra === 'object') {
    cleaned.extra = sanitizeUnknownForMonitoring(event.extra);
  }

  if (event.contexts && typeof event.contexts === 'object') {
    cleaned.contexts = sanitizeUnknownForMonitoring(event.contexts);
  }

  if (event.tags && typeof event.tags === 'object') {
    cleaned.tags = sanitizeUnknownForMonitoring(event.tags);
  }

  if (Array.isArray(event.breadcrumbs)) {
    cleaned.breadcrumbs = Object.freeze(
      event.breadcrumbs
        .map((breadcrumb) => sanitizeSentryBreadcrumb(breadcrumb))
        .filter(
          (breadcrumb): breadcrumb is SanitizableBreadcrumb =>
            breadcrumb !== null,
        ),
    );
  }

  return cleaned as T;
}
