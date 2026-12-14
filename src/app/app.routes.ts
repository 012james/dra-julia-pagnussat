import { Routes } from '@angular/router';
import { authGuard, roleGuard } from './core/auth/role.guard';

export const routes: Routes = [
    {
        path: 'login',
        loadComponent: () => import('./core/auth/login/login.component').then((m) => m.LoginComponent),
    },
    {
        path: 'agenda',
        canActivate: [authGuard],
        loadComponent: () => import('./features/agenda/agenda.component').then((m) => m.AgendaComponent),
    },
    {
        path: 'pacientes',
        canActivate: [authGuard],
        loadComponent: () => import('./features/pacientes/pacientes.component').then((m) => m.PacientesComponent),
    },
    {
        path: 'financeiro',
        canActivate: [authGuard],
        loadComponent: () => import('./features/finance/finance.component').then((m) => m.FinanceComponent),
    },
    {
        path: 'equipe',
        canActivate: [authGuard, roleGuard(['admin'])],
        loadComponent: () => import('./features/team/team.component').then((m) => m.TeamComponent),
    },
    {
        path: 'configuracoes',
        canActivate: [authGuard, roleGuard(['admin'])],
        loadComponent: () => import('./features/settings/settings.component').then((m) => m.SettingsComponent),
    },
    {
        path: 'receitas',
        canActivate: [authGuard],
        loadComponent: () => import('./features/receitas/receitas.component').then((m) => m.ReceitasComponent),
    },
    { path: '', redirectTo: 'agenda', pathMatch: 'full' },
    { path: '**', redirectTo: 'agenda' },
];