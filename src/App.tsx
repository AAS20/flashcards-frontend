import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  errorMessage, localServerUrl, makeApi, savedServer, saveServer, serverUrl,
  type Api, type Card, type Deck, type StudyMode,
} from './api';
import { cardFields, ConfirmDelete, deckFields, Modal, RecordForm } from './forms';
import { StatisticsView, Study, type StudySession } from './study';

function Mark() {
  return <span className="brand-mark" aria-hidden="true"><i /><i /></span>;
}

function Retry({ message, action }: { message: string; action: () => void }) {
  return (
    <div className="error-box">
      <p role="alert">{message}</p>
      <button type="button" className="button secondary" onClick={action}>Повторить</button>
    </div>
  );
}

function useResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [generation, setGeneration] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void load(controller.signal).then(
      (value) => { if (!controller.signal.aborted) setData(value); },
      (reason: unknown) => { if (!controller.signal.aborted) setError(errorMessage(reason)); },
    ).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [load, generation]);

  function reload() {
    setLoading(true);
    setGeneration((value) => value + 1);
  }

  return { data, setData, error, loading, reload };
}

function ConnectionForm({ initial, onConnect, onCancel, automatic = false }: {
  initial: string; onConnect: (origin: string) => void; onCancel?: () => void; automatic?: boolean;
}) {
  const [address, setAddress] = useState(initial);
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const [connecting, setConnecting] = useState(automatic && Boolean(initial));
  const input = useRef<HTMLInputElement>(null);
  const connection = useRef<AbortController | null>(null);

  const connect = useCallback(async (value: string) => {
    setError('');
    let origin: string;
    try {
      origin = serverUrl(value);
    } catch (reason) {
      setFieldError(errorMessage(reason));
      setConnecting(false);
      input.current?.focus();
      return;
    }
    connection.current?.abort();
    const controller = new AbortController();
    connection.current = controller;
    setConnecting(true);
    setFieldError('');
    try {
      await makeApi(origin).health(controller.signal);
      if (!controller.signal.aborted) onConnect(origin);
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorMessage(reason));
    } finally {
      if (!controller.signal.aborted) setConnecting(false);
    }
  }, [onConnect]);

  useEffect(() => {
    if (automatic && initial) void connect(initial);
    return () => connection.current?.abort();
  }, [automatic, initial, connect]);

  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!connecting) void connect(address);
    }} noValidate aria-busy={connecting}>
      <div className="field">
        <label htmlFor="server-address">Адрес сервера</label>
        <input ref={input} id="server-address" type="url" inputMode="url" placeholder={localServerUrl}
          autoComplete="url" value={address} disabled={connecting} aria-invalid={Boolean(fieldError)}
          aria-describedby={fieldError ? 'server-field-error' : 'server-hint'}
          onChange={(event) => { setAddress(event.target.value); setFieldError(''); setError(''); }} />
        {fieldError
          ? <p className="field-error" role="alert" id="server-field-error">{fieldError}</p>
          : <p className="field-hint" id="server-hint">Локальный адрес — {localServerUrl}.</p>}
      </div>
      {error && <p className="error-box" role="alert">{error}</p>}
      {connecting && <p className="field-hint" role="status">Проверяем доступность сервера…</p>}
      <div className={onCancel ? 'actions dialog-actions' : 'actions'}>
        {onCancel && <button className="button secondary" type="button" onClick={onCancel} disabled={connecting}>Отмена</button>}
        <button className="button primary" type="submit" disabled={connecting}>
          {connecting ? 'Проверяем…' : error ? 'Повторить подключение' : 'Подключиться'}
        </button>
      </div>
    </form>
  );
}

