import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-clinic-logo',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      [attr.width]="size()"
      [attr.height]="size()"
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Logo Júlia Pagnussat Odontologia Especializada"
    >
      <!-- Contorno superior e raízes entrelaçadas formando o coração interno -->
      <path
        d="M65 20C74 14 89 15 97 26C106 38 103 61 95 81C89 96 81 104 73 103C65 102 58 92 48 81C39 71 34 61 38 51C42 42 54 42 60 51C66 42 78 42 82 51C86 60 80 71 67 82"
        stroke="currentColor"
        stroke-width="7.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M80 28C70 33 61 29 51 23C39 16 25 18 19 30C12 44 16 66 24 84C30 98 38 104 46 103C50 102 54 99 58 95"
        stroke="currentColor"
        stroke-width="7.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  `,
  styles: [`
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--color-primary);
    }
  `]
})
export class ClinicLogoComponent {
  readonly size = input<number>(36);
}