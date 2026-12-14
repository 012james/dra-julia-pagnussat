import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Firestore, collection, collectionData, orderBy, query } from '@angular/fire/firestore';
import { Functions, httpsCallable } from '@angular/fire/functions';
import { toSignal } from '@angular/core/rxjs-interop';
import { ClinicUser, UserRole } from '../../models/clinic.models';
import { Observable } from 'rxjs';

@Component({
  selector: 'app-team',
  standalone: true,
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './team.component.html',
  styleUrl: './team.component.scss'
})
export class TeamComponent {
  private readonly firestore = inject(Firestore);
  private readonly functions = inject(Functions);
  private readonly fb = inject(FormBuilder);

  readonly filterTabs: Array<{ label: string; value: 'all' | UserRole }> = [
    { label: 'Todos', value: 'all' },
    { label: 'Administrador', value: 'admin' },
    { label: 'Dentista', value: 'dentist' },
    { label: 'Recepção', value: 'reception' },
  ];

  readonly selectedRole = signal<'all' | UserRole>('all');
  readonly searchTerm = signal('');
  readonly modalOpen = signal(false);
  readonly saving = signal(false);
  readonly editingUser = signal<ClinicUser | null>(null);
  readonly selectedFormRoles = signal<UserRole[]>(['dentist']);

    private readonly usersQuery = query(collection(this.firestore, 'users'), orderBy('name'));
    readonly users = toSignal(
        collectionData(this.usersQuery, { idField: 'uid' }) as Observable<ClinicUser[]>,
        { initialValue: [] }
    );

  readonly activeUsersCount = computed(() => this.users().filter((u: ClinicUser) => u.active).length);
  readonly dentistsCount = computed(() => this.users().filter((u: ClinicUser) => u.roles?.includes('dentist')).length);
  readonly adminsCount = computed(() => this.users().filter((u: ClinicUser) => u.roles?.includes('admin')).length);
  readonly receptionCount = computed(() => this.users().filter((u: ClinicUser) => u.roles?.includes('reception')).length);

  readonly averageCommission = computed(() => {
    const dentists = this.users().filter((u: ClinicUser) => u.roles?.includes('dentist'));
    if (!dentists.length) return 0;
    const sum = dentists.reduce((acc: number, d: ClinicUser) => acc + (d.commissionRate || 0), 0);
    return Math.round(sum / dentists.length);
  });

  readonly filteredUsers = computed(() => {
    const role = this.selectedRole();
    const term = this.searchTerm().trim().toLowerCase();

    return this.users().filter((u: ClinicUser) => {
      const matchesRole = role === 'all' || u.roles?.includes(role);
      const matchesTerm =
        !term ||
        u.name.toLowerCase().includes(term) ||
        u.email.toLowerCase().includes(term) ||
        (u.specialty ?? '').toLowerCase().includes(term);
      return matchesRole && matchesTerm;
    });
  });

  readonly form = this.fb.nonNullable.group({
    name: ['', Validators.required],
    email: ['', [Validators.required, Validators.email]],
    password: [''],
    specialty: [''],
    cro: [''],
    commissionRate: [50],
    active: [true],
  });

  openModal(user?: ClinicUser): void {
    this.editingUser.set(user ?? null);
    if (user) {
      this.selectedFormRoles.set([...user.roles]);
      this.form.patchValue({
        name: user.name,
        email: user.email,
        password: '',
        specialty: user.specialty ?? '',
        cro: user.cro ?? '',
        commissionRate: user.commissionRate ?? 50,
        active: user.active,
      });
    } else {
      this.selectedFormRoles.set(['dentist']);
      this.form.reset({ name: '', email: '', password: '', specialty: '', cro: '', commissionRate: 50, active: true });
    }
    this.modalOpen.set(true);
  }

  closeModal(): void {
    this.modalOpen.set(false);
  }

  hasFormRole(role: UserRole): boolean {
    return this.selectedFormRoles().includes(role);
  }

  toggleRole(role: UserRole): void {
    const current = this.selectedFormRoles();
    if (current.includes(role)) {
      if (current.length > 1) this.selectedFormRoles.set(current.filter((r) => r !== role));
    } else {
      this.selectedFormRoles.set([...current, role]);
    }
  }

  async saveUser(): Promise<void> {
    if (this.form.invalid) return;
    this.saving.set(true);

    try {
      const upsert = httpsCallable(this.functions, 'upsertClinicUser');
      const raw = this.form.getRawValue();
      await upsert({
        uid: this.editingUser()?.uid,
        ...raw,
        roles: this.selectedFormRoles(),
      });
      this.closeModal();
    } finally {
      this.saving.set(false);
    }
  }

  initials(name: string): string {
    return name.split(' ').slice(0, 2).map((n) => n[0]).join('').toUpperCase();
  }

  formatRoles(roles: UserRole[]): string {
    const map: Record<UserRole, string> = {
      admin: 'Administrador',
      dentist: 'Dentista',
      reception: 'Recepção',
    };
    return roles.map((r) => map[r]).join(' + ');
  }

  primaryRoleClass(roles: UserRole[]): string {
    if (roles.includes('admin')) return 'admin';
    if (roles.includes('reception')) return 'reception';
    return 'dentist';
  }
}