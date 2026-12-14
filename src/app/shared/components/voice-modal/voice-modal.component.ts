import {
  ChangeDetectionStrategy,
  Component,
  NgZone,
  OnDestroy,
  OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { DomSanitizer, SafeUrl } from '@angular/platform-browser';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  ClinicUser,
  ProcedureCatalogItem,
  VoiceCommandDraft,
} from '../../../models/clinic.models';
import { environment } from '../../../../enviroments/environment';
import { IconComponent } from '../icon/icon.component';


@Component({
  selector: 'app-voice-modal',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './voice-modal.component.html',
  styleUrl: './voice-modal.component.scss',
})
export class VoiceModalComponent implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly ngZone = inject(NgZone);
  private readonly sanitizer = inject(DomSanitizer);

  readonly dentists = input<ClinicUser[]>([]);
  readonly procedures = input<ProcedureCatalogItem[]>([]);
  readonly defaultDate = input<string>(this.todayIso());
  readonly presetPatientName = input<string>('');

  readonly confirmed = output<VoiceCommandDraft>();
  readonly closed = output<void>();

  readonly isListening = signal<boolean>(false);
  readonly isRequestingMic = signal<boolean>(false);
  readonly isParsing = signal<boolean>(false);
  readonly step = signal<'capture' | 'review'>('capture');
  readonly transcript = signal<string>('');
  readonly audioBase64 = signal<string | null>(null);
  readonly audioMimeType = signal<string>('audio/webm');
  readonly audioPreviewUrl = signal<SafeUrl | null>(null);
  readonly recordingSeconds = signal<number>(0);
  readonly audioLevel = signal<number>(0);
  readonly audioDevices = signal<MediaDeviceInfo[]>([]);
  readonly selectedDeviceId = signal<string>(
    typeof localStorage !== 'undefined' ? localStorage.getItem('clinic_mic_id') || '' : ''
  );
  readonly errorMsg = signal<string | null>(null);

  readonly canInterpret = computed(
    () =>
      !this.isParsing() &&
      !this.isRequestingMic() &&
      (this.transcript().trim().length > 0 ||
        Boolean(this.audioBase64()) ||
        this.isListening())
  );

  readonly formattedDuration = computed(() => {
    const total = this.recordingSeconds();
    const min = String(Math.floor(total / 60)).padStart(2, '0');
    const sec = String(total % 60).padStart(2, '0');
    return `${min}:${sec}`;
  });

  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private audioChunks: Blob[] = [];
  private timerId: ReturnType<typeof setInterval> | null = null;
  private audioCtx: AudioContext | null = null;
  private levelAnimId: number | null = null;
  private rawObjectUrl: string | null = null;
  private stopPromise: Promise<void> | null = null;
  private lastConfidence = 0.95;

  readonly reviewForm = this.fb.nonNullable.group({
    patientName: ['', Validators.required],
    dentistName: ['', Validators.required],
    procedureTitle: ['', Validators.required],
    date: ['', Validators.required],
    startTime: ['09:00', Validators.required],
    endTime: ['10:00', Validators.required],
    amount: [0, [Validators.required, Validators.min(0)]],
  });

  ngOnInit(): void {
    void this.refreshAudioDevices();
  }

  ngOnDestroy(): void {
    void this.stopListening();
    this.clearAudioPreview();
  }

  async refreshAudioDevices(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      this.ngZone.run(() => {
        this.audioDevices.set(inputs);
        const saved = this.selectedDeviceId();
        if (saved && !inputs.some((d) => d.deviceId === saved)) {
          this.selectedDeviceId.set('');
        }
      });
    } catch {
      // Ignora se ainda não houver permissão
    }
  }

  onMicDeviceChange(deviceId: string): void {
    this.selectedDeviceId.set(deviceId);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('clinic_mic_id', deviceId);
    }
    if (this.isListening()) {
      void this.startListening();
    }
  }

  toggleListening(): void {
    if (this.isListening()) {
      void this.stopListening();
    } else {
      void this.startListening();
    }
  }

  async startListening(): Promise<void> {
    if (this.isRequestingMic()) return;
    this.errorMsg.set(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      this.errorMsg.set(
        'Acesso ao microfone indisponível neste endereço. Use localhost ou HTTPS.'
      );
      return;
    }

    await this.stopListening();
    this.clearAudioPreview();
    this.isRequestingMic.set(true);
    this.audioBase64.set(null);
    this.transcript.set('');
    this.recordingSeconds.set(0);

    try {
      const deviceId = this.selectedDeviceId();
      const audioConstraint: boolean | MediaTrackConstraints = deviceId
        ? { deviceId: { exact: deviceId } }
        : true;

      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint });
      this.mediaStream = stream;
      const chunks: Blob[] = [];
      this.audioChunks = chunks;

      await this.refreshAudioDevices();

      const activeTrack = stream.getAudioTracks()[0];
      const activeDeviceId = activeTrack?.getSettings()?.deviceId;
      if (activeDeviceId && !this.selectedDeviceId()) {
        this.selectedDeviceId.set(activeDeviceId);
      }

      this.startLevelMeter(stream);

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const supportedType =
        typeof MediaRecorder !== 'undefined'
          ? preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) ?? ''
          : '';

      const recorder = supportedType
        ? new MediaRecorder(stream, { mimeType: supportedType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      this.stopPromise = new Promise<void>((resolve) => {
        recorder.onstop = () => {
          const rawType = recorder.mimeType || supportedType || 'audio/webm';
          const cleanMime = rawType.split(';')[0] || 'audio/webm';
          const blob = new Blob(chunks, { type: cleanMime });
          this.releaseStream();

          if (blob.size === 0) {
            resolve();
            return;
          }

          const objectUrl = URL.createObjectURL(blob);
          this.rawObjectUrl = objectUrl;

          void this.blobToBase64(blob)
            .then((base64) => {
              this.ngZone.run(() => {
                this.audioMimeType.set(cleanMime);
                this.audioBase64.set(base64);
                this.audioPreviewUrl.set(
                  this.sanitizer.bypassSecurityTrustUrl(objectUrl)
                );
              });
            })
            .finally(() => resolve());
        };
      });

      this.mediaRecorder = recorder;
      recorder.start(250);

      this.ngZone.run(() => {
        this.isRequestingMic.set(false);
        this.isListening.set(true);
      });

      this.timerId = setInterval(() => {
        this.ngZone.run(() => {
          this.recordingSeconds.update((s) => s + 1);
        });
      }, 1000);
    } catch (err: any) {
      this.releaseStream();
      this.ngZone.run(() => {
        this.isRequestingMic.set(false);
        this.isListening.set(false);

        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          this.errorMsg.set(
            'Permissão do microfone negada. Libere o acesso no ícone ao lado da barra de endereço.'
          );
        } else if (err?.name === 'OverconstrainedError') {
          this.selectedDeviceId.set('');
          this.errorMsg.set(
            'O microfone salvo anteriormente não está conectado. Selecione outro dispositivo na lista.'
          );
        } else if (err?.name === 'NotFoundError') {
          this.errorMsg.set('Nenhum microfone encontrado neste dispositivo.');
        } else {
          this.errorMsg.set(
            `Não foi possível iniciar a gravação (${err?.name || 'erro de áudio'}).`
          );
        }
      });
    }
  }

  async stopListening(): Promise<void> {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }

    const pendingStop = this.stopPromise;

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        this.releaseStream();
      }
    } else {
      this.releaseStream();
    }

    this.mediaRecorder = null;
    this.isRequestingMic.set(false);
    this.isListening.set(false);

    if (pendingStop) {
      await pendingStop;
      this.stopPromise = null;
    }
  }

  async interpretCommand(): Promise<void> {
    if (this.isListening()) {
      await this.stopListening();
    }

    const text = this.transcript().trim();
    const audioData = this.audioBase64();
    if (!text && !audioData) return;

    const apiKey = (environment as { firebaseConfig?: { geminiApiKey?: string } }).firebaseConfig?.geminiApiKey?.trim();
    if (!apiKey) {
      this.errorMsg.set(
        'Configure geminiApiKey em src/environments/environment.ts ou preencha manualmente.'
      );
      this.openManualFallback();
      return;
    }

    this.isParsing.set(true);
    this.errorMsg.set(null);

    try {
      const referenceDate = this.defaultDate() || this.todayIso();
      const dentists = this.dentists().map((d) => ({
        name: d.name,
        specialty: d.specialty,
      }));
      const procedures = this.procedures()
        .filter((p) => p.active)
        .map((p) => ({
          name: p.name,
          defaultPrice: p.defaultPrice,
          defaultDurationMin: p.defaultDurationMin,
        }));

      const prompt = `Você é o assistente de agendamento da clínica odontológica "Júlia Pagnussat Odontologia Especializada".
Ouça o áudio (e/ou leia o texto complementar) e extraia os dados do agendamento em JSON estrito.
Data de referência (hoje/selecionada): ${referenceDate}
Dentistas cadastrados: ${JSON.stringify(dentists)}
Catálogo de procedimentos (preço e duração em min): ${JSON.stringify(procedures)}
${text ? `Texto complementar digitado: "${text}"` : ''}

Regras:
- Preencha "rawTranscript" com a transcrição exata em português do que foi falado no áudio (ou o texto complementar).
- Se o áudio estiver mudo ou sem fala inteligível, retorne "patientName": "" e "procedureTitle": "".
- Converta datas relativas ("hoje", "amanhã", "sexta") para YYYY-MM-DD com base na data de referência.
- Se o procedimento bater com algum item do catálogo e o valor não for falado, use defaultPrice.
- Se o término não for falado, some defaultDurationMin (ou 60 min) ao startTime.
- Escolha o dentistName mais próximo da lista (se não citado, use o primeiro).

Retorne APENAS JSON válido:
{"rawTranscript":"","patientName":"","dentistName":"","procedureTitle":"","date":"YYYY-MM-DD","startTime":"HH:mm","endTime":"HH:mm","amount":0,"confidence":0.95}`;

      const parts: Array<Record<string, unknown>> = [{ text: prompt }];
      if (audioData) {
        parts.push({
          inlineData: {
            mimeType: this.audioMimeType(),
            data: audioData,
          },
        });
      }

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.1,
            },
          }),
        }
      );

      if (!res.ok) {
        const errPayload = await res.json().catch(() => null);
        throw new Error(errPayload?.error?.message || `HTTP ${res.status}`);
      }

      const payload = await res.json();
      const rawText: string = payload?.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
      const draft = JSON.parse(cleaned) as Partial<VoiceCommandDraft>;

      if (draft.rawTranscript && !text) {
        this.transcript.set(draft.rawTranscript);
      }

      if (!draft.rawTranscript && !draft.patientName && !draft.procedureTitle && audioData) {
        this.errorMsg.set(
          'Nenhuma fala foi detectada no áudio gravado. Ouça o player abaixo e verifique o microfone selecionado.'
        );
        return;
      }

      const startTime = draft.startTime || '09:00';
      const endTime = draft.endTime || this.addMinutes(startTime, 60);
      this.lastConfidence = Number(draft.confidence ?? 0.95);

      this.reviewForm.reset({
        patientName: this.presetPatientName() || draft.patientName || '',
        dentistName: this.findBestDentistName(draft.dentistName),
        procedureTitle: draft.procedureTitle || '',
        date: draft.date || referenceDate,
        startTime,
        endTime,
        amount: Number(draft.amount ?? 0),
      });

      this.step.set('review');
    } catch (err: any) {
      console.error('Erro ao interpretar comando por voz:', err);
      this.errorMsg.set(
        `Erro Gemini: ${err?.message || 'falha de rede'}. Ajuste os campos abaixo.`
      );
      this.openManualFallback();
    } finally {
      this.isParsing.set(false);
    }
  }

  openManualFallback(): void {
    void this.stopListening();
    this.reviewForm.reset({
      patientName: this.presetPatientName() || '',
      dentistName: this.dentists()[0]?.name ?? '',
      procedureTitle: '',
      date: this.defaultDate() || this.todayIso(),
      startTime: '09:00',
      endTime: '10:00',
      amount: 0,
    });
    this.step.set('review');
  }

  onProcedureSelected(title: string): void {
    const found = this.procedures().find(
      (p) => p.name.toLowerCase() === title.trim().toLowerCase()
    );
    if (!found) return;

    const startTime = this.reviewForm.controls.startTime.value || '09:00';
    this.reviewForm.patchValue({
      amount: found.defaultPrice,
      endTime: this.addMinutes(startTime, found.defaultDurationMin || 60),
    });
  }

  backToCapture(): void {
    void this.stopListening();
    this.clearAudioPreview();
    this.audioBase64.set(null);
    this.transcript.set('');
    this.recordingSeconds.set(0);
    this.errorMsg.set(null);
    this.step.set('capture');
  }

  confirmDraft(): void {
    if (this.reviewForm.invalid) return;
    const raw = this.reviewForm.getRawValue();

    this.confirmed.emit({
      rawTranscript: this.transcript().trim() || raw.procedureTitle,
      intent: 'create_appointment',
      confidence: this.lastConfidence,
      patientName: raw.patientName.trim(),
      dentistName: raw.dentistName,
      procedureTitle: raw.procedureTitle.trim(),
      date: raw.date,
      startTime: raw.startTime,
      endTime: raw.endTime,
      amount: Number(raw.amount || 0),
    });
  }

  private startLevelMeter(stream: MediaStream): void {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      this.audioCtx = ctx;

      const tick = () => {
        analyser.getByteTimeDomainData(dataArray);
        let sumSquares = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const normalized = (dataArray[i] - 128) / 128;
          sumSquares += normalized * normalized;
        }
        const rms = Math.sqrt(sumSquares / dataArray.length);
        const pct = Math.min(100, Math.round(rms * 350));

        this.ngZone.run(() => this.audioLevel.set(pct));
        this.levelAnimId = requestAnimationFrame(tick);
      };

      this.levelAnimId = requestAnimationFrame(tick);
    } catch {
      // Ignora caso AudioContext não esteja disponível
    }
  }

  private releaseStream(): void {
    if (this.levelAnimId !== null) {
      cancelAnimationFrame(this.levelAnimId);
      this.levelAnimId = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.audioLevel.set(0);

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }
  }

  private clearAudioPreview(): void {
    if (this.rawObjectUrl) {
      URL.revokeObjectURL(this.rawObjectUrl);
      this.rawObjectUrl = null;
    }
    this.audioPreviewUrl.set(null);
  }

  private blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result || '');
        const base64 = result.includes(',') ? result.split(',')[1] : result;
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  private findBestDentistName(spokenName?: string): string {
    const list = this.dentists();
    if (!list.length) return spokenName ?? '';
    if (!spokenName) return list[0].name;

    const normalized = spokenName.toLowerCase().trim();
    const match = list.find(
      (d) =>
        d.name.toLowerCase().includes(normalized) ||
        normalized.includes(d.name.toLowerCase().split(' ')[0])
    );
    return match ? match.name : list[0].name;
  }

  private addMinutes(hhmm: string, minutes: number): string {
    const [h, m] = hhmm.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
    const total = h * 60 + m + minutes;
    const endH = Math.floor((total % 1440) / 60);
    const endM = total % 60;
    return `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
  }

  private todayIso(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  }
}