function CardItem({ card, onEdit, onDelete }: { card: Card; onEdit: () => void; onDelete: () => void }) {
  return (
    <li className="card-item">
      <div className="card-content">
        <h4>{card.question}</h4>
        <p className="card-copy muted">{card.answer}</p>
      </div>
      <div className="actions card-actions">
        <button type="button" className="button subtle" aria-label={`Изменить карточку «${card.question}»`} onClick={onEdit}>
          Изменить
        </button>
        <button type="button" className="button subtle text-danger" aria-label={`Удалить карточку «${card.question}»`} onClick={onDelete}>
          Удалить
        </button>
      </div>
    </li>
  );
}

type CardDialog = { kind: 'create' } | { kind: 'edit' | 'delete'; card: Card };

function DeckWorkspace({ deck, api, onEdit, onDelete, onStudyBusy }: {
  deck: Deck; api: Api; onEdit: () => void; onDelete: () => void; onStudyBusy: (busy: boolean) => void;
}) {
  const id = deck.id;
  const listCards = useCallback((signal: AbortSignal) => api.cards(id, signal), [api, id]);
  const getStatistics = useCallback((signal: AbortSignal) => api.statistics(id, signal), [api, id]);
  const cards = useResource(listCards);
  const stats = useResource(getStatistics);
  const [dialog, setDialog] = useState<CardDialog | null>(null);
  const [session, setSession] = useState<StudySession | null>(null);
  const [starting, setStarting] = useState(false);
  const [studyError, setStudyError] = useState('');
  const [emptyStudy, setEmptyStudy] = useState('');
  const [mode, setMode] = useState<StudyMode>('all');
  const [sessionId, setSessionId] = useState(0);

  async function startStudy(nextMode: StudyMode) {
    if (starting) return;
    setMode(nextMode);
    setStarting(true);
    setStudyError('');
    setEmptyStudy('');
    setSession(null);
    try {
      const snapshot = await api.study(id, nextMode);
      if (snapshot.length === 0) {
        setEmptyStudy(nextMode === 'unlearned' ? 'Все карточки запомнены или набор пуст.' : 'В этом наборе пока нет карточек.');
        stats.reload();
      } else {
        setSessionId((value) => value + 1);
        setSession({ mode: nextMode, cards: snapshot });
      }
    } catch (error) {
      setStudyError(errorMessage(error));
    } finally {
      setStarting(false);
    }
  }

  const statistics = (
    stats.error ? <Retry message={stats.error} action={stats.reload} />
      : stats.data && !stats.loading ? <StatisticsView statistics={stats.data} />
        : <p role="status" className="muted">Загружаем статистику…</p>
  );

  return (
    <div className="deck-workspace">
      <div className="deck-heading">
        <div>
          <h1>{deck.name}</h1>
          {deck.description && <p className="muted card-copy">{deck.description}</p>}
        </div>
        {!session && (
          <div className="actions">
            <button type="button" className="button secondary" onClick={onEdit} disabled={starting}>Изменить набор</button>
            <button type="button" className="button subtle text-danger" onClick={onDelete} disabled={starting}>Удалить набор</button>
          </div>
        )}
      </div>

      {session ? (
        <Study key={sessionId} session={session} api={api} statistics={statistics}
          onExit={() => { setSession(null); cards.reload(); stats.reload(); }}
          onRestart={(nextMode) => void startStudy(nextMode)}
          onReview={stats.reload} onSaving={onStudyBusy} />
      ) : (
        <>
          {statistics}
          <section className="study-controls" aria-labelledby="study-heading" aria-busy={starting}>
            <div>
              <h2 id="study-heading">Тренировка</h2>
              <p>Вспомните ответ и оцените себя.</p>
            </div>
            <form className="actions" onSubmit={(event) => { event.preventDefault(); void startStudy(mode); }}>
              <label htmlFor="study-mode" className="visually-hidden">Режим тренировки</label>
              <select id="study-mode" value={mode} disabled={starting}
                onChange={(event) => { setMode(event.target.value as StudyMode); setEmptyStudy(''); setStudyError(''); }}>
                <option value="all">Все карточки</option>
                <option value="unlearned">Незапомненные</option>
              </select>
              <button type="submit" className="button primary" disabled={starting}>
                {starting ? 'Загружаем…' : 'Начать'}
              </button>
            </form>
            {emptyStudy && <p className="study-notice" role="status">{emptyStudy}</p>}
            {studyError && <Retry message={studyError} action={() => void startStudy(mode)} />}
          </section>
          <section className="cards-section" aria-labelledby="cards-heading">
            <div className="section-heading">
              <h2 id="cards-heading">Карточки</h2>
              <button type="button" className="button secondary" onClick={() => setDialog({ kind: 'create' })} disabled={starting}>
                <span aria-hidden="true">＋</span> Добавить карточку
              </button>
            </div>
            {cards.error ? <Retry message={cards.error} action={cards.reload} />
              : !cards.data ? <p role="status">Загружаем карточки…</p>
                : cards.data.length === 0 ? <p className="empty-inline muted">Добавьте первый вопрос и ответ.</p>
                  : (
                    <ul className="card-list">
                      {cards.data.map((card) => (
                        <CardItem key={card.id} card={card}
                          onEdit={() => setDialog({ kind: 'edit', card })}
                          onDelete={() => setDialog({ kind: 'delete', card })} />
                      ))}
                    </ul>
                  )}
          </section>
        </>
      )}

      {dialog?.kind === 'delete' && (
        <ConfirmDelete name={dialog.card.question} type="card" onClose={() => setDialog(null)} onDelete={async () => {
          await api.deleteCard(dialog.card.id);
          cards.setData((previous) => previous?.filter((card) => card.id !== dialog.card.id) ?? null);
          cards.reload();
          stats.reload();
        }} />
      )}
      {dialog && dialog.kind !== 'delete' && (
        <RecordForm title={dialog.kind === 'create' ? 'Новая карточка' : 'Изменить карточку'}
          fields={cardFields} initial={dialog.kind === 'edit'
            ? { question: dialog.card.question, answer: dialog.card.answer } : { question: '', answer: '' }}
          onClose={() => setDialog(null)} onSave={async (values) => {
            const saved = dialog.kind === 'create'
              ? await api.createCard(id, values)
              : await api.updateCard(dialog.card.id, values);
            cards.setData((previous) => {
              if (!previous) return null;
              return dialog.kind === 'create'
                ? [...previous, saved]
                : previous.map((card) => card.id === saved.id ? saved : card);
            });
            setEmptyStudy('');
            cards.reload();
            stats.reload();
          }} />
      )}
    </div>
  );
}

