import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule, CurrencyPipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  Firestore,
  Timestamp,
  addDoc,
  collection,
  collectionData,
  orderBy,
  query,
  where,
} from '@angular/fire/firestore';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { of, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { DriveService } from '../../services/drive.service';
import { PdfService } from '../../services/pdf.service';
import {
  Appointment,
  ClinicalDocument,
  ClinicUser,
  Patient,
  PatientDriveFile,
  ProcedureCatalogItem,
  VoiceCommandDraft,
} from '../../models/clinic.models';
import { VoiceModalComponent } from '../../shared/components/voice-modal/voice-modal.component';
import { Observable } from 'rxjs';
import { IconComponent } from '../../shared/components/icon/icon.component';

interface DocumentPreset {
  label: string;
  type: 'receita' | 'atestado';
  title: string;
  content: string;
  daysOff?: number;
}

@Component({
  selector: 'app-pacientes',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, CurrencyPipe, VoiceModalComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pacientes.component.html',
  styleUrl: './pacientes.component.scss',
})
export class PacientesComponent {
  readonly auth = inject(AuthService);
  readonly drive = inject(DriveService);
  private readonly pdf = inject(PdfService);
  private readonly firestore = inject(Firestore);
  private readonly fb = inject(FormBuilder);

  /* Estado de navegação entre Lista e Prontuário Aberto */
  readonly activePatientId = signal<string | null>(null);
  readonly searchTerm = signal<string>('');
  readonly selectedDentistFilter = signal<string>('all');

  /* Modais */
  readonly newPatientModalOpen = signal<boolean>(false);
  readonly uploadModalOpen = signal<boolean>(false);
  readonly docModalOpen = signal<boolean>(false);
  readonly voiceModalOpen = signal<boolean>(false);
  readonly selectedFileToUpload = signal<File | null>(null);
  readonly saving = signal<boolean>(false);
  readonly uploadingDrive = signal<boolean>(false);

  readonly documentPresets: DocumentPreset[] = [
    {
      label: 'Receita Pós-Operatória (Implante/Cirurgia)',
      type: 'receita',
      title: 'Receita pós-operatória',
      content:
        'Uso Oral:\n\n1) Amoxicilina 500mg — 21 cápsulas\nTomar 01 cápsula de 8 em 8 horas durante 7 dias.\n\n2) Ibuprofeno 600mg — 12 comprimidos\nTomar 01 comprimido de 8 em 8 horas durante 4 dias.\n\n3) Dipirona Monoidratada 500mg — 10 comprimidos\nTomar 01 comprimido de 6 em 6 horas em caso de dor.\n\nUso Tópico:\n4) Digluconato de Clorexidina 0,12% — 01 frasco\nFazer bochecho suave com 15ml por 1 minuto, 2 vezes ao dia, durante 7 dias.',
    },
    {
      label: 'Receita Analgésica / Anti-inflamatória',
      type: 'receita',
      title: 'Receita analgésica',
      content:
        'Uso Oral:\n\n1) Nimesulida 100mg — 12 comprimidos\nTomar 01 comprimido de 12 em 12 horas durante 3 dias após as refeições.\n\n2) Paracetamol 750mg — 10 comprimidos\nTomar 01 comprimido de 8 em 8 horas se houver dor.',
    },
    {
      label: 'Atestado de Afastamento (1 dia)',
      type: 'atestado',
      title: 'Atestado odontológico (1 dia)',
      daysOff: 1,
      content:
        'Atesto para os devidos fins que o(a) paciente acima identificado(a) foi submetido(a) a procedimento odontológico especializado nesta data, necessitando de afastamento de suas atividades laborais/escolares por 01 (um) dia para repouso e recuperação.',
    },
    {
      label: 'Atestado de Comparecimento',
      type: 'atestado',
      title: 'Declaração de comparecimento',
      daysOff: 0,
      content:
        'Declaro para os devidos fins que o(a) paciente acima identificado(a) compareceu a este consultório odontológico nesta data para atendimento clínico especializado.',
    },
  ];

  /* Dados do Firestore */
  readonly patients = toSignal(
    collectionData(query(collection(this.firestore, 'patients'), orderBy('name')), {
      idField: 'id',
    }) as Observable<Patient[]>,
    { initialValue: [] }
  );

  readonly dentists = toSignal(
    collectionData(
      query(collection(this.firestore, 'users'), where('active', '==', true), orderBy('name')),
      { idField: 'uid' }
    ) as Observable<ClinicUser[]>,
    { initialValue: [] }
  );

  readonly dentistList = computed(() =>
    this.dentists().filter((u: ClinicUser) => u.roles?.includes('dentist'))
  );

  readonly procedureCatalog = toSignal(
    collectionData(query(collection(this.firestore, 'procedureCatalog'), orderBy('name')), {
      idField: 'id',
    }) as Observable<ProcedureCatalogItem[]>,
    { initialValue: [] as ProcedureCatalogItem[] }
  );

  readonly filteredPatients = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    const dentistId = this.selectedDentistFilter();

    return this.patients().filter((p: Patient) => {
      const matchesDentist = dentistId === 'all' || p.primaryDentistId === dentistId;
      const matchesTerm =
        !term || p.name.toLowerCase().includes(term) || (p.phone ?? '').includes(term);
      return matchesDentist && matchesTerm;
    });
  });

  readonly activePatient = computed(() => {
    const id = this.activePatientId();
    if (!id) return null;
    return this.patients().find((p: Patient) => p.id === id) ?? null;
  });

  /* Subcoleções reativas do paciente selecionado */
  readonly patientDriveFiles = toSignal(
    toObservable(this.activePatientId).pipe(
      switchMap((id) => {
        if (!id) return of([]);
        const q = query(
          collection(this.firestore, `patients/${id}/driveFiles`),
          orderBy('uploadedAt', 'desc')
        );
        return collectionData(q, { idField: 'id' }) as Observable<PatientDriveFile[]>;
      })
    ),
    { initialValue: [] as PatientDriveFile[] }
  );

  readonly patientDocuments = toSignal(
    toObservable(this.activePatientId).pipe(
      switchMap((id) => {
        if (!id) return of([]);
        const q = query(
          collection(this.firestore, `patients/${id}/documents`),
          orderBy('issuedAt', 'desc')
        );
        return collectionData(q, { idField: 'id' })  as Observable<ClinicalDocument[]>;
      })
    ),
    { initialValue: [] as ClinicalDocument[] }
  );

  readonly patientAppointments = toSignal(
    toObservable(this.activePatientId).pipe(
      switchMap((id) => {
        if (!id) return of([]);
        const q = query(
          collection(this.firestore, 'appointments'),
          where('patientId', '==', id),
          orderBy('date', 'desc')
        );
        return collectionData(q, { idField: 'id' }) as Observable<Appointment[]>;
      })
    ),
    { initialValue: [] as Appointment[] }
  );

  readonly totalTreatmentsAmount = computed(() =>
    this.patientAppointments().reduce((acc: number, a: Appointment) => acc + (a.amount || 0), 0)
  );

  readonly recipesCount = computed(
    () => this.patientDocuments().filter((d: ClinicalDocument) => d.type === 'receita').length
  );

  readonly certificatesCount = computed(
    () => this.patientDocuments().filter((d: ClinicalDocument) => d.type === 'atestado').length
  );

  /* Formulários */
  readonly newPatientForm = this.fb.nonNullable.group({
    name: ['', Validators.required],
    phone: ['', Validators.required],
    birthDate: [''],
    cpf: [''],
    primaryDentistId: ['', Validators.required],
  });

  readonly uploadForm = this.fb.nonNullable.group({
    title: ['', Validators.required],
    category: ['radiografia' as PatientDriveFile['category']],
    description: [''],
  });

  readonly docForm = this.fb.nonNullable.group({
    type: ['receita' as 'receita' | 'atestado'],
    title: ['Receita pós-operatória', Validators.required],
    content: ['', Validators.required],
    cid: [''],
    daysOff: [1],
  });

