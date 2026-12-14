import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

if (!getApps().length) {
  initializeApp();
}
const db = getFirestore();
const authAdmin = getAuth();

/* Promove automaticamente o 1º usuário Google da clínica a Admin + Dentista */
export const bootstrapFirstAdmin = onCall(
  { region: 'southamerica-east1' },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Não autenticado.');
    }

    const approvedAdmins = await db
      .collection('users')
      .where('roles', 'array-contains', 'admin')
      .limit(1)
      .get();

    if (!approvedAdmins.empty) {
      return { promoted: false };
    }

    const uid = request.auth.uid;
    const roles = ['admin', 'dentist'];

    await authAdmin.setCustomUserClaims(uid, { roles });
    await db.collection('users').doc(uid).set(
      {
        roles,
        commissionRate: 50,
        calendarScope: 'all',
        approvalStatus: 'approved',
        active: true,
      },
      { merge: true }
    );

    return { promoted: true };
  }
);

/* Aprovação e edição de usuários pelo Administrador */
export const upsertClinicUser = onCall(
  { region: 'southamerica-east1' },
  async (request) => {
    const callerRoles = (request.auth?.token?.roles as string[]) ?? [];
    if (!request.auth || !callerRoles.includes('admin')) {
      throw new HttpsError('permission-denied', 'Apenas administradores podem aprovar usuários.');
    }

    const data = request.data;
    if (!data.uid || !data.name || !data.roles?.length) {
      throw new HttpsError('invalid-argument', 'Dados incompletos para aprovação.');
    }

    const isApproved = Boolean(data.active);
    const roles = isApproved ? data.roles : [];
    const calendarScope =
      roles.includes('admin') || roles.includes('reception') ? 'all' : 'own';

    await authAdmin.setCustomUserClaims(data.uid, { roles });
    await db.collection('users').doc(data.uid).set(
      {
        uid: data.uid,
        name: data.name,
        email: data.email,
        roles,
        specialty: data.specialty ?? '',
        cro: data.cro ?? '',
        commissionRate: roles.includes('dentist') ? Number(data.commissionRate || 0) : 0,
        calendarScope,
        approvalStatus: isApproved ? 'approved' : 'blocked',
        active: isApproved,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return { uid: data.uid };
  }
);

export * from './app/shared/components/functions/whatsapp-voice';