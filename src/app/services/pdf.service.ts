import { Injectable } from '@angular/core';
import { jsPDF } from 'jspdf';
import { ClinicalDocument } from '../models/clinic.models';

@Injectable({ providedIn: 'root' })
export class PdfService {
  generateClinicalDocumentPdf(docData: Omit<ClinicalDocument, 'id' | 'issuedAt'>, dateStr?: string): void {
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const margin = 22;
    const contentWidth = pageWidth - margin * 2;

    /* Cabeçalho Institucional */
    pdf.setFillColor(26, 83, 92); // #1A535C Deep Petrol Teal
    pdf.rect(margin, 18, 4, 16, 'F');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(16);
    pdf.setTextColor(24, 28, 29);
    pdf.text('Júlia Pagnussat', margin + 8, 24);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(10);
    pdf.setTextColor(78, 98, 101);
    pdf.text('ODONTOLOGIA ESPECIALIZADA', margin + 8, 30);

    pdf.setDrawColor(192, 200, 202);
    pdf.line(margin, 40, pageWidth - margin, 40);

    /* Título do Documento */
    const heading =
      docData.type === 'receita' ? 'RECEITUÁRIO ODONTOLÓGICO' : 'ATESTADO ODONTOLÓGICO';

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(14);
    pdf.setTextColor(26, 83, 92);
    pdf.text(heading, pageWidth / 2, 54, { align: 'center' });

    /* Dados do Paciente */
    const issuedDate = dateStr || new Date().toLocaleDateString('pt-BR');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(11);
    pdf.setTextColor(24, 28, 29);
    pdf.text(`Paciente: ${docData.patientName}`, margin, 68);
    pdf.text(`Data de emissão: ${issuedDate}`, pageWidth - margin, 68, { align: 'right' });

    /* Corpo da Prescrição ou Atestado */
    pdf.setFontSize(11.5);
    const lines = pdf.splitTextToSize(docData.content, contentWidth);
    pdf.text(lines, margin, 84, { lineHeightFactor: 1.5 });

    const bodyBottomY = 84 + lines.length * 7;

    if (docData.type === 'atestado' && docData.cid) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(10.5);
      pdf.text(`CID-10: ${docData.cid.toUpperCase()}`, margin, bodyBottomY + 12);
    }

    /* Bloco de Assinatura e CRO */
    const sigY = 235;
    pdf.setDrawColor(112, 121, 122);
    pdf.line(pageWidth / 2 - 42, sigY, pageWidth / 2 + 42, sigY);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(24, 28, 29);
    pdf.text(docData.dentistName, pageWidth / 2, sigY + 6, { align: 'center' });

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9.5);
    pdf.setTextColor(78, 98, 101);
    pdf.text(
      docData.dentistCro ? `Cirurgião(ã)-Dentista · ${docData.dentistCro}` : 'Cirurgião(ã)-Dentista',
      pageWidth / 2,
      sigY + 11,
      { align: 'center' }
    );

    /* Rodapé */
    pdf.setFontSize(8.5);
    pdf.setTextColor(112, 121, 122);
    pdf.text(
      'Documento gerado eletronicamente · Júlia Pagnussat Odontologia Especializada',
      pageWidth / 2,
      282,
      { align: 'center' }
    );

    const safeName = docData.patientName.toLowerCase().replace(/\s+/g, '_');
    pdf.save(`${docData.type}_${safeName}.pdf`);
  }
}