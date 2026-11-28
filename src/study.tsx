import { useEffect, useRef, useState } from 'react';
import { actionId, ApiError, errorMessage, type Api, type Card, type ReviewInput, type Statistics, type StudyMode } from './api';

export function StatisticsView({ statistics }: { statistics: Statistics }) {
  const { total, new_count, remembered_count, forgotten_count, review_count } = statistics;
  const ratio = total === 0 ? 0 : remembered_count / total;
  const percent = new Intl.NumberFormat('ru-RU', {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(ratio);

  return (
    <section className="statistics" aria-label="Статистика набора">
      <div className="stat-summary">
        <span>Запомнено</span>
        <strong>{percent}</strong>
      </div>
      <progress value={remembered_count} max={total || 1} aria-label="Доля запомненных карточек" />
      <dl className="stat-grid">
        <div><dt>Всего</dt><dd>{total}</dd></div>
        <div><dt>Новые</dt><dd>{new_count}</dd></div>
        <div><dt>Запомнены</dt><dd>{remembered_count}</dd></div>
        <div><dt>Не запомнены</dt><dd>{forgotten_count}</dd></div>
        <div><dt>Повторения</dt><dd>{review_count}</dd></div>
      </dl>
    </section>
  );
}

export type StudySession = { mode: StudyMode; cards: Card[] };

export function Study({ session, api, onExit, onRestart, onReview, onSaving, statistics }: {
  session: StudySession;
  api: Pick<Api, 'review'>;
  onExit: () => void;
  onRestart: (mode: StudyMode) => void;
  onReview: () => void;
  onSaving: (busy: boolean) => void;
  statistics: React.ReactNode;
}) {
  const [step, setStep] = useState(0);
  const [remembered, setRemembered] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [pending, setPending] = useState<ReviewInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const [conflict, setConflict] = useState(false);
  const focus = useRef<HTMLHeadingElement>(null);
  const revealButton = useRef<HTMLButtonElement>(null);
  const firstRating = useRef<HTMLButtonElement>(null);
  const activeReview = useRef(false);
  const { cards, mode } = session;
  const card = cards[step];

  useEffect(() => {
    (revealButton.current ?? focus.current)?.focus();
  }, [step]);

  useEffect(() => {
    if (revealed) firstRating.current?.focus();
  }, [revealed]);

  async function save(rating: ReviewInput) {
    if (!card || !revealed || activeReview.current || conflict) return;
    activeReview.current = true;
    setSaving(true);
    onSaving(true);
    setPending(rating);
    setFailure('');
    try {
      await api.review(card.id, rating);
      setRemembered((count) => count + Number(rating.remembered));
      setStep((index) => index + 1);
      setRevealed(false);
      setPending(null);
      onReview();
    } catch (error) {
      if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
        setConflict(true);
        setFailure('Карточка изменилась или была удалена. Обновите список для тренировки.');
      } else {
        setFailure(errorMessage(error));
      }
    } finally {
      activeReview.current = false;
      setSaving(false);
      onSaving(false);
    }
  }

  function rate(value: boolean) {
    if (pending || !card) return;
    void save({ request_id: actionId(), revision: card.revision, remembered: value });
  }

  if (!card) {
    return (
      <section className="study-view">
        <div className="study-result">
          <h2 ref={focus} tabIndex={-1}>Тренировка завершена</h2>
          <p>Подтверждено оценок · {step} из {cards.length}</p>
          <dl className="result-counts">
            <div><dt>Помню</dt><dd>{remembered}</dd></div>
            <div><dt>Не помню</dt><dd>{step - remembered}</dd></div>
          </dl>
          <div className="actions">
            <button type="button" className="button primary" onClick={() => onRestart('unlearned')}>
              Повторить незапомненные
            </button>
            <button type="button" className="button secondary" onClick={onExit}>К карточкам</button>
          </div>
        </div>
        {statistics}
      </section>
    );
  }
  return (
    <section className="study-view" aria-label="Тренировка">
      <div className="study-meta">
        <h2 ref={focus} tabIndex={-1}>Карточка {step + 1} из {cards.length}</h2>
        <button type="button" className="button subtle" onClick={onExit} disabled={saving}>Выйти из тренировки</button>
      </div>
      <progress value={step} max={cards.length} aria-label="Выполнено карточек" />
      <div className="study-card">
        <h3>Вопрос</h3>
        <p className="card-copy">{card.question}</p>
        {revealed && (
          <div className="study-answer">
            <h3>Ответ</h3>
            <p className="card-copy">{card.answer}</p>
          </div>
        )}
      </div>
      {revealed ? (
        <div className="actions">
          <button className="button primary" type="button" ref={firstRating} onClick={() => rate(true)} disabled={Boolean(pending)}>
            Помню
          </button>
          <button className="button secondary" type="button" onClick={() => rate(false)} disabled={Boolean(pending)}>
            Не помню
          </button>
        </div>
      ) : (
        <button ref={revealButton} className="button primary" type="button" onClick={() => setRevealed(true)}>Показать ответ</button>
      )}
      {saving && <p role="status">Сохраняем оценку…</p>}
      {failure && (
        <div className="error-box">
          <p role="alert">{failure}</p>
          {conflict
            ? <button type="button" className="button secondary" onClick={() => onRestart(mode)}>Обновить тренировку</button>
            : <button type="button" className="button secondary" onClick={() => pending && void save(pending)}>
              Повторить отправку
            </button>}
        </div>
      )}
    </section>
  );
}
