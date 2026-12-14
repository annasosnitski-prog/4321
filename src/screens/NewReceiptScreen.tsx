import { useState } from 'react';
import { ReceiptFormData, BusinessSettings, Receipt } from '../db/types';
import { todayStr, formatCurrency, PAYMENT_OPTIONS } from '../utils/formatting';
import { validateReceiptForm } from '../utils/validation';
import { printReceipt } from '../utils/pdfPrint';

interface Props {
  settings: BusinessSettings;
  lastReceipt: Receipt | undefined;
  onIssue: (form: ReceiptFormData) => Promise<Receipt>;
  onBack: () => void;
  onViewAfterIssue: (id: string) => void;
  // When set, the screen works in correction mode: the form is prefilled
  // from this issued receipt, and submitting issues a storno for it plus a
  // new corrected receipt (see useReceipts.correctReceipt).
  original?: Receipt;
}

export function NewReceiptScreen({ settings, lastReceipt, onIssue, onBack, onViewAfterIssue, original }: Props) {
  const isCorrection = !!original;
  const today = todayStr();
  const minDate = lastReceipt ? lastReceipt.date : undefined;

  const [form, setForm] = useState<ReceiptFormData>(
    original
      ? {
          date: today,
          clientName: original.clientName,
          description: original.description,
          quantity: original.quantity,
          unitPrice: original.unitPrice,
          paymentMethod: original.paymentMethod,
          note: original.note ?? '',
        }
      : {
          date: today,
          clientName: '',
          description: '',
          quantity: 1,
          unitPrice: 0,
          paymentMethod: 'cash',
          note: '',
        }
  );

  // In correction mode the storno takes the next number, the corrected
  // receipt the one after it.
  const newNumber = isCorrection ? settings.nextReceiptNumber + 1 : settings.nextReceiptNumber;

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [issuing, setIssuing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const totalAmount = Math.round(form.quantity * form.unitPrice * 100) / 100;

  function set<K extends keyof ReceiptFormData>(key: K, value: ReceiptFormData[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => { const n = { ...e }; delete n[key]; return n; });
  }

  function handleSubmitClick() {
    const errs = validateReceiptForm(
      form.date,
      form.clientName,
      form.description,
      form.unitPrice,
      lastReceipt?.date ?? null
    );
    if (Object.keys(errs).length) {
      setErrors(errs);
      // scroll to first error
      const firstKey = Object.keys(errs)[0];
      document.getElementById(`field-${firstKey}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setConfirmOpen(true);
  }

  async function handleConfirm() {
    setIssuing(true);
    try {
      const receipt = await onIssue(form);
      setConfirmOpen(false);
      // Ask if user wants to print immediately
      onViewAfterIssue(receipt.id);
    } catch (e) {
      alert('Ошибка при сохранении: ' + (e as Error).message);
    } finally {
      setIssuing(false);
    }
  }

  return (
    <div className="screen screen-form">
      <div className="form-header">
        <button className="back-btn" onClick={onBack}>‹ Назад</button>
        <div className="form-title">
          {original ? `Исправление кабалы #${original.receiptNumber}` : `Кабала #${newNumber}`}
        </div>
      </div>

      {original && (
        <div className="correction-hint">
          Выпущенную кабалу нельзя изменить напрямую. При сохранении кабала #{original.receiptNumber} будет
          аннулирована сторно #{settings.nextReceiptNumber}, и выпущена новая кабала #{newNumber} с исправленными данными.
        </div>
      )}

      <div className="form-body">
        {/* Date */}
        <div className="field-group" id="field-date">
          <label className="field-label">Дата</label>
          <input
            className={`field-input ${errors.date ? 'field-error' : ''}`}
            type="date"
            value={form.date}
            min={minDate}
            max={today}
            onChange={(e) => set('date', e.target.value)}
          />
          {errors.date && <div className="error-msg">{errors.date}</div>}
        </div>

        {/* Client */}
        <div className="field-group" id="field-clientName">
          <label className="field-label">Клиент</label>
          <input
            className={`field-input ${errors.clientName ? 'field-error' : ''}`}
            type="text"
            placeholder="Имя клиента"
            value={form.clientName}
            onChange={(e) => set('clientName', e.target.value)}
            autoComplete="off"
          />
          {errors.clientName && <div className="error-msg">{errors.clientName}</div>}
        </div>

        {/* Description */}
        <div className="field-group" id="field-description">
          <label className="field-label">Описание услуги</label>
          <textarea
            className={`field-input field-textarea ${errors.description ? 'field-error' : ''}`}
            placeholder="Tattoo session / Тату / שירות..."
            value={form.description}
            rows={2}
            onChange={(e) => set('description', e.target.value)}
          />
          {errors.description && <div className="error-msg">{errors.description}</div>}
        </div>

        {/* Qty + Price */}
        <div className="field-row-2">
          <div className="field-group" id="field-quantity">
            <label className="field-label">Кол-во</label>
            <input
              className="field-input"
              type="number"
              min="1"
              step="1"
              value={form.quantity}
              onChange={(e) => set('quantity', Math.max(1, parseFloat(e.target.value) || 1))}
              inputMode="decimal"
            />
          </div>
          <div className="field-group" id="field-unitPrice">
            <label className="field-label">Цена (₪)</label>
            <input
              className={`field-input ${errors.unitPrice ? 'field-error' : ''}`}
              type="number"
              min="0"
              step="0.01"
              placeholder="0"
              value={form.unitPrice || ''}
              onChange={(e) => set('unitPrice', parseFloat(e.target.value) || 0)}
              inputMode="decimal"
            />
            {errors.unitPrice && <div className="error-msg">{errors.unitPrice}</div>}
          </div>
        </div>

        {/* Total */}
        <div className="total-preview">
          <span className="total-label">Итого</span>
          <span className="total-value">{formatCurrency(totalAmount)}</span>
        </div>

        {/* Payment method */}
        <div className="field-group">
          <label className="field-label">Способ оплаты</label>
          <select
            className="field-input field-select"
            value={form.paymentMethod}
            onChange={(e) => set('paymentMethod', e.target.value as ReceiptFormData['paymentMethod'])}
          >
            {PAYMENT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>

        {/* Note */}
        <div className="field-group">
          <label className="field-label">Примечание <span className="field-optional">(необязательно)</span></label>
          <input
            className="field-input"
            type="text"
            placeholder="..."
            value={form.note}
            onChange={(e) => set('note', e.target.value)}
          />
        </div>

        {/* Submit */}
        <button className="btn-issue" onClick={handleSubmitClick} disabled={issuing}>
          {isCorrection ? 'Выпустить исправление' : 'Выпустить кабалу'}
        </button>
      </div>

      {/* Confirm dialog */}
      {confirmOpen && (
        <div className="modal-overlay" onClick={() => setConfirmOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">
              {original ? `Исправить кабалу #${original.receiptNumber}?` : `Выпустить кабалу #${newNumber}?`}
            </div>
            <div className="modal-body">
              <div className="modal-row"><span>Клиент</span><strong>{form.clientName}</strong></div>
              <div className="modal-row"><span>Сумма</span><strong>{formatCurrency(totalAmount)}</strong></div>
              <div className="modal-row"><span>Дата</span><strong>{form.date.split('-').reverse().join('.')}</strong></div>
            </div>
            <div className="modal-note">
              {original
                ? `Будут выпущены сторно #${settings.nextReceiptNumber} на ${formatCurrency(-original.totalAmount)} и новая кабала #${newNumber}. Исходная кабала останется в истории с пометкой «Аннулирована».`
                : 'После выпуска номер и дату нельзя изменить'}
            </div>
            <div className="modal-actions">
              <button className="modal-cancel" onClick={() => setConfirmOpen(false)}>Отмена</button>
              <button className="modal-confirm" onClick={handleConfirm} disabled={issuing}>
                {issuing ? 'Сохранение...' : isCorrection ? 'Исправить' : 'Выпустить'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
