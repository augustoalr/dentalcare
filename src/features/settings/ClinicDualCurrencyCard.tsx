import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { resolveSafeTimezone } from '@/domain/appointments';
import type { SupportedLocale } from '@/domain/locale';
import {
  exchangeRateStringToMicros,
  formatExchangeRateDisplay,
  getClinicDualCurrencyConfig,
  microsToExchangeRateString,
  validateDualCurrencyInput,
  type DualCurrencyConfig,
  type DualCurrencyFieldErrors,
} from '@/domain/money';
import { useAuth } from '@/features/auth/AuthContext';
import { SettingsField } from '@/features/settings/SettingsField';
import { useI18n, type TranslationKey } from '@/i18n';
import type { ClinicSummary } from '@/services/repositories/clinicAccessRepository';
import { ErrorState } from '@/ui/components/states/ErrorState';
import { Badge } from '@/ui/components/ui/badge';
import { Button } from '@/ui/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/ui/components/ui/card';
import { Input } from '@/ui/components/ui/input';

export interface ClinicDualCurrencyCardProps {
  readonly clinic: ClinicSummary;
  readonly isAdmin: boolean;
  readonly onDraftPreviewChange?: (preview: DualCurrencyConfig | null) => void;
}

interface DualCurrencyDraft {
  readonly enabled: boolean;
  readonly secondaryCurrencyCode: string;
  readonly secondaryCurrencySymbol: string;
  readonly rateInput: string;
}

function createDraftFromClinic(clinic: ClinicSummary): DualCurrencyDraft {
  const active = getClinicDualCurrencyConfig(clinic);
  if (!active) {
    return Object.freeze({
      enabled: false,
      secondaryCurrencyCode: '',
      secondaryCurrencySymbol: '',
      rateInput: '',
    });
  }

  return Object.freeze({
    enabled: true,
    secondaryCurrencyCode: active.secondaryCurrencyCode,
    secondaryCurrencySymbol: active.secondaryCurrencySymbol,
    rateInput: microsToExchangeRateString(active.exchangeRateMicros, 2),
  });
}

function hasDualCurrencyChanges(
  draft: DualCurrencyDraft,
  active: DualCurrencyConfig | null,
): boolean {
  if (!active) {
    return draft.enabled;
  }

  if (!draft.enabled) {
    return true;
  }

  const parsedMicros = exchangeRateStringToMicros(draft.rateInput);
  return (
    draft.secondaryCurrencyCode.trim().toUpperCase() !==
      active.secondaryCurrencyCode ||
    draft.secondaryCurrencySymbol.trim() !== active.secondaryCurrencySymbol ||
    parsedMicros !== active.exchangeRateMicros
  );
}

function formatRateUpdatedTimestamp(
  isoTimestamp: string | null,
  timezone: string,
  locale: SupportedLocale,
): string | null {
  if (!isoTimestamp) {
    return null;
  }

  const parsedDate = new Date(isoTimestamp);
  if (Number.isNaN(parsedDate.getTime())) {
    return null;
  }

  const safeTimezone = resolveSafeTimezone(timezone);
  return new Intl.DateTimeFormat(locale === 'es' ? 'es-ES' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: safeTimezone,
  }).format(parsedDate);
}

function resolveDualFieldErrors(
  errors: DualCurrencyFieldErrors | null,
  primaryCurrencyCode: string,
  t: (key: TranslationKey) => string,
) {
  if (!errors) {
    return {
      secondaryCurrencyCode: null,
      secondaryCurrencySymbol: null,
      exchangeRateMicros: null,
    };
  }

  return {
    secondaryCurrencyCode:
      errors.secondaryCurrencyCode === 'currency_code_required'
        ? t('settings.dualCurrency.validation.secondaryCodeRequired')
        : errors.secondaryCurrencyCode === 'currency_code_invalid'
          ? t('settings.dualCurrency.validation.secondaryCodeInvalid')
          : errors.secondaryCurrencyCode === 'secondary_currency_same_as_primary'
            ? t(
                'settings.dualCurrency.validation.secondaryCodeSameAsPrimary',
              ).replace('{primary}', primaryCurrencyCode)
            : null,
    secondaryCurrencySymbol:
      errors.secondaryCurrencySymbol === 'currency_symbol_required'
        ? t('settings.dualCurrency.validation.secondarySymbolRequired')
        : errors.secondaryCurrencySymbol === 'currency_symbol_too_long'
          ? t('settings.dualCurrency.validation.secondarySymbolTooLong')
          : null,
    exchangeRateMicros:
      errors.exchangeRateMicros === 'exchange_rate_invalid'
        ? t('settings.dualCurrency.validation.exchangeRateInvalid')
        : null,
  };
}

