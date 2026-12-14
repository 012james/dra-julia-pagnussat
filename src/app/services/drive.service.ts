import { Injectable, inject, signal } from '@angular/core';
import {
  Firestore,
  Timestamp,
  addDoc,
  collection,
  doc,
  increment,
  updateDoc,
} from '@angular/fire/firestore';
import { Patient, PatientDriveFile } from '../models/clinic.models';

declare const google: any;

@Injectable({ providedIn: 'root' })
export class DriveService {
  private readonly firestore = inject(Firestore);

  // Substitua pelo Client ID OAuth 2.0 Web gerado no Google Cloud Console do projeto
  private readonly CLIENT_ID = 'SEU_GOOGLE_OAUTH_CLIENT_ID.apps.googleusercontent.com';
  private readonly SCOPES = 'https://www.googleapis.com/auth/drive.file';

  private accessToken: string | null = null;
  readonly uploading = signal<boolean>(false);

  private requestAccessToken(): Promise<string> {
    if (this.accessToken) return Promise.resolve(this.accessToken);

    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google?.accounts?.oauth2) {
        reject(new Error('SDK do Google Identity não carregado.'));
        return;
      }

      const tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: this.CLIENT_ID,
        scope: this.SCOPES,
        callback: (response: any) => {
          if (response.error) {
            reject(response);
            return;
          }
          this.accessToken = response.access_token;
          // Renova o token após 50 minutos
          setTimeout(() => (this.accessToken = null), 50 * 60 * 1000);
          resolve(response.access_token);
        },
      });

      tokenClient.requestAccessToken({ prompt: '' });
    });
  }

  private async findOrCreateFolder(
    token: string,
    folderName: string,
    parentId?: string
  ): Promise<string> {
    const parentQuery = parentId ? ` and '${parentId}' in parents` : '';
    const q = encodeURIComponent(
      `name = '${folderName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentQuery}`
    );

    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const searchData = await searchRes.json();

    if (searchData.files?.length > 0) {
      return searchData.files[0].id;
    }

    const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    });

    const created = await createRes.json();
    return created.id;
  }

  async ensurePatientFolder(patient: Patient): Promise<string> {
    const token = await this.requestAccessToken();
    if (patient.driveFolderId) return patient.driveFolderId;

    const clinicFolderId = await this.findOrCreateFolder(token, 'Clínica Júlia Pagnussat');
    const patientsRootId = await this.findOrCreateFolder(token, 'Pacientes', clinicFolderId);
    const patientFolderId = await this.findOrCreateFolder(token, patient.name, patientsRootId);

    await updateDoc(doc(this.firestore, `patients/${patient.id}`), {
      driveFolderId: patientFolderId,
    });

    return patientFolderId;
  }

  async uploadPatientFile(
    patient: Patient,
    file: File,
    metadata: {
      title: string;
      category: PatientDriveFile['category'];
      description?: string;
      uploadedBy: string;
    }
  ): Promise<void> {
    this.uploading.set(true);

    try {
      const token = await this.requestAccessToken();
      const folderId = await this.ensurePatientFolder(patient);

      const driveMetadata = {
        name: `${metadata.title} - ${file.name}`,
        parents: [folderId],
      };

      const form = new FormData();
      form.append(
        'metadata',
        new Blob([JSON.stringify(driveMetadata)], { type: 'application/json' })
      );
      form.append('file', file);

      const uploadRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,thumbnailLink,webViewLink',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        }
      );

      if (!uploadRes.ok) {
        throw new Error('Falha no envio para o Google Drive.');
      }

      const driveFile = await uploadRes.json();

      await addDoc(collection(this.firestore, `patients/${patient.id}/driveFiles`), {
        patientId: patient.id,
        driveFileId: driveFile.id,
        name: metadata.title || file.name,
        category: metadata.category,
        mimeType: driveFile.mimeType || file.type,
        description: metadata.description ?? '',
        thumbnailUrl: driveFile.thumbnailLink ?? '',
        webViewLink: driveFile.webViewLink,
        uploadedBy: metadata.uploadedBy,
        uploadedAt: Timestamp.now(),
      });

      await updateDoc(doc(this.firestore, `patients/${patient.id}`), {
        driveFilesCount: increment(1),
      });
    } finally {
      this.uploading.set(false);
    }
  }
}