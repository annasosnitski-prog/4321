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
  // When set, the screen works in edit mode: the form is prefilled from
  // this receipt and saving updates it in place, keeping its number
  // (see useReceipts.editReceipt). In that mode lastReceipt is the receipt
  // before it, which bounds the earliest allowed date.
  original?: Receipt;
  // Edit mode for a receipt that is not the last one: only client name,
  // description, payment method and note can change.
  limited?: boolean;
}

export function NewReceiptScreen({ settings, lastReceipt, onIssue, onBack, onViewAfterIssue, original, limited = false }: Props) {
  const isEdit = !!original;
  const today = todayStr();
  const minDate = lastReceipt ? lastReceipt.date : undefined;

  const [form, setForm] = useState<ReceiptFormData>(
    original
      ? {
          date: original.date,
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

  const newNumber = original ? original.receiptNumber : settings.nextReceiptNumber;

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
      limited ? null : lastReceipt?.date ?? null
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
          {original ? `Редактирование кабалы #${newNumber}` : `Кабала #${newNumber}`}
        </div>
      </div>


      <div className="form-body">
        {limited && (
          <div className="edit-limited-hint">
            Это не последняя кабала: можно исправить клиента, описание, способ оплаты и примечание.
            Дата и сумма не меняются, номер и итоги остаются прежними.
          </div>
        )}

        {/* Date */}
        <div className="field-group" id="field-date">
          <label className="field-label">Дата</label>
          <input
            className={`field-input ${errors.date ? 'field-error' : ''}`}
            type="date"
            value={form.date}
            min={minDate}
            max={today}
            disabled={limited}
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
              disabled={limited}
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
              disabled={limited}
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
          {isEdit ? 'Сохранить изменения' : 'Выпустить кабалу'}
        </button>
      </div>

      {/* Confirm dialog */}
      {confirmOpen && (
        <div className="modal-overlay" onClick={() => setConfirmOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">
              {original ? `Сохранить изменения кабалы #${newNumber}?` : `Выпустить кабалу #${newNumber}?`}
            </div>
            <div className="modal-body">
              <div className="modal-row"><span>Клиент</span><strong>{form.clientName}</strong></div>
              <div className="modal-row"><span>Сумма</span><strong>{formatCurrency(totalAmount)}</strong></div>
              <div className="modal-row"><span>Дата</span><strong>{form.date.split('-').reverse().join('.')}</strong></div>
            </div>
            <div className="modal-note">
              {original
                ? 'Номер кабалы останется прежним'
                : 'Исправить или удалить можно только последнюю кабалу'}
            </div>
            <div className="modal-actions">
              <button className="modal-cancel" onClick={() => setConfirmOpen(false)}>Отмена</button>
              <button className="modal-confirm" onClick={handleConfirm} disabled={issuing}>
                {issuing ? 'Сохранение...' : isEdit ? 'Сохранить' : 'Выпустить'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
