import type { AppointmentStatus } from '@/domain/appointments';
import type { InvoiceStatus, PaymentMethod } from '@/domain/invoices';
import type { SupportedLocale } from '@/domain/locale';
import type { AllowedPatientFileMimeType } from '@/domain/patientFiles';
import type { QuoteStatus } from '@/domain/quotes';
import type { TreatmentCategory } from '@/domain/treatments';

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type ClinicRole = 'admin' | 'dentist' | 'receptionist';

export type ClinicRow = {
  id: string;
  name: string;
  currency_code: string;
  currency_symbol: string;
  tax_rate_bps: number;
  tax_label: string;
  timezone: string;
  default_locale: SupportedLocale;
  secondary_currency_code: string | null;
  secondary_currency_symbol: string | null;
  exchange_rate_micros: number | null;
  exchange_rate_updated_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type ClinicInsert = {
  id?: string;
  name: string;
  currency_code?: string;
  currency_symbol?: string;
  tax_rate_bps?: number;
  tax_label?: string;
  timezone?: string;
  default_locale?: SupportedLocale;
  secondary_currency_code?: string | null;
  secondary_currency_symbol?: string | null;
  exchange_rate_micros?: number | null;
  exchange_rate_updated_at?: string | null;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

export type ClinicUpdate = {
  name?: string;
  currency_code?: string;
  currency_symbol?: string;
  tax_rate_bps?: number;
  tax_label?: string;
  timezone?: string;
  default_locale?: SupportedLocale;
  secondary_currency_code?: string | null;
  secondary_currency_symbol?: string | null;
  exchange_rate_micros?: number | null;
  exchange_rate_updated_at?: string | null;
  updated_at?: string;
  deleted_at?: string | null;
};

export type ProfileRow = {
  id: string;
  clinic_id: string;
  full_name: string;
  role: ClinicRole;
  preferred_locale: SupportedLocale;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type ProfileInsert = {
  id: string;
  clinic_id: string;
  full_name: string;
  role: ClinicRole;
  preferred_locale?: SupportedLocale;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

export type ProfileUpdate = {
  full_name?: string;
  role?: ClinicRole;
  preferred_locale?: SupportedLocale;
  is_active?: boolean;
  updated_at?: string;
  deleted_at?: string | null;
};

export type PatientRow = {
  id: string;
  clinic_id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  date_of_birth: string | null;
  medical_alerts: string | null;
  general_notes: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type PatientInsert = {
  id?: string;
  clinic_id: string;
  full_name: string;
  phone?: string | null;
  email?: string | null;
  date_of_birth?: string | null;
  medical_alerts?: string | null;
  general_notes?: string | null;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

export type PatientUpdate = {
  full_name?: string;
  phone?: string | null;
  email?: string | null;
  date_of_birth?: string | null;
  medical_alerts?: string | null;
  general_notes?: string | null;
  updated_at?: string;
  deleted_at?: string | null;
};

export type PatientFileRow = {
  id: string;
  clinic_id: string;
  patient_id: string;
  appointment_id: string | null;
  storage_path: string;
  file_name: string;
  mime_type: AllowedPatientFileMimeType;
  file_size_bytes: number;
  uploaded_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  purged_at: string | null;
};

export type PatientFileInsert = {
  id?: string;
  clinic_id: string;
  patient_id: string;
  appointment_id?: string | null;
  storage_path: string;
  file_name: string;
  mime_type: AllowedPatientFileMimeType;
  file_size_bytes: number;
  uploaded_by: string;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
  purged_at?: string | null;
};

export type PatientFileUpdate = {
  updated_at?: string;
  deleted_at?: string | null;
  purged_at?: string | null;
};

export type TreatmentCatalogRow = {
  id: string;
  clinic_id: string;
  code: string;
  name_en: string;
  name_es: string;
  category: string;
  default_price_cents: number;
  default_duration_min: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type TreatmentCatalogInsert = {
  id?: string;
  clinic_id: string;
  code: string;
  name_en: string;
  name_es: string;
  category: TreatmentCategory;
  default_price_cents: number;
  default_duration_min?: number;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

export type TreatmentCatalogUpdate = {
  code?: string;
  name_en?: string;
  name_es?: string;
  category?: TreatmentCategory;
  default_price_cents?: number;
  default_duration_min?: number;
  is_active?: boolean;
  updated_at?: string;
  deleted_at?: string | null;
};

export type AppointmentRow = {
  id: string;
  clinic_id: string;
  patient_id: string;
  dentist_id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  reason: string | null;
  clinical_notes: string | null;
  reminder_sent_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type AppointmentInsert = {
  id?: string;
  clinic_id: string;
  patient_id: string;
  dentist_id: string;
  starts_at: string;
  ends_at: string;
  status?: AppointmentStatus;
  reason?: string | null;
  clinical_notes?: string | null;
  reminder_sent_at?: string | null;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

export type AppointmentUpdate = {
  dentist_id?: string;
  starts_at?: string;
  ends_at?: string;
  status?: AppointmentStatus;
  reason?: string | null;
  clinical_notes?: string | null;
  reminder_sent_at?: string | null;
  updated_at?: string;
  deleted_at?: string | null;
};

export type QuoteRow = {
  id: string;
  clinic_id: string;
  patient_id: string;
  dentist_id: string;
  quote_number: string;
  status: string;
  currency_code: string;
  currency_symbol: string;
  tax_rate_bps: number;
  tax_label: string;
  secondary_currency_code: string | null;
  secondary_currency_symbol: string | null;
  exchange_rate_micros: number | null;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  valid_until: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type QuoteInsert = {
  id?: string;
  clinic_id: string;
  patient_id: string;
  dentist_id: string;
  quote_number?: string;
  status?: QuoteStatus;
  currency_code?: string;
  currency_symbol?: string;
  tax_rate_bps?: number;
  tax_label?: string;
  secondary_currency_code?: string | null;
  secondary_currency_symbol?: string | null;
  exchange_rate_micros?: number | null;
  subtotal_cents?: number;
  tax_cents?: number;
  total_cents?: number;
  valid_until?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

export type QuoteUpdate = {
  dentist_id?: string;
  quote_number?: string;
  status?: QuoteStatus;
  currency_code?: string;
  currency_symbol?: string;
  tax_rate_bps?: number;
  tax_label?: string;
  secondary_currency_code?: string | null;
  secondary_currency_symbol?: string | null;
  exchange_rate_micros?: number | null;
  subtotal_cents?: number;
  tax_cents?: number;
  total_cents?: number;
  valid_until?: string | null;
  notes?: string | null;
  updated_at?: string;
  deleted_at?: string | null;
};

export type QuoteItemRow = {
  id: string;
  clinic_id: string;
  quote_id: string;
  treatment_id: string | null;
  sort_order: number;
  treatment_code: string | null;
  description: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type QuoteItemInsert = {
  id?: string;
  clinic_id: string;
  quote_id: string;
  treatment_id?: string | null;
  sort_order?: number;
  treatment_code?: string | null;
  description: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents?: number;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

export type QuoteItemUpdate = {
  treatment_id?: string | null;
  sort_order?: number;
  treatment_code?: string | null;
  description?: string;
  quantity?: number;
  unit_price_cents?: number;
  line_total_cents?: number;
  updated_at?: string;
  deleted_at?: string | null;
};

export type InvoiceRow = {
  id: string;
  clinic_id: string;
  patient_id: string;
  quote_id: string | null;
  invoice_number: string;
  status: string;
  currency_code: string;
  currency_symbol: string;
  tax_rate_bps: number;
  tax_label: string;
  secondary_currency_code: string | null;
  secondary_currency_symbol: string | null;
  exchange_rate_micros: number | null;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  paid_cents: number;
  balance_cents: number;
  issued_at: string | null;
  due_date: string | null;
  notes: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type InvoiceInsert = {
  id?: string;
  clinic_id: string;
  patient_id: string;
  quote_id?: string | null;
  invoice_number?: string;
  status?: InvoiceStatus;
  currency_code?: string;
  currency_symbol?: string;
  tax_rate_bps?: number;
  tax_label?: string;
  secondary_currency_code?: string | null;
  secondary_currency_symbol?: string | null;
  exchange_rate_micros?: number | null;
  subtotal_cents?: number;
  tax_cents?: number;
  total_cents?: number;
  paid_cents?: number;
  balance_cents?: number;
  issued_at?: string | null;
  due_date?: string | null;
  notes?: string | null;
  voided_at?: string | null;
  voided_by?: string | null;
  void_reason?: string | null;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

export type InvoiceUpdate = {
  status?: InvoiceStatus;
  due_date?: string | null;
  notes?: string | null;
  void_reason?: string | null;
  updated_at?: string;
  deleted_at?: string | null;
};

export type InvoiceItemRow = {
  id: string;
  clinic_id: string;
  invoice_id: string;
  treatment_id: string | null;
  sort_order: number;
  treatment_code: string | null;
  description: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type InvoiceItemInsert = {
  id?: string;
  clinic_id: string;
  invoice_id: string;
  treatment_id?: string | null;
  sort_order?: number;
  treatment_code?: string | null;
  description: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents?: number;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

export type InvoiceItemUpdate = {
  treatment_id?: string | null;
  sort_order?: number;
  treatment_code?: string | null;
  description?: string;
  quantity?: number;
  unit_price_cents?: number;
  line_total_cents?: number;
  updated_at?: string;
  deleted_at?: string | null;
};

export type PaymentRow = {
  id: string;
  clinic_id: string;
  invoice_id: string;
  amount_cents: number;
  method: string;
  paid_at: string;
  reference: string | null;
  recorded_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type PaymentInsert = {
  id?: string;
  clinic_id: string;
  invoice_id: string;
  amount_cents: number;
  method: PaymentMethod;
  paid_at?: string;
  reference?: string | null;
  recorded_by?: string;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

export type PaymentUpdate = Record<string, never>;

export type AuditLogRow = {
  id: string;
  clinic_id: string;
  actor_id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata_json: Json;
  created_at: string;
};

export type AuditLogInsert = {
  id?: string;
  clinic_id: string;
  actor_id: string;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  metadata_json?: Json;
  created_at?: string;
};

export type Database = {
  public: {
    Tables: {
      clinics: {
        Row: ClinicRow;
        Insert: ClinicInsert;
        Update: ClinicUpdate;
        Relationships: [];
      };
      profiles: {
        Row: ProfileRow;
        Insert: ProfileInsert;
        Update: ProfileUpdate;
        Relationships: [
          {
            foreignKeyName: 'profiles_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
        ];
      };
      patients: {
        Row: PatientRow;
        Insert: PatientInsert;
        Update: PatientUpdate;
        Relationships: [
          {
            foreignKeyName: 'patients_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
        ];
      };
      patient_files: {
        Row: PatientFileRow;
        Insert: PatientFileInsert;
        Update: PatientFileUpdate;
        Relationships: [
          {
            foreignKeyName: 'patient_files_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'patient_files_clinic_patient_fkey';
            columns: ['clinic_id', 'patient_id'];
            isOneToOne: false;
            referencedRelation: 'patients';
            referencedColumns: ['clinic_id', 'id'];
          },
          {
            foreignKeyName: 'patient_files_clinic_patient_appointment_fkey';
            columns: ['clinic_id', 'patient_id', 'appointment_id'];
            isOneToOne: false;
            referencedRelation: 'appointments';
            referencedColumns: ['clinic_id', 'patient_id', 'id'];
          },
        ];
      };
      appointments: {
        Row: AppointmentRow;
        Insert: AppointmentInsert;
        Update: AppointmentUpdate;
        Relationships: [
          {
            foreignKeyName: 'appointments_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'appointments_clinic_patient_fkey';
            columns: ['clinic_id', 'patient_id'];
            isOneToOne: false;
            referencedRelation: 'patients';
            referencedColumns: ['clinic_id', 'id'];
          },
          {
            foreignKeyName: 'appointments_clinic_dentist_fkey';
            columns: ['clinic_id', 'dentist_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['clinic_id', 'id'];
          },
        ];
      };
      treatments_catalog: {
        Row: TreatmentCatalogRow;
        Insert: TreatmentCatalogInsert;
        Update: TreatmentCatalogUpdate;
        Relationships: [
          {
            foreignKeyName: 'treatments_catalog_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
        ];
      };
      quotes: {
        Row: QuoteRow;
        Insert: QuoteInsert;
        Update: QuoteUpdate;
        Relationships: [
          {
            foreignKeyName: 'quotes_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'quotes_clinic_patient_fkey';
            columns: ['clinic_id', 'patient_id'];
            isOneToOne: false;
            referencedRelation: 'patients';
            referencedColumns: ['clinic_id', 'id'];
          },
          {
            foreignKeyName: 'quotes_clinic_dentist_fkey';
            columns: ['clinic_id', 'dentist_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['clinic_id', 'id'];
          },
        ];
      };
      quote_items: {
        Row: QuoteItemRow;
        Insert: QuoteItemInsert;
        Update: QuoteItemUpdate;
        Relationships: [
          {
            foreignKeyName: 'quote_items_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'quote_items_clinic_quote_fkey';
            columns: ['clinic_id', 'quote_id'];
            isOneToOne: false;
            referencedRelation: 'quotes';
            referencedColumns: ['clinic_id', 'id'];
          },
          {
            foreignKeyName: 'quote_items_clinic_treatment_fkey';
            columns: ['clinic_id', 'treatment_id'];
            isOneToOne: false;
            referencedRelation: 'treatments_catalog';
            referencedColumns: ['clinic_id', 'id'];
          },
        ];
      };
      invoices: {
        Row: InvoiceRow;
        Insert: InvoiceInsert;
        Update: InvoiceUpdate;
        Relationships: [
          {
            foreignKeyName: 'invoices_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invoices_clinic_patient_fkey';
            columns: ['clinic_id', 'patient_id'];
            isOneToOne: false;
            referencedRelation: 'patients';
            referencedColumns: ['clinic_id', 'id'];
          },
          {
            foreignKeyName: 'invoices_clinic_quote_fkey';
            columns: ['clinic_id', 'quote_id'];
            isOneToOne: false;
            referencedRelation: 'quotes';
            referencedColumns: ['clinic_id', 'id'];
          },
          {
            foreignKeyName: 'invoices_clinic_voided_by_fkey';
            columns: ['clinic_id', 'voided_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['clinic_id', 'id'];
          },
        ];
      };
      invoice_items: {
        Row: InvoiceItemRow;
        Insert: InvoiceItemInsert;
        Update: InvoiceItemUpdate;
        Relationships: [
          {
            foreignKeyName: 'invoice_items_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invoice_items_clinic_invoice_fkey';
            columns: ['clinic_id', 'invoice_id'];
            isOneToOne: false;
            referencedRelation: 'invoices';
            referencedColumns: ['clinic_id', 'id'];
          },
          {
            foreignKeyName: 'invoice_items_clinic_treatment_fkey';
            columns: ['clinic_id', 'treatment_id'];
            isOneToOne: false;
            referencedRelation: 'treatments_catalog';
            referencedColumns: ['clinic_id', 'id'];
          },
        ];
      };
      payments: {
        Row: PaymentRow;
        Insert: PaymentInsert;
        Update: PaymentUpdate;
        Relationships: [
          {
            foreignKeyName: 'payments_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'payments_clinic_invoice_fkey';
            columns: ['clinic_id', 'invoice_id'];
            isOneToOne: false;
            referencedRelation: 'invoices';
            referencedColumns: ['clinic_id', 'id'];
          },
          {
            foreignKeyName: 'payments_clinic_recorded_by_fkey';
            columns: ['clinic_id', 'recorded_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['clinic_id', 'id'];
          },
        ];
      };
      audit_log: {
        Row: AuditLogRow;
        Insert: AuditLogInsert;
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: 'audit_log_clinic_id_fkey';
            columns: ['clinic_id'];
            isOneToOne: false;
            referencedRelation: 'clinics';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
