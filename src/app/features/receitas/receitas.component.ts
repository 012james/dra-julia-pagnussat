import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  Firestore,
  Timestamp,
  addDoc,
  collection,
  collectionData,
  collectionGroup,
  orderBy,
  query,
} from '@angular/fire/firestore';
import { toSignal } from '@angular/core/rxjs-interop';
import { Observable } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { PdfService } from '../../services/pdf.service';
import { ClinicalDocument, Patient } from '../../models/clinic.models';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';

interface DocumentPreset {
  label: string;
  type: 'receita' | 'atestado';
  title: string;
  content: string;
  daysOff?: number;
}

@Component({
  selector: 'app-receitas',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './receitas.component.html',
  styleUrl: './receitas.component.scss',
})
export class ReceitasComponent {
  readonly auth = inject(AuthService);
  private readonly firestore = inject(Firestore);
  private readonly pdf = inject(PdfService);
  private readonly fb = inject(FormBuilder);

  readonly typeFilter = signal<'all' | 'receita' | 'atestado'>('all');
  readonly searchTerm = signal<string>('');
  readonly modalOpen = signal<boolean>(false);
  readonly saving = signal<boolean>(false);

  readonly presets: DocumentPreset[] = [
    {
      label: 'Receita Pós-Operatória (Implante / Cirurgia)',
      type: 'receita',
      title: 'Receita pós-operatória',
      content:
        'Uso Oral:\n\n1) Amoxicilina 500mg — 21 cápsulas\nTomar 01 cápsula de 8 em 8 horas durante 7 dias.\n\n2) Ibuprofeno 600mg — 12 comprimidos\nTomar 01 comprimido de 8 em 8 horas durante 4 dias.\n\n3) Dipirona Monoidratada 500mg — 10 comprimidos\nTomar 01 comprimido de 6 em 6 horas em caso de dor.\n\nUso Tópico:\n4) Digluconato de Clorexidina 0,12% — 01 frasco\nFazer bochecho suave com 15ml por 1 minuto, 2 vezes ao dia, durante 7 dias.',
    },
    {
      label: 'Receita Analgésica / Anti-inflamatória',
      type: 'receita',
      title: 'Receita analgésica',
      content:
        'Uso Oral:\n\n1) Nimesulida 100mg — 12 comprimidos\nTomar 01 comprimido de 12 em 12 horas durante 3 dias após as refeições.\n\n2) Paracetamol 750mg — 10 comprimidos\nTomar 01 comprimido de 8 em 8 horas se houver dor.',
    },
    {
      label: 'Atestado de Afastamento (1 dia)',
      type: 'atestado',
      title: 'Atestado odontológico (1 dia)',
      daysOff: 1,
      content:
        'Atesto para os devidos fins que o(a) paciente acima identificado(a) foi submetido(a) a procedimento odontológico especializado nesta data, necessitando de afastamento de suas atividades laborais/escolares por 01 (um) dia para repouso e recuperação.',
    },
    {
      label: 'Declaração de Comparecimento',
      type: 'atestado',
      title: 'Declaração de comparecimento',
      daysOff: 0,
      content:
        'Declaro para os devidos fins que o(a) paciente acima identificado(a) compareceu a este consultório odontológico nesta data para atendimento clínico especializado.',
    },
  ];

  /* Lista de pacientes para seleção no modal */
  readonly patients = toSignal(
    collectionData(query(collection(this.firestore, 'patients'), orderBy('name')), {
      idField: 'id',
    }) as Observable<Patient[]>,
    { initialValue: [] }
  );

  /* Busca todos os documentos emitidos em /patients/{id}/documents */
  private readonly rawDocuments = toSignal(
    collectionData(collectionGroup(this.firestore, 'documents'), {
      idField: 'id',
    }) as Observable<ClinicalDocument[]>,
    { initialValue: [] }
  );

