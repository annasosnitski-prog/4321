import { useState, useEffect, useCallback } from 'react';
import { Receipt, ReceiptFormData, BusinessSettings } from '../db/types';
import { dbGetAllReceipts, dbSaveReceipt, dbGetLastReceipt, dbSaveSettings, dbCommitReceipts } from '../db/db';

export function useReceipts() {
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [lastReceipt, setLastReceipt] = useState<Receipt | undefined>();
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [all, last] = await Promise.all([dbGetAllReceipts(), dbGetLastReceipt()]);
      setReceipts(all);
      setLastReceipt(last);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const issueReceipt = useCallback(
    async (form: ReceiptFormData, settings: BusinessSettings): Promise<Receipt> => {
      const receipt: Receipt = {
        id: crypto.randomUUID(),
        receiptNumber: settings.nextReceiptNumber,
        date: form.date,
        clientName: form.clientName.trim(),
        description: form.description.trim(),
        quantity: form.quantity,
        unitPrice: form.unitPrice,
        totalAmount: Math.round(form.quantity * form.unitPrice * 100) / 100,
        paymentMethod: form.paymentMethod,
        note: form.note.trim() || undefined,
        status: 'saved',
        docType: 'receipt',
        createdAt: new Date().toISOString(),
        year: parseInt(form.date.split('-')[0]),
      };

      await dbSaveReceipt(receipt);
      await dbSaveSettings({ ...settings, nextReceiptNumber: settings.nextReceiptNumber + 1 });
      await load();
      return receipt;
    },
    [load]
  );

  // Refund: never edit or delete an issued receipt (numbering must stay
  // sequential and gap-free). Instead issue a linked storno document with
  // a negative amount, and mark the original as cancelled.
  const stornoReceipt = useCallback(
    async (original: Receipt, settings: BusinessSettings, date: string): Promise<Receipt> => {
      if (original.docType === 'storno') {
        throw new Error('Нельзя оформить возврат на сторно-документ');
      }
      if (original.status === 'cancelled') {
        throw new Error('Кабала уже аннулирована');
      }

      const storno: Receipt = {
        id: crypto.randomUUID(),
        receiptNumber: settings.nextReceiptNumber,
        date,
        clientName: original.clientName,
        description: `Возврат по кабале №${original.receiptNumber}: ${original.description}`,
        quantity: original.quantity,
        unitPrice: -original.unitPrice,
        totalAmount: -original.totalAmount,
        paymentMethod: original.paymentMethod,
        note: original.note,
        status: 'saved',
        docType: 'storno',
        relatedReceiptId: original.id,
        relatedReceiptNumber: original.receiptNumber,
        createdAt: new Date().toISOString(),
        year: parseInt(date.split('-')[0]),
      };

      const cancelledOriginal: Receipt = {
        ...original,
        status: 'cancelled',
        relatedReceiptId: storno.id,
        relatedReceiptNumber: storno.receiptNumber,
      };

      await dbSaveReceipt(storno);
      await dbSaveReceipt(cancelledOriginal);
      await dbSaveSettings({ ...settings, nextReceiptNumber: settings.nextReceiptNumber + 1 });
      await load();
      return storno;
    },
    [load]
  );

  // Correction ("editing" an issued receipt): the issued document itself is
  // never modified. Instead, in one transaction we
  //   1) issue a storno for the original (next number) and mark it cancelled,
  //   2) issue a new receipt with the corrected data (number after that),
  //      linked back to the original.
  // Returns the new corrected receipt.
  const correctReceipt = useCallback(
    async (original: Receipt, form: ReceiptFormData, settings: BusinessSettings): Promise<Receipt> => {
      if (original.docType === 'storno') {
        throw new Error('Сторно-документ нельзя исправить');
      }
      if (original.status === 'cancelled') {
        throw new Error('Кабала уже аннулирована');
      }

      const now = new Date().toISOString();
      const year = parseInt(form.date.split('-')[0]);
      const stornoNumber = settings.nextReceiptNumber;
      const correctedNumber = stornoNumber + 1;
      const stornoId = crypto.randomUUID();
      const correctedId = crypto.randomUUID();

      const storno: Receipt = {
        id: stornoId,
        receiptNumber: stornoNumber,
        date: form.date,
        clientName: original.clientName,
        description: `Сторно для исправления кабалы №${original.receiptNumber}: ${original.description}`,
        quantity: original.quantity,
        unitPrice: -original.unitPrice,
        totalAmount: -original.totalAmount,
        paymentMethod: original.paymentMethod,
        note: original.note,
        status: 'saved',
        docType: 'storno',
        relatedReceiptId: original.id,
        relatedReceiptNumber: original.receiptNumber,
        createdAt: now,
        year,
      };

      const cancelledOriginal: Receipt = {
        ...original,
        status: 'cancelled',
        relatedReceiptId: stornoId,
        relatedReceiptNumber: stornoNumber,
      };

      const corrected: Receipt = {
        id: correctedId,
        receiptNumber: correctedNumber,
        date: form.date,
        clientName: form.clientName.trim(),
        description: form.description.trim(),
        quantity: form.quantity,
        unitPrice: form.unitPrice,
        totalAmount: Math.round(form.quantity * form.unitPrice * 100) / 100,
        paymentMethod: form.paymentMethod,
        note: form.note.trim() || undefined,
        status: 'saved',
        docType: 'receipt',
        correctsReceiptId: original.id,
        correctsReceiptNumber: original.receiptNumber,
        createdAt: now,
        year,
      };

      await dbCommitReceipts(
        [storno, cancelledOriginal, corrected],
        { ...settings, nextReceiptNumber: correctedNumber + 1 }
      );
      await load();
      return corrected;
    },
    [load]
  );

  return { receipts, lastReceipt, loading, issueReceipt, stornoReceipt, correctReceipt, reload: load };
}
