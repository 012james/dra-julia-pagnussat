import { Injectable, inject, signal } from '@angular/core';
import { Functions, httpsCallable } from '@angular/fire/functions';
import { ClinicUser, ProcedureCatalogItem, VoiceCommandDraft } from '../models/clinic.models';

@Injectable({ providedIn: 'root' })
export class VoiceService {
  private readonly functions = inject(Functions);
  private recognition: any = null;

  readonly isSupported = signal<boolean>(
    typeof window !== 'undefined' &&
      ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)
  );
  readonly isListening = signal<boolean>(false);
  readonly isProcessing = signal<boolean>(false);
  readonly transcript = signal<string>('');
  readonly error = signal<string | null>(null);

  startListening(): void {
    if (!this.isSupported()) {
      this.error.set('Seu navegador não suporta reconhecimento de voz. Use Chrome ou Edge.');
      return;
    }

    this.stopListening();
    this.error.set(null);
    this.transcript.set('');

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    this.recognition = new SpeechRecognition();
    this.recognition.lang = 'pt-BR';
    this.recognition.continuous = true;
    this.recognition.interimResults = true;

    this.recognition.onstart = () => this.isListening.set(true);

    this.recognition.onresult = (event: any) => {
      let fullText = '';
      for (let i = 0; i < event.results.length; i++) {
        fullText += event.results[i][0].transcript;
      }
      this.transcript.set(fullText.trim());
    };

    this.recognition.onerror = (event: any) => {
      this.isListening.set(false);
      if (event.error !== 'aborted') {
        this.error.set('Não foi possível captar o áudio. Verifique a permissão do microfone.');
      }
    };

    this.recognition.onend = () => this.isListening.set(false);

    this.recognition.start();
  }

  stopListening(): void {
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignora caso já esteja parado
      }
      this.recognition = null;
    }
    this.isListening.set(false);
  }

  async parseTranscript(
    rawTranscript: string,
    dentists: ClinicUser[],
    procedures: ProcedureCatalogItem[],
    referenceDate: string
  ): Promise<VoiceCommandDraft> {
    this.stopListening();
    this.isProcessing.set(true);
    this.error.set(null);

    try {
      const parseFn = httpsCallable<unknown, VoiceCommandDraft>(
        this.functions,
        'parseVoiceCommand'
      );

      const response = await parseFn({
        transcript: rawTranscript,
        referenceDate,
        dentists: dentists.map((d) => ({ uid: d.uid, name: d.name, specialty: d.specialty })),
        procedures: procedures.map((p) => ({
          id: p.id,
          name: p.name,
          defaultPrice: p.defaultPrice,
          defaultDurationMin: p.defaultDurationMin,
        })),
      });

      return response.data;
    } catch (err) {
      this.error.set('Falha ao interpretar o comando. Você pode preencher manualmente.');
      throw err;
    } finally {
      this.isProcessing.set(false);
    }
  }
}