openUploadModal(): void {
    this.selectedFileToUpload.set(null);
    this.uploadForm.reset({
      title: '',
      category: 'radiografia',
      description: '',
    });
    this.uploadModalOpen.set(true);
  }

  async submitDriveUpload(): Promise<void> {
    const patient = this.activePatient();
    const file = this.selectedFileToUpload();
    if (!patient || !file || this.uploadForm.invalid) return;

    this.uploadingDrive.set(true);
    try {
      const raw = this.uploadForm.getRawValue();
      await this.drive.uploadPatientFile(patient, file, {
        title: raw.title,
        category: raw.category,
        description: raw.description,
        uploadedBy: this.auth.firebaseUser()?.uid ?? '',
      });

      this.selectedFileToUpload.set(null);
      this.uploadForm.reset({ title: '', category: 'radiografia', description: '' });
      this.uploadModalOpen.set(false);
    } finally {
      this.uploadingDrive.set(false);
    }
  }

  openPatientRecord(patient: Patient): void {
    this.activePatientId.set(patient.id);
  }

  backToList(): void {
    this.activePatientId.set(null);
  }

  openNewPatientModal(): void {
    this.newPatientForm.reset({
      name: '',
      phone: '',
      birthDate: '',
      cpf: '',
      primaryDentistId: this.dentistList()[0]?.uid ?? '',
    });
    this.newPatientModalOpen.set(true);
  }

  async createPatient(): Promise<void> {
    if (this.newPatientForm.invalid) return;
    this.saving.set(true);

    try {
      const raw = this.newPatientForm.getRawValue();
      const dentist = this.dentistList().find((d: ClinicUser) => d.uid === raw.primaryDentistId);
      const digits = raw.phone.replace(/\D/g, '');
      const normalizedPhone = digits.startsWith('55') ? digits : `55${digits}`;

      const docRef = await addDoc(collection(this.firestore, 'patients'), {
        name: raw.name.trim(),
        phone: normalizedPhone,
        birthDate: raw.birthDate,
        cpf: raw.cpf,
        primaryDentistId: raw.primaryDentistId,
        primaryDentistName: dentist?.name ?? '',
        driveFilesCount: 0,
        totalSpent: 0,
        hasPendingPayment: false,
        createdAt: Timestamp.now(),
      });

      this.newPatientModalOpen.set(false);
      this.activePatientId.set(docRef.id);
    } finally {
      this.saving.set(false);
    }
  }

  onFileChosen(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    this.selectedFileToUpload.set(file);
    if (file && !this.uploadForm.controls.title.value) {
      this.uploadForm.patchValue({ title: file.name.replace(/\.[^/.]+$/, '') });
    }
  }

  openDocumentModal(type: 'receita' | 'atestado'): void {
    const defaultPreset = this.documentPresets.find((p) => p.type === type)!;
    this.docForm.reset({
      type,
      title: defaultPreset.title,
      content: defaultPreset.content,
      cid: '',
      daysOff: defaultPreset.daysOff ?? 1,
    });
    this.docModalOpen.set(true);
  }

  applyPreset(indexStr: string): void {
    const idx = Number(indexStr);
    const preset = this.documentPresets[idx];
    if (!preset) return;
    this.docForm.patchValue({
      type: preset.type,
      title: preset.title,
      content: preset.content,
      daysOff: preset.daysOff ?? 1,
    });
  }

  async issueAndDownloadDocument(): Promise<void> {
    const patient = this.activePatient();
    const user = this.auth.clinicUser();
    if (!patient || this.docForm.invalid) return;

    this.saving.set(true);
    try {
      const raw = this.docForm.getRawValue();
      const payload: Omit<ClinicalDocument, 'id' | 'issuedAt'> = {
        patientId: patient.id,
        patientName: patient.name,
        dentistId: user?.uid ?? this.auth.firebaseUser()?.uid ?? '',
        dentistName: user?.name ?? patient.primaryDentistName,
        dentistCro: user?.cro ?? '',
        type: raw.type,
        title: raw.title,
        content: raw.content,
        cid: raw.cid || undefined,
        daysOff: raw.type === 'atestado' ? Number(raw.daysOff) : undefined,
      };

      await addDoc(collection(this.firestore, `patients/${patient.id}/documents`), {
        ...payload,
        issuedAt: Timestamp.now(),
      });

      this.pdf.generateClinicalDocumentPdf(payload);
      this.docModalOpen.set(false);
    } finally {
      this.saving.set(false);
    }
  }

  reprintDocument(docItem: ClinicalDocument): void {
    const dateStr = docItem.issuedAt?.toDate
      ? docItem.issuedAt.toDate().toLocaleDateString('pt-BR')
      : undefined;
    this.pdf.generateClinicalDocumentPdf(docItem, dateStr);
  }

  async handleVoiceProcedureInRecord(draft: VoiceCommandDraft): Promise<void> {
    const patient = this.activePatient();
    if (!patient) return;
    this.voiceModalOpen.set(false);

    const dentist =
      this.dentistList().find((d: ClinicUser) =>
        d.name.toLowerCase().includes((draft.dentistName ?? '').toLowerCase())
      ) ?? this.dentistList()[0];

    const commissionRate = dentist?.commissionRate ?? 0;
    const amount = Number(draft.amount || 0);

    await addDoc(collection(this.firestore, 'appointments'), {
      date: draft.date,
      startTime: draft.startTime,
      endTime: draft.endTime,
      dentistId: dentist?.uid ?? patient.primaryDentistId,
      dentistName: dentist?.name ?? patient.primaryDentistName,
      patientId: patient.id,
      patientName: patient.name,
      patientPhone: patient.phone,
      procedureTitle: draft.procedureTitle,
      whatsappStatus: 'confirmed',
      amount,
      commissionRate,
      commissionAmount: Number(((amount * commissionRate) / 100).toFixed(2)),
      paymentStatus: 'pending',
      createdBy: this.auth.firebaseUser()?.uid ?? '',
      createdVia: 'voice',
      createdAt: Timestamp.now(),
    });
  }

  formatPhone(phone?: string): string {
    if (!phone) return 'Não informado';
    const local = phone.startsWith('55') ? phone.slice(2) : phone;
    if (local.length === 11) {
      return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
    }
    return local;
  }

  categoryLabel(cat: PatientDriveFile['category']): string {
    const map: Record<PatientDriveFile['category'], string> = {
      radiografia: 'DICOM / Raio-X',
      foto_clinica: 'Foto Clínica',
      scan_3d: 'Scan 3D',
      documento: 'Documento',
    };
    return map[cat];
  }

  todayIso(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  }
}