type DeckDialog = { kind: 'create' } | { kind: 'edit' | 'delete'; deck: Deck };

function ServerWorkspace({ origin, onSettings, notice }: {
  origin: string; onSettings: () => void; notice: string;
}) {
  const api = useMemo(() => makeApi(origin), [origin]);
  const decks = useResource(api.decks);
  const [selected, setSelected] = useState<number | null>(null);
  const [dialog, setDialog] = useState<DeckDialog | null>(null);
  const [savingReview, setSavingReview] = useState(false);
  const active = decks.data?.find((deck) => deck.id === selected);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><Mark /><span>Карточки</span></div>
        <button type="button" className="server-button" onClick={onSettings} disabled={savingReview}
          aria-label={`Сменить сервер (${new URL(origin).host})`}>
          <span className="server-host">{new URL(origin).host}</span>
          <span>Сменить сервер</span>
        </button>
      </header>

      <div className="workspace">
        <aside className="sidebar" aria-labelledby="decks-heading">
          <div className="sidebar-heading">
            <h2 id="decks-heading">Мои наборы</h2>
            <button type="button" className="button secondary create-deck" onClick={() => setDialog({ kind: 'create' })}
              disabled={savingReview || !decks.data}><span aria-hidden="true">＋</span> Новый набор</button>
          </div>
          {decks.error ? <Retry message={decks.error} action={decks.reload} /> : !decks.data
            ? <p className="muted" role="status">Загружаем наборы…</p>
            : decks.data.length === 0 ? <p className="muted">Наборов пока нет.</p>
              : (
                <nav aria-label="Список наборов">
                  <ul className="deck-list">
                    {decks.data.map((deck) => (
                      <li key={deck.id}>
                        <button type="button" disabled={savingReview} aria-current={deck.id === selected ? 'true' : undefined}
                          onClick={() => setSelected(deck.id)}>
                          <span className="deck-marker" aria-hidden="true" />
                          <strong>{deck.name}</strong>
                        </button>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}
        </aside>

        <main id="main" className="content">
          {notice && <p className="error-box" role="status">{notice}</p>}
          {active ? (
            <DeckWorkspace key={active.id} api={api} deck={active}
              onEdit={() => setDialog({ kind: 'edit', deck: active })}
              onDelete={() => setDialog({ kind: 'delete', deck: active })} onStudyBusy={setSavingReview} />
          ) : (
            <section className="empty-workspace">
              <Mark />
              <h1>{decks.data?.length ? 'Выберите набор' : 'Карточки для запоминания'}</h1>
              {decks.data && !decks.error && (
                <>
                  <p>{decks.data.length ? 'Откройте набор в списке, чтобы увидеть карточки и начать повторение.' : 'Создайте набор и добавьте в него свои первые карточки.'}</p>
                  {decks.data.length === 0 && (
                    <button type="button" className="button primary" onClick={() => setDialog({ kind: 'create' })}>Создать набор</button>
                  )}
                </>
              )}
            </section>
          )}
        </main>
      </div>

      {dialog?.kind === 'delete' && (
        <ConfirmDelete name={dialog.deck.name} type="deck" onClose={() => setDialog(null)} onDelete={async () => {
          await api.deleteDeck(dialog.deck.id);
          setSelected(null);
          decks.setData((previous) => previous?.filter((deck) => deck.id !== dialog.deck.id) ?? null);
          decks.reload();
        }} />
      )}
      {dialog && dialog.kind !== 'delete' && (
        <RecordForm title={dialog.kind === 'create' ? 'Новый набор' : 'Изменить набор'}
          fields={deckFields} initial={dialog.kind === 'edit'
            ? { name: dialog.deck.name, description: dialog.deck.description } : { name: '', description: '' }}
          onClose={() => setDialog(null)} onSave={async (values) => {
            const saved = dialog.kind === 'create'
              ? await api.createDeck(values)
              : await api.updateDeck(dialog.deck.id, values);
            decks.setData((previous) => {
              if (!previous) return [saved];
              return dialog.kind === 'create'
                ? [...previous, saved]
                : previous.map((deck) => deck.id === saved.id ? saved : deck);
            });
            setSelected(saved.id);
            decks.reload();
          }} />
      )}
    </div>
  );
}

export default function App() {
  const [initial] = useState(savedServer);
  const [origin, setOrigin] = useState('');
  const [settings, setSettings] = useState(false);
  const [notice, setNotice] = useState('');
  const connect = useCallback((value: string) => {
    setOrigin(value);
    setSettings(false);
    setNotice(saveServer(value) ? '' : 'Браузер заблокировал сохранение адреса. После перезагрузки введите его снова.');
  }, []);

  if (!origin) {
    return (
      <main className="connection-page">
        <div className="connection-panel">
          <Mark />
          <h1>Карточки для запоминания</h1>
          <p className="muted">Укажите адрес, чтобы открыть свои наборы.</p>
          <ConnectionForm initial={initial} automatic onConnect={connect} />
        </div>
      </main>
    );
  }

  return (
    <>
      <ServerWorkspace key={origin} origin={origin} notice={notice} onSettings={() => setSettings(true)} />
      {settings && (
        <Modal title="Сменить сервер" onClose={() => setSettings(false)}>
          <ConnectionForm initial={origin} onConnect={connect} onCancel={() => setSettings(false)} />
        </Modal>
      )}
    </>
  );
}
