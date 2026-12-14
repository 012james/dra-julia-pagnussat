import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { UserRole } from '../../models/clinic.models';

export const authGuard: CanActivateFn = async () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  await authService.waitUntilReady();
  return authService.isApproved() ? true : router.createUrlTree(['/login']);
};

export const roleGuard = (allowedRoles: UserRole[]): CanActivateFn => {
  return async () => {
    const authService = inject(AuthService);
    const router = inject(Router);

    await authService.waitUntilReady();
    if (!authService.isApproved()) return router.createUrlTree(['/login']);

    const hasAccess = allowedRoles.some((role) => authService.roles().includes(role));
    return hasAccess ? true : router.createUrlTree(['/agenda']);
  };
};