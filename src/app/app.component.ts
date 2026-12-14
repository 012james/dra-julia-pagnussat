// src/app/app.component.ts
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth/auth.service';
import { SidebarComponent } from './shared/components/sidebar/sidebar.component';
import { FooterComponent } from './shared/components/footer/footer.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, SidebarComponent, FooterComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (auth.isApproved()) {
      <div class="app-shell">
        <app-sidebar />
        <main class="main-content">
          <router-outlet />
        </main>
        <app-footer />
      </div>
    } @else {
      <router-outlet />
    }
  `,
  styles: [`
    .app-shell {
      --sidebar-width: 240px;

      &:has(::ng-deep .sidebar.collapsed) {
        --sidebar-width: 74px;
      }

      @media (max-width: 1023px) {
        min-height: 100dvh;
        width: 100%;
        overflow-x: hidden;
      }
    }

    .main-content {
      margin-left: var(--sidebar-width);
      padding: 24px;
      min-width: 0;
      transition: margin-left 0.2s cubic-bezier(0.4, 0, 0.2, 1);

      @media (max-width: 1023px) {
        margin-left: 0;
        width: 100%;
        max-width: 100vw;
        box-sizing: border-box;
        overflow-x: hidden;
        padding: 14px 14px calc(84px + env(safe-area-inset-bottom));
      }
    }
  `]
})
export class AppComponent {
  readonly auth = inject(AuthService);
}