  /* Ordena por data de emissão (mais recentes primeiro) sem exigir índice composto extra */
  readonly allDocuments = computed(() => {
    const list = [...this.rawDocuments()];
    return list.sort((a, b) => {
      const timeA = a.issuedAt?.toMillis ? a.issuedAt.toMillis() : 0;
      const timeB = b.issuedAt?.toMillis ? b.issuedAt.toMillis() : 0;
      return timeB - timeA;
    });
  });

  /* KPIs */
  readonly totalDocsCount = computed(() => this.allDocuments().length);
  readonly recipesCount = computed(
    () => this.allDocuments().filter((d) => d.type === 'receita').length
  );
  readonly certificatesCount = computed(
    () => this.allDocuments().filter((d) => d.type === 'atestado').length
  );
  readonly issuedTodayCount = computed(() => {
    const today = new Date().toLocaleDateString('pt-BR');
    return this.allDocuments().filter((d) => this.formatDate(d.issuedAt) === today).length;
  });

  /* Lista filtrada */
  readonly filteredDocuments = computed(() => {
    const filter = this.typeFilter();
    const term = this.searchTerm().trim().toLowerCase();

    return this.allDocuments().filter((docItem) => {
      const matchesType = filter === 'all' || docItem.type === filter;
      const matchesTerm =
        !term ||
        docItem.patientName.toLowerCase().includes(term) ||
        docItem.title.toLowerCase().includes(term) ||
        docItem.dentistName.toLowerCase().includes(term);
      return matchesType && matchesTerm;
    });
  });

  readonly form = this.fb.nonNullable.group({
    patientId: ['', Validators.required],
    type: ['receita' as 'receita' | 'atestado'],
    title: ['Receita pós-operatória', Validators.required],
    content: ['', Validators.required],
    cid: [''],
    daysOff: [1],
  });

  openNewModal(type: 'receita' | 'atestado'): void {
    const preset = this.presets.find((p) => p.type === type)!;
    this.form.reset({
      patientId: this.patients()[0]?.id ?? '',
      type,
      title: preset.title,
      content: preset.content,
      cid: '',
      daysOff: preset.daysOff ?? 1,
    });
    this.modalOpen.set(true);
  }

  applyPreset(indexStr: string): void {
    const preset = this.presets[Number(indexStr)];
    if (!preset) return;
    this.form.patchValue({
      type: preset.type,
      title: preset.title,
      content: preset.content,
      daysOff: preset.daysOff ?? 1,
    });
  }

  async issueDocument(): Promise<void> {
    if (this.form.invalid) return;
    const raw = this.form.getRawValue();
    const patient = this.patients().find((p) => p.id === raw.patientId);
    if (!patient) return;

    this.saving.set(true);
    try {
      const user = this.auth.clinicUser();
      const payload: Omit<ClinicalDocument, 'id' | 'issuedAt'> = {
        patientId: patient.id,
        patientName: patient.name,
        dentistId: user?.uid ?? this.auth.firebaseUser()?.uid ?? '',
        dentistName: user?.name ?? patient.primaryDentistName,
        dentistCro: user?.cro ?? '',
        type: raw.type,
        title: raw.title,
        content: raw.content,
        cid: raw.cid || undefined,
        daysOff: raw.type === 'atestado' ? Number(raw.daysOff) : undefined,
      };

      await addDoc(collection(this.firestore, `patients/${patient.id}/documents`), {
        ...payload,
        issuedAt: Timestamp.now(),
      });

      this.pdf.generateClinicalDocumentPdf(payload);
      this.modalOpen.set(false);
    } finally {
      this.saving.set(false);
    }
  }

  downloadPdf(docItem: ClinicalDocument): void {
    const dateStr = this.formatDate(docItem.issuedAt);
    this.pdf.generateClinicalDocumentPdf(docItem, dateStr !== '—' ? dateStr : undefined);
  }

  formatDate(ts?: Timestamp): string {
    if (!ts?.toDate) return '—';
    return ts.toDate().toLocaleDateString('pt-BR');
  }
}