import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, errorMessage, type Fields } from './api';

type Field = {
  name: string;
  label: string;
  limit: number;
  required?: boolean;
  multiline?: boolean;
  hint?: string;
};

export const deckFields = [
  { name: 'name', label: 'Название', limit: 100, required: true, hint: 'Например, Английский язык' },
  { name: 'description', label: 'Описание', limit: 1000, multiline: true },
] as const;

export const cardFields = [
  { name: 'question', label: 'Вопрос', limit: 2000, required: true, multiline: true },
  { name: 'answer', label: 'Ответ', limit: 2000, required: true, multiline: true },
] as const;

export function prepareFields<Key extends string>(
  fields: readonly (Field & { name: Key })[],
  input: Record<Key, string>,
): { values: Record<Key, string>; errors: Fields } {
  const values = { ...input };
  const errors: Fields = {};

  for (const { name, limit, required } of fields) {
    const value = required ? input[name].replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '') : input[name];
    values[name] = value;
    if (required && !value) errors[name] = 'Заполните это поле.';
    else if (/\0|[\uD800-\uDFFF]/u.test(value)) errors[name] = 'Удалите недопустимые символы.';
    else if (Array.from(value).length > limit) errors[name] = `Допустимо не более ${limit} символов.`;
  }
  return { values, errors };
}

export function Modal({ title, children, onClose, busy = false }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby="dialog-title" onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <div className="dialog-header">
        <h2 id="dialog-title">{title}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Закрыть окно" disabled={busy}>×</button>
      </div>
      {children}
    </dialog>
  );
}

export function RecordForm<Key extends string>({ title, fields, initial, onSave, onClose }: {
  title: string;
  fields: readonly (Field & { name: Key })[];
  initial: Record<Key, string>;
  onSave: (values: Record<Key, string>) => Promise<void>;
  onClose: () => void;
}) {
  const [input, setInput] = useState(initial);
  const [errors, setErrors] = useState<Fields>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  function showErrors(fields: Fields, message = '') {
    setErrors(fields);
    setMessage(message);
    const first = Object.keys(fields)[0];
    if (first) {
      requestAnimationFrame(() => {
        const control = form.current?.elements.namedItem(first);
        if (control instanceof HTMLElement) control.focus();
      });
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const { values, errors } = prepareFields(fields, input);
    if (Object.keys(errors).length > 0) return showErrors(errors);

    setMessage('');
    setErrors({});
    setBusy(true);
    try {
      await onSave(values);
      onClose();
    } catch (error) {
      showErrors(error instanceof ApiError ? error.fields : {}, errorMessage(error));
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      <form ref={form} onSubmit={submit} noValidate aria-busy={busy}>
        {fields.map(({ name, label, required, multiline, hint }) => {
          const props = {
            id: name, name, required, disabled: busy, placeholder: hint, value: input[name],
            'aria-invalid': Boolean(errors[name]),
            'aria-describedby': errors[name] ? `${name}-error` : undefined,
            onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
              setInput((previous) => ({ ...previous, [name]: event.target.value }));
              setErrors((previous) => ({ ...previous, [name]: '' }));
            },
          };
          return (
            <div className="field" key={name}>
              <label htmlFor={name}>{label}{required ? null : <span> · необязательно</span>}</label>
              {multiline ? <textarea rows={3} {...props} /> : <input {...props} />}
              {errors[name] && <p id={`${name}-error`} className="field-error" role="alert">{errors[name]}</p>}
            </div>
          );
        })}
        {message && <p className="error-box" role="alert">{message}</p>}
        <div className="actions dialog-actions">
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>Отмена</button>
          <button type="submit" className="button primary" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmDelete({ name, type, onDelete, onClose }: {
  name: string; type: 'deck' | 'card'; onDelete: () => Promise<void>; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const deck = type === 'deck';

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onDelete();
      onClose();
    } catch (reason) {
      setError(errorMessage(reason));
      setBusy(false);
    }
  }

  return (
    <Modal title={deck ? 'Удалить набор?' : 'Удалить карточку?'} onClose={onClose} busy={busy}>
      <p className="delete-description">«{name}»</p>
      <p className="muted">{deck ? 'Карточки набора и их оценки будут удалены.' : 'Карточка и её оценки будут удалены.'}</p>
      {error && <p className="error-box" role="alert">{error}</p>}
      <div className="actions dialog-actions">
        <button type="button" className="button secondary" onClick={onClose} disabled={busy} autoFocus>Отмена</button>
        <button type="button" className="button danger" onClick={() => void confirm()} disabled={busy}>
          {busy ? 'Удаляем…' : 'Удалить'}
        </button>
      </div>
    </Modal>
  );
}
