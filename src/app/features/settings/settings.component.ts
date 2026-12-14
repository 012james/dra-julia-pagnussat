import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { CommonModule, CurrencyPipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  Firestore,
  addDoc,
  collection,
  collectionData,
  deleteDoc,
  doc,
  orderBy,
  query,
  updateDoc,
  writeBatch,
} from '@angular/fire/firestore';
import { toSignal } from '@angular/core/rxjs-interop';
import { ProcedureCatalogItem } from '../../models/clinic.models';
import { Observable } from 'rxjs/internal/Observable';

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
})
export class SettingsComponent {
  private readonly firestore = inject(Firestore);
  private readonly fb = inject(FormBuilder);

  readonly saving = signal(false);

  readonly catalog = toSignal(
    collectionData(query(collection(this.firestore, 'procedureCatalog'), orderBy('name')), {
      idField: 'id',
    }) as Observable<ProcedureCatalogItem[]>,
    { initialValue: [] }
  );

  readonly form = this.fb.nonNullable.group({
    name: ['', Validators.required],
    defaultPrice: [0, [Validators.required, Validators.min(0)]],
    defaultDurationMin: [60, [Validators.required, Validators.min(15)]],
  });

  async addProcedure(): Promise<void> {
    if (this.form.invalid) return;
    this.saving.set(true);

    try {
      const raw = this.form.getRawValue();
      await addDoc(collection(this.firestore, 'procedureCatalog'), {
        name: raw.name.trim(),
        defaultPrice: Number(raw.defaultPrice),
        defaultDurationMin: Number(raw.defaultDurationMin),
        active: true,
      });
      this.form.reset({ name: '', defaultPrice: 0, defaultDurationMin: 60 });
    } finally {
      this.saving.set(false);
    }
  }

  async toggleActive(item: ProcedureCatalogItem): Promise<void> {
    await updateDoc(doc(this.firestore, `procedureCatalog/${item.id}`), {
      active: !item.active,
    });
  }

  async removeProcedure(item: ProcedureCatalogItem): Promise<void> {
    await deleteDoc(doc(this.firestore, `procedureCatalog/${item.id}`));
  }

  async seedDefaultProcedures(): Promise<void> {
    this.saving.set(true);
    try {
      const defaults = [
        { name: 'Avaliação estética e profilaxia', defaultPrice: 380, defaultDurationMin: 60 },
        { name: 'Restauração em resina composta', defaultPrice: 350, defaultDurationMin: 60 },
        { name: 'Tratamento endodôntico (Canal)', defaultPrice: 1150, defaultDurationMin: 90 },
        { name: 'Retratamento de canal', defaultPrice: 1350, defaultDurationMin: 90 },
        { name: 'Cirurgia de implante unitário', defaultPrice: 2900, defaultDurationMin: 90 },
        { name: 'Prótese sobre implante', defaultPrice: 1800, defaultDurationMin: 60 },
        { name: 'Manutenção aparelho autoligado', defaultPrice: 320, defaultDurationMin: 45 },
        { name: 'Escaneamento + alinhadores', defaultPrice: 590, defaultDurationMin: 45 },
        { name: 'Clareamento dental em consultório', defaultPrice: 850, defaultDurationMin: 60 },
      ];

      const batch = writeBatch(this.firestore);
      const colRef = collection(this.firestore, 'procedureCatalog');

      for (const item of defaults) {
        const ref = doc(colRef);
        batch.set(ref, { ...item, active: true });
      }

      await batch.commit();
    } finally {
      this.saving.set(false);
    }
  }
}