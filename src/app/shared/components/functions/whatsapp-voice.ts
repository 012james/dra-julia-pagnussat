import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';

const geminiApiKey = defineSecret('GEMINI_API_KEY');

export const parseVoiceCommand = onCall(
  { region: 'southamerica-east1', secrets: [geminiApiKey] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Usuário não autenticado.');
    }

    const { transcript, referenceDate, dentists, procedures } = request.data ?? {};
    if (!transcript || typeof transcript !== 'string') {
      throw new HttpsError('invalid-argument', 'Transcrição ausente.');
    }

    const prompt = `
Você é o assistente de agendamento da clínica odontológica "Júlia Pagnussat Odontologia Especializada".
Converta a transcrição de voz em um JSON estrito para agendamento clínico.

Data de referência (hoje/selecionada): ${referenceDate}
Dentistas cadastrados: ${JSON.stringify(dentists ?? [])}
Catálogo de procedimentos (com preço e duração padrão em minutos): ${JSON.stringify(procedures ?? [])}

Regras:
- Converta expressões relativas ("hoje", "amanhã", "segunda", "próxima sexta") para data YYYY-MM-DD com base na data de referência.
- Se o procedimento bater com algum item do catálogo e o usuário não ditar o valor, use o defaultPrice do catálogo.
- Se o usuário não ditar o horário de término, some defaultDurationMin (ou 60 min) ao startTime.
- Escolha o dentistName mais próximo da lista de dentistas cadastrados (se não citado, use o primeiro da lista).

Transcrição: "${transcript}"

Retorne APENAS um JSON válido com as chaves:
{
  "rawTranscript": string,
  "intent": "create_appointment",
  "confidence": number,
  "patientName": string,
  "dentistName": string,
  "procedureTitle": string,
  "date": "YYYY-MM-DD",
  "startTime": "HH:mm",
  "endTime": "HH:mm",
  "amount": number
}
`.trim();

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiApiKey.value()}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.1,
          },
        }),
      }
    );

    if (!response.ok) {
      throw new HttpsError('internal', 'Falha na comunicação com o Gemini Flash.');
    }

    const payload: any = await response.json();
    const rawJson = payload?.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    const parsed = JSON.parse(rawJson);

    return {
      rawTranscript: transcript,
      intent: 'create_appointment',
      confidence: Number(parsed.confidence ?? 0.9),
      patientName: String(parsed.patientName ?? ''),
      dentistName: String(parsed.dentistName ?? ''),
      procedureTitle: String(parsed.procedureTitle ?? ''),
      date: String(parsed.date ?? referenceDate),
      startTime: String(parsed.startTime ?? '09:00'),
      endTime: String(parsed.endTime ?? '10:00'),
      amount: Number(parsed.amount ?? 0),
    };
  }
);