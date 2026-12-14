import { Injectable, NgZone, computed, inject, signal } from '@angular/core';
import {
  Auth,
  GoogleAuthProvider,
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from '@angular/fire/auth';
import {
  Firestore,
  Timestamp,
  Unsubscribe,
  doc,
  getDoc,
  onSnapshot,
  setDoc,
} from '@angular/fire/firestore';
import { Functions, httpsCallable } from '@angular/fire/functions';
import { Router } from '@angular/router';
import { ClinicUser, UserRole } from '../../models/clinic.models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly auth = inject(Auth);
  private readonly firestore = inject(Firestore);
  private readonly functions = inject(Functions);
  private readonly router = inject(Router);
  private readonly ngZone = inject(NgZone);

  private unsubscribeProfile?: Unsubscribe;
  private readyResolvers: Array<() => void> = [];

  readonly firebaseUser = signal<User | null>(null);
  readonly clinicUser = signal<ClinicUser | null>(null);
  readonly roles = signal<UserRole[]>([]);
  readonly loading = signal<boolean>(true);
  readonly authError = signal<string | null>(null);

  readonly isAuthenticated = computed(() => !!this.firebaseUser());
  readonly isApproved = computed(() => {
    const profile = this.clinicUser();
    return (
      !!profile &&
      profile.active === true &&
      profile.approvalStatus === 'approved' &&
      this.roles().length > 0
    );
  });
  readonly isPendingApproval = computed(() => {
    const profile = this.clinicUser();
    return (
      !!this.firebaseUser() &&
      (!profile || profile.approvalStatus === 'pending' || !profile.active)
    );
  });

  readonly isAdmin = computed(() => this.roles().includes('admin'));
  readonly isDentist = computed(() => this.roles().includes('dentist'));
  readonly isReception = computed(() => this.roles().includes('reception'));
  readonly canViewAllSchedules = computed(() => this.isAdmin() || this.isReception());

  constructor() {
    onAuthStateChanged(this.auth, (user) => {
      this.ngZone.run(() => {
        void this.handleUserSession(user);
      });
    });
  }

  waitUntilReady(): Promise<void> {
    if (!this.loading()) return Promise.resolve();
    return new Promise((resolve) => this.readyResolvers.push(resolve));
  }

  private markReady(): void {
    this.loading.set(false);
    const resolvers = this.readyResolvers.splice(0);
    for (const resolve of resolvers) resolve();
  }

  async loginWithGoogle(): Promise<void> {
    this.authError.set(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    const credential = await signInWithPopup(this.auth, provider);
    await this.ngZone.run(() => this.handleUserSession(credential.user));
  }

  async refreshApprovalStatus(): Promise<void> {
    const user = this.firebaseUser();
    if (!user) return;

    const snap = await getDoc(doc(this.firestore, `users/${user.uid}`));
    if (snap.exists()) {
      await this.applyProfileState(user, snap.data() as ClinicUser);
    }
  }

  async logout(): Promise<void> {
    this.unsubscribeProfile?.();
    this.authError.set(null);
    await signOut(this.auth);
    this.ngZone.run(async () => {
      this.firebaseUser.set(null);
      this.clinicUser.set(null);
      this.roles.set([]);
      this.markReady();
      await this.router.navigate(['/login']);
    });
  }

  private async handleUserSession(user: User | null): Promise<void> {
    this.unsubscribeProfile?.();
    this.firebaseUser.set(user);

    if (!user) {
      this.clinicUser.set(null);
      this.roles.set([]);
      this.markReady();
      return;
    }

    try {
      await this.ensureUserDocument(user);

      const userRef = doc(this.firestore, `users/${user.uid}`);
      this.unsubscribeProfile = onSnapshot(
        userRef,
        (snap) => {
          this.ngZone.run(() => {
            const profile = snap.exists() ? (snap.data() as ClinicUser) : null;
            void this.applyProfileState(user, profile);
          });
        },
        (err: any) => {
          this.ngZone.run(() => {
            this.authError.set(
              `Firestore bloqueou a leitura do perfil (${err?.code ?? 'permission-denied'}).`
            );
            this.markReady();
          });
        }
      );
    } catch (err: any) {
      this.authError.set(
        `Erro ao carregar perfil (${err?.code ?? 'permission-denied'}).`
      );
      this.markReady();
    }
  }

  private async applyProfileState(user: User, profile: ClinicUser | null): Promise<void> {
    this.clinicUser.set(profile);

    if (profile?.active && profile?.approvalStatus === 'approved') {
      let resolvedRoles: UserRole[] = profile.roles?.length ? [...profile.roles] : [];

      try {
        const tokenResult = await user.getIdTokenResult(true);
        const claimRoles = (tokenResult.claims['roles'] as UserRole[]) ?? [];
        if (claimRoles.length > 0) {
          resolvedRoles = claimRoles;
        }
      } catch {
        // Mantém os cargos salvos no documento do Firestore
      }

      if (resolvedRoles.length === 0) {
        this.authError.set(
          'Sua conta foi aprovada, mas nenhum cargo (admin, dentist ou reception) foi atribuído no Firestore.'
        );
        this.roles.set([]);
        this.markReady();
        return;
      }

      /* 1º atualiza cargos e libera loading; 2º navega (evita deadlock com o authGuard) */
      this.roles.set(resolvedRoles);
      this.markReady();

      if (this.router.url.startsWith('/login') || this.router.url === '/') {
        await this.router.navigate(['/agenda']);
      }
    } else {
      this.roles.set([]);
      this.markReady();
    }
  }

  private async ensureUserDocument(user: User): Promise<void> {
    const userRef = doc(this.firestore, `users/${user.uid}`);
    const snap = await getDoc(userRef);
    if (snap.exists()) return;

    await setDoc(userRef, {
      uid: user.uid,
      name: user.displayName || user.email?.split('@')[0] || 'Novo Usuário',
      email: user.email || '',
      photoUrl: user.photoURL || '',
      roles: [],
      specialty: '',
      cro: '',
      commissionRate: 0,
      calendarScope: 'own',
      approvalStatus: 'pending',
      active: false,
      createdAt: Timestamp.now(),
    });

    try {
      const bootstrapFn = httpsCallable(this.functions, 'bootstrapFirstAdmin');
      await bootstrapFn();
    } catch {
      // Se já existir admin ou a function não estiver publicada, permanece pendente
    }
  }
}