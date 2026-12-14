import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule, CurrencyPipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  Firestore,
  Timestamp,
  addDoc,
  collection,
  collectionData,
  doc,
  orderBy,
  query,
  updateDoc,
  where,
} from '@angular/fire/firestore';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import {
  Appointment,
  ClinicUser,
  Patient,
  PaymentMethod,
  ProcedureCatalogItem,
  VoiceCommandDraft,
} from '../../models/clinic.models';
import { VoiceModalComponent } from '../../shared/components/voice-modal/voice-modal.component';
import { Observable } from 'rxjs';
import { environment } from '../../../enviroments/environment';
import { DemoSeedService } from '../../services/demo-seed.service';
import { IconComponent } from '../../shared/components/icon/icon.component';

@Component({
  selector: 'app-agenda',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, CurrencyPipe, VoiceModalComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './agenda.component.html',
  styleUrl: './agenda.component.scss',
})
export class AgendaComponent {
  readonly auth = inject(AuthService);
  private readonly firestore = inject(Firestore);
  private readonly fb = inject(FormBuilder);

  readonly selectedDate = signal<string>(this.toLocalIsoDate(new Date()));
  readonly mobileSelectedDentistId = signal<string>('all');
  readonly voiceModalOpen = signal<boolean>(false);
  readonly formModalOpen = signal<boolean>(false);
  readonly editingAppointment = signal<Appointment | null>(null);
  readonly saving = signal<boolean>(false);