export function ClinicDualCurrencyCard({
  clinic,
  isAdmin,
  onDraftPreviewChange,
}: ClinicDualCurrencyCardProps) {
  const { updateClinicDualCurrency } = useAuth();
  const { locale, t } = useI18n();

  const activeConfig = useMemo(
    () => getClinicDualCurrencyConfig(clinic),
    [clinic],
  );

  const [draft, setDraft] = useState<DualCurrencyDraft>(() =>
    createDraftFromClinic(clinic),
  );
  const [fieldErrors, setFieldErrors] =
    useState<DualCurrencyFieldErrors | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<'none' | 'saved' | 'disabled'>(
    'none',
  );
  const [hasSaveError, setHasSaveError] = useState(false);

  const isDirty = hasDualCurrencyChanges(draft, activeConfig);
  const controlsDisabled = !isAdmin || isSaving;
  const translatedErrors = resolveDualFieldErrors(
    fieldErrors,
    clinic.currencyCode,
    t,
  );

  const previewDualConfig = useMemo<DualCurrencyConfig | null>(() => {
    if (!isAdmin) {
      return activeConfig;
    }

    if (!draft.enabled) {
      return null;
    }

    const validation = validateDualCurrencyInput(
      {
        enabled: true,
        secondaryCurrencyCode: draft.secondaryCurrencyCode,
        secondaryCurrencySymbol: draft.secondaryCurrencySymbol,
        exchangeRateMicros: exchangeRateStringToMicros(draft.rateInput),
      },
      clinic.currencyCode,
    );

    if (!validation.valid || !validation.value.enabled) {
      return null;
    }

    return Object.freeze({
      secondaryCurrencyCode: validation.value.secondaryCurrencyCode,
      secondaryCurrencySymbol: validation.value.secondaryCurrencySymbol,
      exchangeRateMicros: validation.value.exchangeRateMicros,
      exchangeRateUpdatedAt: activeConfig?.exchangeRateUpdatedAt ?? null,
    });
  }, [activeConfig, clinic.currencyCode, draft, isAdmin]);

  useEffect(() => {
    onDraftPreviewChange?.(previewDualConfig);
  }, [onDraftPreviewChange, previewDualConfig]);

  const activeRateDisplay = activeConfig
    ? formatExchangeRateDisplay(
        clinic.currencyCode,
        activeConfig.secondaryCurrencySymbol,
        activeConfig.exchangeRateMicros,
        locale,
      )
    : null;

  const activeUpdatedAtDisplay = activeConfig
    ? formatRateUpdatedTimestamp(
        activeConfig.exchangeRateUpdatedAt,
        clinic.timezone,
        locale,
      )
    : null;

  const updateField = <K extends keyof DualCurrencyDraft>(
    key: K,
    value: DualCurrencyDraft[K],
  ) => {
    setDraft((prev) => Object.freeze({ ...prev, [key]: value }));
    if (fieldErrors) {
      setFieldErrors(null);
    }
    if (feedback !== 'none') {
      setFeedback('none');
    }
    if (hasSaveError) {
      setHasSaveError(false);
    }
  };

  const handleToggleEnabled = (nextEnabled: boolean) => {
    if (controlsDisabled) {
      return;
    }

    setDraft((prev) => Object.freeze({ ...prev, enabled: nextEnabled }));
    setFieldErrors(null);
    setFeedback('none');
    setHasSaveError(false);
  };

  const handleFillVesPreset = () => {
    if (controlsDisabled) {
      return;
    }

    // Never pre-fill a stale or fictional exchange rate: leave rateInput untouched
    // so the administrator explicitly enters today's real exchange rate.
    setDraft((prev) =>
      Object.freeze({
        ...prev,
        enabled: true,
        secondaryCurrencyCode: 'VES',
        secondaryCurrencySymbol: 'Bs.',
      }),
    );
    setFieldErrors(null);
    setFeedback('none');
    setHasSaveError(false);
  };

  const handleReset = () => {
    setDraft(createDraftFromClinic(clinic));
    setFieldErrors(null);
    setFeedback('none');
    setHasSaveError(false);
  };

  const submitDualCurrency = async () => {
    if (!isAdmin || isSaving) {
      return;
    }

    setFeedback('none');
    setHasSaveError(false);

    const validation = validateDualCurrencyInput(
      {
        enabled: draft.enabled,
        secondaryCurrencyCode: draft.secondaryCurrencyCode,
        secondaryCurrencySymbol: draft.secondaryCurrencySymbol,
        exchangeRateMicros: draft.enabled
          ? exchangeRateStringToMicros(draft.rateInput)
          : null,
      },
      clinic.currencyCode,
    );

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }

    setFieldErrors(null);
    setIsSaving(true);

    try {
      const updatedClinic = await updateClinicDualCurrency(validation.value);
      setDraft(createDraftFromClinic(updatedClinic));
      setFeedback(validation.value.enabled ? 'saved' : 'disabled');
    } catch {
      setHasSaveError(true);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitDualCurrency();
  };

  const secondaryPreviewSymbol =
    draft.secondaryCurrencySymbol.trim() ||
    draft.secondaryCurrencyCode.trim().toUpperCase() ||
    t('settings.dualCurrency.secondarySymbolPlaceholder');

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <ArrowLeftRight
              className="h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <CardTitle>{t('settings.dualCurrency.cardTitle')}</CardTitle>
          </div>
          <Badge variant={activeConfig ? 'primary' : 'default'}>
            {activeConfig
              ? t('settings.dualCurrency.statusActiveBadge')
              : t('settings.dualCurrency.statusDisabledBadge')}
          </Badge>
        </div>
        <CardDescription>
          {t('settings.dualCurrency.cardDescription')}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {feedback !== 'none' ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-3 rounded-lg border border-success-border bg-success-bg p-3.5 text-success-foreground"
          >
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-success"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-0.5 text-xs">
              <p className="font-semibold break-words">
                {feedback === 'saved'
                  ? t('settings.dualCurrency.feedback.savedTitle')
                  : t('settings.dualCurrency.feedback.disabledTitle')}
              </p>
              <p className="break-words">
                {feedback === 'saved'
                  ? t('settings.dualCurrency.feedback.savedDescription')
                  : t('settings.dualCurrency.feedback.disabledDescription')}
              </p>
            </div>
          </div>
        ) : null}

        {hasSaveError ? (
          <ErrorState
            title={t('settings.dualCurrency.feedback.saveErrorTitle')}
            description={t(
              'settings.dualCurrency.feedback.saveErrorDescription',
            )}
            retryLabel={isAdmin ? t('states.retry') : undefined}
            onRetry={isAdmin ? () => void submitDualCurrency() : undefined}
          />
        ) : null}

        {activeConfig && activeRateDisplay ? (
          <div className="rounded-lg border border-border bg-surface-muted p-4 space-y-1">
            <p className="text-xs font-medium text-text-secondary">
              {t('settings.dualCurrency.currentRateLabel')}
            </p>
            <p className="text-base font-semibold text-text-primary tabular-nums break-words">
              {activeRateDisplay}
            </p>
            <p className="text-xs text-text-muted break-words">
              {activeUpdatedAtDisplay
                ? t('settings.dualCurrency.lastUpdatedLabel').replace(
                    '{timestamp}',
                    activeUpdatedAtDisplay,
                  )
                : t('settings.dualCurrency.lastUpdatedPending')}
            </p>
          </div>
        ) : null}

        {!isAdmin ? (
          <p className="text-sm text-text-secondary break-words">
            {activeConfig
              ? t('settings.dualCurrency.readOnlyActiveHint')
              : t('settings.dualCurrency.readOnlyDisabled').replace(
                  '{primary}',
                  clinic.currencyCode,
                )}
          </p>
        ) : (
          <form noValidate onSubmit={handleSubmit} className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-md border border-border bg-surface-card p-3">
              <input
                id="clinic-dual-currency-enabled"
                name="dualCurrencyEnabled"
                type="checkbox"
                checked={draft.enabled}
                disabled={controlsDisabled}
                onChange={(e) => handleToggleEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-border text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <div className="min-w-0 space-y-0.5">
                <label
                  htmlFor="clinic-dual-currency-enabled"
                  className="text-sm font-medium text-text-primary cursor-pointer break-words"
                >
                  {t('settings.dualCurrency.enableLabel')}
                </label>
                <p className="text-xs text-text-muted break-words">
                  {t('settings.dualCurrency.enableHint')}
                </p>
              </div>
            </div>

            {draft.enabled ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-muted px-3 py-2.5">
                  <p className="min-w-0 flex-1 text-xs text-text-secondary break-words">
                    {t('settings.dualCurrency.fillVesPresetHint')}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={controlsDisabled}
                    onClick={handleFillVesPreset}
                  >
                    {t('settings.dualCurrency.fillVesPresetButton')}
                  </Button>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <SettingsField
                    id="clinic-secondary-currency-code"
                    label={t('settings.dualCurrency.secondaryCodeLabel')}
                    hint={t('settings.dualCurrency.secondaryCodeHint').replace(
                      '{primary}',
                      clinic.currencyCode,
                    )}
                    errorMessage={translatedErrors.secondaryCurrencyCode}
                  >
                    <Input
                      id="clinic-secondary-currency-code"
                      name="secondaryCurrencyCode"
                      value={draft.secondaryCurrencyCode}
                      placeholder={t(
                        'settings.dualCurrency.secondaryCodePlaceholder',
                      )}
                      disabled={controlsDisabled}
                      aria-invalid={
                        translatedErrors.secondaryCurrencyCode !== null
                      }
                      aria-describedby={
                        translatedErrors.secondaryCurrencyCode
                          ? 'clinic-secondary-currency-code-hint clinic-secondary-currency-code-error'
                          : 'clinic-secondary-currency-code-hint'
                      }
                      onChange={(e) =>
                        updateField('secondaryCurrencyCode', e.target.value)
                      }
                    />
                  </SettingsField>

                  <SettingsField
                    id="clinic-secondary-currency-symbol"
                    label={t('settings.dualCurrency.secondarySymbolLabel')}
                    hint={t('settings.dualCurrency.secondarySymbolHint')}
                    errorMessage={translatedErrors.secondaryCurrencySymbol}
                  >
                    <Input
                      id="clinic-secondary-currency-symbol"
                      name="secondaryCurrencySymbol"
                      value={draft.secondaryCurrencySymbol}
                      placeholder={t(
                        'settings.dualCurrency.secondarySymbolPlaceholder',
                      )}
                      disabled={controlsDisabled}
                      aria-invalid={
                        translatedErrors.secondaryCurrencySymbol !== null
                      }
                      aria-describedby={
                        translatedErrors.secondaryCurrencySymbol
                          ? 'clinic-secondary-currency-symbol-hint clinic-secondary-currency-symbol-error'
                          : 'clinic-secondary-currency-symbol-hint'
                      }
                      onChange={(e) =>
                        updateField('secondaryCurrencySymbol', e.target.value)
                      }
                    />
                  </SettingsField>
                </div>

                <SettingsField
                  id="clinic-exchange-rate"
                  label={t('settings.dualCurrency.rateLabel')
                    .replace('{primary}', clinic.currencyCode)
                    .replace('{secondary}', secondaryPreviewSymbol)}
                  hint={t('settings.dualCurrency.rateHint')}
                  errorMessage={translatedErrors.exchangeRateMicros}
                >
                  <Input
                    id="clinic-exchange-rate"
                    name="exchangeRate"
                    inputMode="decimal"
                    value={draft.rateInput}
                    placeholder={t('settings.dualCurrency.ratePlaceholder')}
                    disabled={controlsDisabled}
                    aria-invalid={translatedErrors.exchangeRateMicros !== null}
                    aria-describedby={
                      translatedErrors.exchangeRateMicros
                        ? 'clinic-exchange-rate-hint clinic-exchange-rate-error'
                        : 'clinic-exchange-rate-hint'
                    }
                    onChange={(e) => updateField('rateInput', e.target.value)}
                  />
                </SettingsField>

                <div className="flex items-start gap-2 rounded-md bg-surface-muted p-3 text-xs text-text-secondary">
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 break-words">
                    {t('settings.dualCurrency.auditNotice')}
                  </span>
                </div>
              </>
            ) : null}

            {draft.enabled || activeConfig !== null ? (
              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
                {isDirty ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isSaving}
                    onClick={handleReset}
                  >
                    {t('settings.dualCurrency.resetButton')}
                  </Button>
                ) : null}

                <Button
                  type="submit"
                  variant={draft.enabled ? 'default' : 'outline'}
                  disabled={!isDirty || isSaving}
                >
                  {isSaving ? (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                      <span>{t('settings.dualCurrency.savingButton')}</span>
                    </>
                  ) : !draft.enabled ? (
                    <span>{t('settings.dualCurrency.disableButton')}</span>
                  ) : activeConfig ? (
                    <>
                      <RefreshCw className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {t('settings.dualCurrency.updateRateButton')}
                      </span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" aria-hidden="true" />
                      <span>{t('settings.dualCurrency.saveButton')}</span>
                    </>
                  )}
                </Button>
              </div>
            ) : null}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
