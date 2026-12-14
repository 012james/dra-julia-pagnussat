import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { ClinicLogoComponent } from '../clinic-logo/clinic-logo.component';
import { IconComponent } from '../icon/icon.component';


@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, ClinicLogoComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.scss'
})
export class SidebarComponent {
  readonly auth = inject(AuthService);
  readonly isSidebarCollapsed = signal<boolean>(
    typeof localStorage !== 'undefined' &&
      localStorage.getItem('clinic_sidebar_collapsed') === 'true'
  );

  toggleSidebar(): void {
    this.isSidebarCollapsed.update((collapsed) => {
      const next = !collapsed;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('clinic_sidebar_collapsed', String(next));
      }
      return next;
    });
  }

  initials(): string {
    const name = this.auth.clinicUser()?.name ?? 'JP';
    return name.split(' ').slice(0, 2).map((n) => n[0]).join('').toUpperCase();
  }

  roleLabel(): string {
    const r = this.auth.roles();
    if (r.includes('admin') && r.includes('dentist')) return 'Administrador + Dentista';
    if (r.includes('admin')) return 'Administrador';
    if (r.includes('dentist')) return 'Dentista';
    if (r.includes('reception')) return 'Recepção';
    return 'Acesso Clínico';
  }
}