    readonly formattedDateLabel = computed(() => {
        const iso = this.selectedDate();
        const target = this.parseLocalIsoDate(iso);
        const today = new Date();
        const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
        const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);

        const dd = String(target.getDate()).padStart(2, '0');
        const mm = String(target.getMonth() + 1).padStart(2, '0');

        if (iso === this.toLocalIsoDate(today)) return `Hoje, ${dd}/${mm}`;
        if (iso === this.toLocalIsoDate(tomorrow)) return `Amanhã, ${dd}/${mm}`;
        if (iso === this.toLocalIsoDate(yesterday)) return `Ontem, ${dd}/${mm}`;

        const weekday = target
            .toLocaleDateString('pt-BR', { weekday: 'short' })
            .replace('.', '');
        return `${weekday.charAt(0).toUpperCase() + weekday.slice(1)}, ${dd}/${mm}`;
    });

  /* Coleções base */
  private readonly dentistsQuery = query(
    collection(this.firestore, 'users'),
    where('active', '==', true),
    orderBy('name')
  );
  readonly allUsers = toSignal(collectionData(this.dentistsQuery, { idField: 'uid' }) as Observable<ClinicUser[]>, {
    initialValue: [] as ClinicUser[],
  });

  readonly dentists = computed(() => {
    const list = this.allUsers().filter((u: ClinicUser) => u.roles?.includes('dentist'));
    if (this.auth.canViewAllSchedules()) return list;
    const myUid = this.auth.firebaseUser()?.uid;
    return list.filter((d: ClinicUser) => d.uid === myUid);
  });

  readonly patients = toSignal(
    collectionData(query(collection(this.firestore, 'patients'), orderBy('name')), {
      idField: 'id',
    }) as Observable<Patient[]>,
    { initialValue: [] as Patient[] }
  );

  readonly procedureCatalog = toSignal(
    collectionData(query(collection(this.firestore, 'procedureCatalog'), orderBy('name')), {
      idField: 'id',
    }) as Observable<ProcedureCatalogItem[]>,
    { initialValue: [] as ProcedureCatalogItem[] }
  );

  /* Consultas do dia selecionado (respeitando escopo Admin vs Dentista) */
  readonly appointments = toSignal(
    toObservable(
      computed(() => ({
        date: this.selectedDate(),
        canAll: this.auth.canViewAllSchedules(),
        uid: this.auth.firebaseUser()?.uid ?? '',
      }))
    ).pipe(
      switchMap(({ date, canAll, uid }) => {
        const baseRef = collection(this.firestore, 'appointments');
        const q = canAll
          ? query(baseRef, where('date', '==', date), orderBy('startTime'))
          : query(
              baseRef,
              where('date', '==', date),
              where('dentistId', '==', uid),
              orderBy('startTime')
            );
        return collectionData(q, { idField: 'id' }) as Observable<Appointment[]>;
      })
    ),
    { initialValue: [] as Appointment[] }
  );

  /* KPIs do topo */
  readonly totalAppointments = computed(() => this.appointments().length);
  readonly confirmedCount = computed(
    () => this.appointments().filter((a: Appointment) => a.whatsappStatus === 'confirmed').length
  );
  readonly awaitingCount = computed(
    () => this.appointments().filter((a: Appointment) => a.whatsappStatus !== 'confirmed').length
  );
  readonly totalForecast = computed(() =>
    this.appointments().reduce((acc: number, a: Appointment) => acc + (a.amount || 0), 0)
  );
  readonly totalPaid = computed(() =>
    this.appointments()
      .filter((a: Appointment) => a.paymentStatus === 'paid')
      .reduce((acc: number, a: Appointment) => acc + (a.amount || 0), 0)
  );

  readonly commissionRangeLabel = computed(() => {
    const rates = this.dentists().map((d: ClinicUser) => d.commissionRate || 0);
    if (!rates.length) return '0%';
    const min = Math.min(...rates);
    const max = Math.max(...rates);
    return min === max ? `${max}%` : `${min}% a ${max}%`;
  });

  readonly visibleDentistColumns = computed(() => {
    const mobileFilter = this.mobileSelectedDentistId();
    const list = this.dentists();
    if (mobileFilter === 'all') return list;
    return list.filter((d: ClinicUser) => d.uid === mobileFilter);
  });

  readonly formattedDateDesktop = computed(() => {
    const [y, m, d] = this.selectedDate().split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const weekday = dt.toLocaleDateString('pt-BR', { weekday: 'long' });
    const capitalized = weekday.charAt(0).toUpperCase() + weekday.slice(1);
    return `${capitalized}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
  });

  readonly formattedDateShort = computed(() => {
    const [, m, d] = this.selectedDate().split('-');
    return `${d}/${m}`;
  });

  readonly appointmentForm = this.fb.nonNullable.group({
    patientName: ['', Validators.required],
    patientPhone: ['', Validators.required],
    dentistId: ['', Validators.required],
    procedureTitle: ['', Validators.required],
    date: [this.todayIso(), Validators.required],
    startTime: ['09:00', Validators.required],
    endTime: ['10:00', Validators.required],
    amount: [0, [Validators.required, Validators.min(0)]],
    paymentStatus: ['pending' as 'pending' | 'paid'],
    paymentMethod: ['pix' as PaymentMethod],
    notes: [''],
  });

 changeDate(offset: number): void {
  const base = this.parseLocalIsoDate(this.selectedDate());
  base.setDate(base.getDate() + offset);
  this.selectedDate.set(this.toLocalIsoDate(base));
}

    openDatePicker(input: HTMLInputElement): void {
        try {
            if (typeof input.showPicker === 'function') {
                input.showPicker();
                return;
            }
        } catch {
            // Fallback para navegadores sem suporte a showPicker()
        }
        input.focus();
        input.click();
    }

    onDatePicked(isoDate: string): void {
        if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
            this.selectedDate.set(isoDate);
        }
    }

    private toLocalIsoDate(date: Date): string {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    private parseLocalIsoDate(iso: string): Date {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
        if (!match) return new Date();
        return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    }

  setToday(): void {
    this.selectedDate.set(this.todayIso());
  }

  appointmentsForDentist(dentistId: string): Appointment[] {
    return this.appointments().filter((a: Appointment) => a.dentistId === dentistId);
  }

  openNewModal(presetDentistId?: string): void {
    this.editingAppointment.set(null);
    const defaultDentist = presetDentistId || this.dentists()[0]?.uid || '';
    this.appointmentForm.reset({
      patientName: '',
      patientPhone: '',
      dentistId: defaultDentist,
      procedureTitle: '',
      date: this.selectedDate(),
      startTime: '09:00',
      endTime: '10:00',
      amount: 0,
      paymentStatus: 'pending',
      paymentMethod: 'pix',
      notes: '',
    });
    this.formModalOpen.set(true);
  }

  openEditModal(appt: Appointment): void {
    this.editingAppointment.set(appt);
    this.appointmentForm.patchValue({
      patientName: appt.patientName,
      patientPhone: appt.patientPhone,
      dentistId: appt.dentistId,
      procedureTitle: appt.procedureTitle,
      date: appt.date,
      startTime: appt.startTime,
      endTime: appt.endTime,
      amount: appt.amount,
      paymentStatus: appt.paymentStatus,
      paymentMethod: appt.paymentMethod ?? 'pix',
      notes: appt.notes ?? '',
    });
    this.formModalOpen.set(true);
  }

  onProcedureSelected(title: string): void {
    const match = this.procedureCatalog().find(
      (p: ProcedureCatalogItem) => p.name.toLowerCase() === title.toLowerCase()
    );
    if (match) {
      this.appointmentForm.patchValue({ amount: match.defaultPrice });
    }
  }

  onPatientSelected(name: string): void {
    const match = this.patients().find(
      (p: Patient) => p.name.toLowerCase() === name.toLowerCase()
    );
    if (match) {
      this.appointmentForm.patchValue({ patientPhone: match.phone });
    }
  }

  async saveManualAppointment(): Promise<void> {
    if (this.appointmentForm.invalid) return;
    this.saving.set(true);

    try {
      const raw = this.appointmentForm.getRawValue();
      const dentist = this.dentists().find((d: ClinicUser) => d.uid === raw.dentistId);
      const commissionRate = dentist?.commissionRate ?? 0;
      const amount = Number(raw.amount);
      const commissionAmount = Number(((amount * commissionRate) / 100).toFixed(2));
      const patientId = await this.ensurePatientRecord(
        raw.patientName,
        raw.patientPhone,
        raw.dentistId,
        dentist?.name ?? ''
      );

      const editing = this.editingAppointment();
      if (editing) {
        await updateDoc(doc(this.firestore, `appointments/${editing.id}`), {
          patientId,
          patientName: raw.patientName,
          patientPhone: this.normalizePhone(raw.patientPhone),
          dentistId: raw.dentistId,
          dentistName: dentist?.name ?? editing.dentistName,
          procedureTitle: raw.procedureTitle,
          date: raw.date,
          startTime: raw.startTime,
          endTime: raw.endTime,
          amount,
          commissionRate,
          commissionAmount,
          paymentStatus: raw.paymentStatus,
          ...(raw.paymentStatus === 'paid'
            ? { paymentMethod: raw.paymentMethod, paidAt: Timestamp.now() }
            : {}),
          notes: raw.notes,
        });
      } else {
        await addDoc(collection(this.firestore, 'appointments'), {
          date: raw.date,
          startTime: raw.startTime,
          endTime: raw.endTime,
          dentistId: raw.dentistId,
          dentistName: dentist?.name ?? '',
          patientId,
          patientName: raw.patientName,
          patientPhone: this.normalizePhone(raw.patientPhone),
          procedureTitle: raw.procedureTitle,
          notes: raw.notes,
          whatsappStatus: 'scheduled',
          amount,
          commissionRate,
          commissionAmount,
          paymentStatus: raw.paymentStatus,
          ...(raw.paymentStatus === 'paid'
            ? { paymentMethod: raw.paymentMethod, paidAt: Timestamp.now() }
            : {}),
          createdBy: this.auth.firebaseUser()?.uid ?? '',
          createdVia: 'manual',
          createdAt: Timestamp.now(),
        });
      }

      this.formModalOpen.set(false);
    } finally {
      this.saving.set(false);
    }
  }

  async handleVoiceConfirmed(draft: VoiceCommandDraft): Promise<void> {
    this.voiceModalOpen.set(false);
    const dentist =
      this.dentists().find((d: ClinicUser) =>
        d.name.toLowerCase().includes((draft.dentistName ?? '').toLowerCase())
      ) ?? this.dentists()[0];

    const existingPatient = this.patients().find((p: Patient) =>
      p.name.toLowerCase().includes(draft.patientName.toLowerCase())
    );

    const commissionRate = dentist?.commissionRate ?? 0;
    const amount = Number(draft.amount || 0);
    const commissionAmount = Number(((amount * commissionRate) / 100).toFixed(2));
    const patientId = await this.ensurePatientRecord(
      draft.patientName,
      existingPatient?.phone ?? '',
      dentist?.uid ?? '',
      dentist?.name ?? ''
    );

    await addDoc(collection(this.firestore, 'appointments'), {
      date: draft.date,
      startTime: draft.startTime,
      endTime: draft.endTime,
      dentistId: dentist?.uid ?? '',
      dentistName: dentist?.name ?? '',
      patientId,
      patientName: draft.patientName,
      patientPhone: existingPatient?.phone ?? '',
      procedureTitle: draft.procedureTitle,
      whatsappStatus: 'scheduled',
      amount,
      commissionRate,
      commissionAmount,
      paymentStatus: 'pending',
      createdBy: this.auth.firebaseUser()?.uid ?? '',
      createdVia: 'voice',
      createdAt: Timestamp.now(),
    });

    this.selectedDate.set(draft.date);
  }

  openWhatsappChat(appt: Appointment, event: Event): void {
    event.stopPropagation();
    const cleanPhone = this.normalizePhone(appt.patientPhone);
    if (!cleanPhone) return;
    const msg = encodeURIComponent(
      `Olá ${appt.patientName}, aqui é da clínica Júlia Pagnussat Odontologia Especializada. Confirmamos seu horário dia ${appt.date.split('-').reverse().join('/')} às ${appt.startTime} com ${appt.dentistName}.`
    );
    window.open(`https://wa.me/${cleanPhone}?text=${msg}`, '_blank');
  }

  whatsappLabel(status: Appointment['whatsappStatus']): string {
    const map: Record<Appointment['whatsappStatus'], string> = {
      confirmed: 'Confirmado',
      scheduled: 'Aguardando',
      sent: 'Enviado',
      reschedule_requested: 'Remarcar',
      failed: 'Falha envio',
    };
    return map[status] ?? 'Aguardando';
  }

  private async ensurePatientRecord(
    name: string,
    phone: string,
    dentistId: string,
    dentistName: string
  ): Promise<string> {
    const normalizedPhone = this.normalizePhone(phone);
    const existing = this.patients().find(
      (p: Patient) => p.name.trim().toLowerCase() === name.trim().toLowerCase()
    );
    if (existing) return existing.id;

    const created = await addDoc(collection(this.firestore, 'patients'), {
      name: name.trim(),
      phone: normalizedPhone,
      primaryDentistId: dentistId,
      primaryDentistName: dentistName,
      driveFilesCount: 0,
      totalSpent: 0,
      hasPendingPayment: true,
      createdAt: Timestamp.now(),
    });
    return created.id;
  }

  private normalizePhone(phone: string): string {
    const digits = (phone || '').replace(/\D/g, '');
    if (!digits) return '';
    return digits.startsWith('55') ? digits : `55${digits}`;
  }

  private todayIso(): string {
    return this.toIsoDate(new Date());
  }

  private toIsoDate(dt: Date): string {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

private readonly demoSeed = inject(DemoSeedService);
  readonly isProd = environment.production;
  readonly seedingDemo = signal<boolean>(false);

  async runDemoSeed(): Promise<void> {
    this.seedingDemo.set(true);
    try {
      await this.demoSeed.seedDemoData();
    } finally {
      this.seedingDemo.set(false);
    }
  }

  async resetDemoSeed(): Promise<void> {
    this.seedingDemo.set(true);
    try {
      await this.demoSeed.clearDemoData();
    } finally {
      this.seedingDemo.set(false);
    }
  }

  }