import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { AuthService } from '../auth.service';
import { ClinicLogoComponent } from '../../../shared/components/clinic-logo/clinic-logo.component';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [ClinicLogoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
})
export class LoginComponent {
  readonly auth = inject(AuthService);

  readonly loadingGoogle = signal(false);
  readonly errorMsg = signal<string | null>(null);

  async signInGoogle(): Promise<void> {
    this.loadingGoogle.set(true);
    this.errorMsg.set(null);

    try {
      await this.auth.loginWithGoogle();
    } catch (err: any) {
      const code = err?.code ?? 'erro-desconhecido';
      if (code !== 'auth/popup-closed-by-user') {
        this.errorMsg.set(`Não foi possível autenticar (${code}). Tente novamente.`);
      }
    } finally {
      this.loadingGoogle.set(false);
    }
  }
}