import { useState, useEffect, useCallback } from 'react';
import { Receipt, ReceiptFormData, BusinessSettings } from '../db/types';
import { dbGetAllReceipts, dbSaveReceipt, dbGetLastReceipt, dbSaveSettings, dbGetReceipt, dbDeleteReceiptAndCommit } from '../db/db';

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

  // Editing and deleting are allowed only for the most recent document
  // (highest number), so numbering stays sequential and gap-free.
  async function assertIsLast(r: Receipt): Promise<void> {
    const last = await dbGetLastReceipt();
    if (!last || last.id !== r.id) {
      throw new Error('Изменять и удалять можно только последнюю кабалу');
    }
  }

  // Plain edit: the receipt keeps its id and number.
  // - The last receipt: all fields (including date and amount) can change.
  // - Any earlier receipt: only fields that don't affect numbering, order
  //   or totals (client name, description, payment method, note).
  const editReceipt = useCallback(
    async (original: Receipt, form: ReceiptFormData): Promise<Receipt> => {
      if (original.docType === 'storno') {
        throw new Error('Сторно-документ нельзя редактировать');
      }
      const last = await dbGetLastReceipt();
      const isLast = last?.id === original.id;
      const edited: Receipt = !isLast
        ? {
            ...original,
            clientName: form.clientName.trim(),
            description: form.description.trim(),
            paymentMethod: form.paymentMethod,
            note: form.note.trim() || undefined,
          }
        : {
            ...original,
            date: form.date,
            clientName: form.clientName.trim(),
            description: form.description.trim(),
            quantity: form.quantity,
            unitPrice: form.unitPrice,
            totalAmount: Math.round(form.quantity * form.unitPrice * 100) / 100,
            paymentMethod: form.paymentMethod,
            note: form.note.trim() || undefined,
            year: parseInt(form.date.split('-')[0]),
          };
      await dbSaveReceipt(edited);
      await load();
      return edited;
    },
    [load]
  );

  // Delete the last document and free its number. If it is a storno, the
  // receipt it reversed becomes active again.
  const deleteReceipt = useCallback(
    async (r: Receipt, settings: BusinessSettings): Promise<void> => {
      await assertIsLast(r);
      const restore: Receipt[] = [];
      if (r.docType === 'storno' && r.relatedReceiptId) {
        const orig = await dbGetReceipt(r.relatedReceiptId);
        if (orig && orig.relatedReceiptId === r.id) {
          const { relatedReceiptId: _id, relatedReceiptNumber: _n, ...rest } = orig;
          restore.push({ ...rest, status: 'saved' });
        }
      }
      await dbDeleteReceiptAndCommit(r.id, restore, { ...settings, nextReceiptNumber: r.receiptNumber });
      await load();
    },
    [load]
  );

  return { receipts, lastReceipt, loading, issueReceipt, stornoReceipt, editReceipt, deleteReceipt, reload: load };
}
