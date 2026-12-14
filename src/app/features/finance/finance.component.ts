import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule, CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  Firestore,
  Timestamp,
  collection,
  collectionData,
  doc,
  getDocs,
  orderBy,
  query,
  updateDoc,
  where,
  writeBatch,
} from '@angular/fire/firestore';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { Appointment, ClinicUser, PaymentMethod } from '../../models/clinic.models';
import { Observable } from 'rxjs';
import { IconComponent } from '../../shared/components/icon/icon.component';

interface DentistFinancialSummary {
  dentist: ClinicUser;
  totalProduced: number;
  commissionForecast: number;
  commissionPaid: number;
}

@Component({
  selector: 'app-finance',
  standalone: true,
  imports: [CommonModule, CurrencyPipe, FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './finance.component.html',
  styleUrl: './finance.component.scss',
})
export class FinanceComponent {
  readonly auth = inject(AuthService);
  private readonly firestore = inject(Firestore);

  /* Mês selecionado no formato 'YYYY-MM' */
  readonly selectedMonth = signal<string>(this.currentMonthIso());
  readonly statusFilter = signal<'all' | 'pending' | 'paid'>('all');

  /* Modais */
  readonly settleTarget = signal<Appointment | null>(null);
  readonly selectedPaymentMethod = signal<PaymentMethod>('pix');
  readonly commissionModalOpen = signal<boolean>(false);
  readonly editableRates = signal<Record<string, number>>({});
  readonly processing = signal<boolean>(false);

  /* Lista de dentistas */
  readonly allUsers = toSignal(
    collectionData(
      query(collection(this.firestore, 'users'), where('active', '==', true), orderBy('name')),
      { idField: 'uid' }
    ) as Observable<ClinicUser[]>,
    { initialValue: [] }
  );

  readonly dentists = computed(() => {
    const list = this.allUsers().filter((u: ClinicUser) => u.roles?.includes('dentist'));
    if (this.auth.canViewAllSchedules()) return list;
    const myUid = this.auth.firebaseUser()?.uid;
    return list.filter((d: ClinicUser) => d.uid === myUid);
  });

  /* Consultas do mês selecionado */
  readonly monthAppointments = toSignal(
    toObservable(
      computed(() => ({
        month: this.selectedMonth(),
        canAll: this.auth.canViewAllSchedules(),
        uid: this.auth.firebaseUser()?.uid ?? '',
      }))
    ).pipe(
      switchMap(({ month, canAll, uid }) => {
        const startDate = `${month}-01`;
        const endDate = `${month}-31`;
        const baseRef = collection(this.firestore, 'appointments');

        const q = canAll
          ? query(
              baseRef,
              where('date', '>=', startDate),
              where('date', '<=', endDate),
              orderBy('date', 'desc')
            )
          : query(
              baseRef,
              where('dentistId', '==', uid),
              where('date', '>=', startDate),
              where('date', '<=', endDate),
              orderBy('date', 'desc')
            );

        return collectionData(q, { idField: 'id' }) as Observable<Appointment[]>;
      })
    ),
    { initialValue: [] as Appointment[] }
  );

  /* KPIs Financeiros */
  readonly totalProceduresAmount = computed(() =>
    this.monthAppointments().reduce((acc: number, a: Appointment) => acc + (a.amount || 0), 0)
  );

  readonly totalPaidAmount = computed(() =>
    this.monthAppointments()
      .filter((a: Appointment) => a.paymentStatus === 'paid')
      .reduce((acc: number, a: Appointment) => acc + (a.amount || 0), 0)
  );

  readonly totalPendingAmount = computed(() =>
    this.monthAppointments()
      .filter((a: Appointment) => a.paymentStatus === 'pending')
      .reduce((acc: number, a: Appointment) => acc + (a.amount || 0), 0)
  );

  readonly totalDentistsCommission = computed(() =>
    this.monthAppointments().reduce(
      (acc: number, a: Appointment) => acc + (a.commissionAmount || 0),
      0
    )
  );

  /* Resumo individual por dentista */
  readonly dentistSummaries = computed<DentistFinancialSummary[]>(() => {
    const appts = this.monthAppointments();
    return this.dentists().map((dentist: ClinicUser) => {
      const mine = appts.filter((a: Appointment) => a.dentistId === dentist.uid);
      const totalProduced = mine.reduce((acc: number, a: Appointment) => acc + (a.amount || 0), 0);
      const commissionForecast = mine.reduce(
        (acc: number, a: Appointment) => acc + (a.commissionAmount || 0),
        0
      );
      const commissionPaid = mine
        .filter((a: Appointment) => a.paymentStatus === 'paid')
        .reduce((acc: number, a: Appointment) => acc + (a.commissionAmount || 0), 0);

      return { dentist, totalProduced, commissionForecast, commissionPaid };
    });
  });

  /* Lista filtrada para quitação */
  readonly filteredAppointments = computed(() => {
    const filter = this.statusFilter();
    const list = this.monthAppointments();
    if (filter === 'all') return list;
    return list.filter((a: Appointment) => a.paymentStatus === filter);
  });

  readonly formattedMonthLabel = computed(() => {
    const [y, m] = this.selectedMonth().split('-').map(Number);
    const dt = new Date(y, m - 1, 1);
    const monthName = dt.toLocaleDateString('pt-BR', { month: 'long' });
    return `${monthName.charAt(0).toUpperCase() + monthName.slice(1)} ${y}`;
  });

  changeMonth(offset: number): void {
    const [y, m] = this.selectedMonth().split('-').map(Number);
    const dt = new Date(y, m - 1 + offset, 1);
    const ny = dt.getFullYear();
    const nm = String(dt.getMonth() + 1).padStart(2, '0');
    this.selectedMonth.set(`${ny}-${nm}`);
  }

  openSettleModal(appt: Appointment): void {
    this.settleTarget.set(appt);
    this.selectedPaymentMethod.set('pix');
  }

  async confirmSettlement(): Promise<void> {
    const target = this.settleTarget();
    if (!target) return;

    this.processing.set(true);
    try {
      await updateDoc(doc(this.firestore, `appointments/${target.id}`), {
        paymentStatus: 'paid',
        paymentMethod: this.selectedPaymentMethod(),
        paidAt: Timestamp.now(),
      });

      /* Verifica se o paciente ainda possui alguma pendência financeira */
      if (target.patientId) {
        const pendingSnap = await getDocs(
          query(
            collection(this.firestore, 'appointments'),
            where('patientId', '==', target.patientId),
            where('paymentStatus', '==', 'pending')
          )
        );
        await updateDoc(doc(this.firestore, `patients/${target.patientId}`), {
          hasPendingPayment: !pendingSnap.empty,
        });
      }

      this.settleTarget.set(null);
    } finally {
      this.processing.set(false);
    }
  }

  openCommissionModal(): void {
    const map: Record<string, number> = {};
    for (const d of this.dentists()) {
      map[d.uid] = d.commissionRate ?? 0;
    }
    this.editableRates.set(map);
    this.commissionModalOpen.set(true);
  }

  updateRateValue(uid: string, val: string): void {
    this.editableRates.update((curr) => ({ ...curr, [uid]: Number(val || 0) }));
  }

  async saveCommissionRates(): Promise<void> {
    this.processing.set(true);
    try {
      const batch = writeBatch(this.firestore);
      const rates = this.editableRates();

      for (const [uid, rate] of Object.entries(rates)) {
        batch.update(doc(this.firestore, `users/${uid}`), {
          commissionRate: Math.max(0, Math.min(100, Number(rate))),
        });
      }

      await batch.commit();
      this.commissionModalOpen.set(false);
    } finally {
      this.processing.set(false);
    }
  }

  async closeMonthlyPayout(): Promise<void> {
    const openPaid = this.monthAppointments().filter(
      (a: Appointment) => a.paymentStatus === 'paid' && !a.payoutClosed
    );
    if (!openPaid.length) return;

    this.processing.set(true);
    try {
      const batch = writeBatch(this.firestore);
      for (const appt of openPaid) {
        batch.update(doc(this.firestore, `appointments/${appt.id}`), {
          payoutClosed: true,
        });
      }
      await batch.commit();
    } finally {
      this.processing.set(false);
    }
  }

  paymentMethodLabel(method?: PaymentMethod): string {
    const map: Record<PaymentMethod, string> = {
      pix: 'PIX',
      credit_card: 'Crédito',
      debit_card: 'Débito',
      cash: 'Dinheiro',
      transfer: 'Transferência',
    };
    return method ? map[method] : 'Quitado';
  }

  private currentMonthIso(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
}