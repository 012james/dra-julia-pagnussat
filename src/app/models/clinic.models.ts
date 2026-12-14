import { Timestamp } from '@angular/fire/firestore';

export type UserRole = 'admin' | 'dentist' | 'reception';
export type ApprovalStatus = 'pending' | 'approved' | 'blocked';

export interface ClinicUser {
  uid: string;
  name: string;
  email: string;
  photoUrl?: string;
  roles: UserRole[];           // Ex: ['admin', 'dentist'] para Dra. Júlia
  specialty?: string;
  cro?: string;
  commissionRate: number;      // Ex: 50, 45, 40
  calendarScope: 'all' | 'own';
  approvalStatus: ApprovalStatus;
  active: boolean;
  createdAt: Timestamp;
}

export type WhatsappDeliveryStatus =
  | 'scheduled'              // Aguardando envio automático (D-1 às 08h)
  | 'sent'                   // Enviado via API Oficial Meta
  | 'confirmed'              // Paciente clicou em "Confirmar"
  | 'reschedule_requested'   // Paciente clicou em "Remarcar"
  | 'failed';                // Falha no número/disparo

export type PaymentStatus = 'pending' | 'paid';
export type PaymentMethod = 'pix' | 'credit_card' | 'debit_card' | 'cash' | 'transfer';

export interface Appointment {
  id: string;
  date: string;                // 'YYYY-MM-DD' (indexação rápida por dia)
  startTime: string;           // '08:30'
  endTime: string;             // '09:30'

  dentistId: string;
  dentistName: string;

  patientId: string;
  patientName: string;
  patientPhone: string;        // E.164 ex: '5549999124480'

  procedureId?: string;
  procedureTitle: string;      // Ex: 'Prótese sobre implante (Elem. 11)'
  notes?: string;

  /* Status Clínico & WhatsApp */
  whatsappStatus: WhatsappDeliveryStatus;
  whatsappLastMessageId?: string;
  confirmedAt?: Timestamp;

  /* Financeiro & Repasse (snapshot da taxa no momento da consulta) */
  amount: number;              // Ex: 1800.00
  commissionRate: number;      // Ex: 50
  commissionAmount: number;    // Ex: 900.00 (calculado automaticamente)
  paymentStatus: PaymentStatus;
  paymentMethod?: PaymentMethod;
  paidAt?: Timestamp;
  payoutClosed?: boolean;      // Marcado como true ao clicar em "Fechar repasse"

  createdBy: string;
  createdVia: 'manual' | 'voice';
  createdAt: Timestamp;
}

export interface Patient {
  id: string;
  name: string;
  phone: string;
  birthDate?: string;          // 'YYYY-MM-DD'
  cpf?: string;
  primaryDentistId: string;
  primaryDentistName: string;
  driveFolderId?: string;      // ID da pasta /Clínica Júlia Pagnussat/Pacientes/{Nome}
  driveFilesCount: number;
  totalSpent: number;
  hasPendingPayment: boolean;
  lastVisitDate?: string;
  lastProcedureTitle?: string;
  createdAt: Timestamp;
}

export interface PatientDriveFile {
  id: string;
  patientId: string;
  driveFileId: string;
  name: string;                // Ex: 'Radiografia Panorâmica Digital'
  category: 'radiografia' | 'foto_clinica' | 'scan_3d' | 'documento';
  mimeType: string;
  description?: string;        // Ex: 'Implante Elem. 11'
  thumbnailUrl?: string;
  webViewLink: string;
  uploadedBy: string;
  uploadedAt: Timestamp;
}

export interface ClinicalDocument {
  id: string;
  patientId: string;
  patientName: string;
  dentistId: string;
  dentistName: string;
  dentistCro: string;
  type: 'receita' | 'atestado';
  title: string;               // Ex: 'Receita pós-operatória' ou 'Atestado odontológico (1 dia)'
  content: string;             // Texto prescrito / corpo do atestado
  cid?: string;                // Opcional para atestados
  daysOff?: number;
  issuedAt: Timestamp;
}

export interface ProcedureCatalogItem {
  id: string;
  name: string;                // Usado como dicionário no parser de voz e autocomplete
  defaultPrice: number;
  defaultDurationMin: number;
  active: boolean;
}

/* Payload retornado pelo Gemini Flash após transcrição da Web Speech API */
export interface VoiceCommandDraft {
  rawTranscript: string;
  intent: 'create_appointment';
  confidence: number;
  patientName: string;
  dentistName: string;
  procedureTitle: string;
  date: string;       // YYYY-MM-DD
  startTime: string;  // HH:mm
  endTime: string;    // HH:mm
  amount: number;
}