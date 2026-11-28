import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import App from './App';
import { storageKey, type ReviewInput } from './api';

const firstOrigin = 'http://127.0.0.1:8081';
const secondOrigin = 'http://127.0.0.1:9090';
const stamp = '2026-11-27T10:15:00Z';
const deck = { id: 41, name: 'География', description: 'Столицы', created_at: stamp, updated_at: stamp };
const card = {
  id: 75, deck_id: deck.id, question: 'Столица Швеции?', answer: '<b>Стокгольм</b>',
  revision: 2, created_at: stamp, updated_at: stamp,
};

let reviews: ReviewInput[] = [];
let nextReviewFailure = { network: false, stale: false };

function json(data: object, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function installServer() {
  reviews = [];
  nextReviewFailure = { network: false, stale: false };
  let storedDeck: typeof deck | null = deck;
  let storedCards = [card];
  let remembered = false;
  const applied = new Set<string>();

  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    const { origin, pathname, searchParams } = new URL(url);
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
    if (pathname === '/health') return json({ status: 'ok' });
    if (pathname === '/api/decks' && method === 'GET') {
      return json(origin === firstOrigin && storedDeck ? [storedDeck] : []);
    }
    if (pathname === '/api/decks' && method === 'POST') {
      storedDeck = { ...deck, ...body };
      return json(storedDeck, 201);
    }
    if (pathname === `/api/decks/${deck.id}`) {
      if (method === 'PUT') {
        expect(Object.keys(body).sort()).toEqual(['description', 'name']);
        storedDeck = { ...deck, ...body };
        return json(storedDeck);
      }
      if (method === 'DELETE') {
        storedDeck = null;
        storedCards = [];
        return new Response(null, { status: 204 });
      }
    }
    if (pathname === `/api/decks/${deck.id}/cards`) {
      if (method === 'POST') {
        const created = { ...card, ...body, id: 76, revision: 1 };
        storedCards = [...storedCards, created];
        return json(created, 201);
      }
      return json(storedCards);
    }
    if (pathname === `/api/decks/${deck.id}/statistics`) {
      const total = storedCards.length;
      return json({
        total, new_count: total - Number(remembered), remembered_count: Number(remembered),
        forgotten_count: 0, review_count: applied.size,
      });
    }
    if (pathname === `/api/decks/${deck.id}/study`) {
      return json(searchParams.get('mode') === 'unlearned' && remembered ? [] : storedCards);
    }
    if (pathname === `/api/cards/${card.id}/reviews`) {
      const review = body as ReviewInput;
      reviews.push(review);
      if (nextReviewFailure.stale) {
        nextReviewFailure.stale = false;
        return json({ code: 'stale_revision', message: 'Редакция устарела' }, 409);
      }
      applied.add(review.request_id);
      remembered = review.remembered;
      if (nextReviewFailure.network) {
        nextReviewFailure.network = false;
        throw new TypeError('Connection lost after commit');
      }
      return json({ id: 1, card_id: card.id, request_id: review.request_id, remembered, reviewed_at: stamp });
    }
    if (pathname === '/api/cards/76') {
      if (method === 'PUT') {
        expect(Object.keys(body).sort()).toEqual(['answer', 'question']);
        const updated = { ...card, ...body, id: 76 };
        storedCards = storedCards.map((present) => present.id === updated.id ? updated : present);
        return json(updated);
      }
      if (method === 'DELETE') {
        storedCards = storedCards.filter(({ id }) => id !== 76);
        return new Response(null, { status: 204 });
      }
    }
    return json({ code: 'not_found', message: 'Ресурс не найден.' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }));
}

async function openDeck() {
  window.localStorage.setItem(storageKey, firstOrigin);
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: deck.name }));
}

async function openStudy() {
  await openDeck();
  click('Начать');
  await screen.findByRole('heading', { name: 'Карточка 1 из 1' });
}

beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    // jsdom provides the dialog element but leaves the modal methods to browsers.
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { value(this: HTMLDialogElement) { this.open = true; } },
      close: { value(this: HTMLDialogElement) { this.open = false; } },
    });
  }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('Flashcards', () => {
  it('проверяет адрес, сохраняет его и обновляет рабочую область при смене сервера', async () => {
    const fetchMock = installServer();
    const app = render(<App />);
    const address = screen.getByRole('textbox', { name: 'Адрес сервера' });
    fireEvent.change(address, { target: { value: 'https://user:pass@example.org' } });
    click('Подключиться');
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('HTTP(S)-адрес'));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(address, { target: { value: `${firstOrigin}/` } });
    click('Подключиться');
    await screen.findByRole('button', { name: deck.name });
    expect(fetchMock.mock.calls.slice(0, 2).map(([url]) => url)).toEqual([
      firstOrigin + '/health', firstOrigin + '/api/decks',
    ]);
    expect(window.localStorage.getItem(storageKey)).toBe(firstOrigin);

    app.unmount();
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: deck.name }));
    click('Начать');
    await screen.findByRole('heading', { name: 'Карточка 1 из 1' });
    click(/Сменить сервер/);
    fireEvent.change(screen.getByRole('textbox', { name: 'Адрес сервера' }), { target: { value: secondOrigin } });
    click('Подключиться');
    await screen.findByText('Наборов пока нет.');
    expect(screen.queryByRole('heading', { name: 'Карточка 1 из 1' })).toBeNull();
    expect(fetchMock.mock.calls.slice(-2).map(([url]) => url)).toEqual([
      secondOrigin + '/health', secondOrigin + '/api/decks',
    ]);
    expect(window.localStorage.getItem(storageKey)).toBe(secondOrigin);
  });

  it('повторяет подключение при недоступности сервера', async () => {
    const fetchMock = installServer();
    fetchMock.mockRejectedValueOnce(new TypeError('Connection refused'));
    render(<App />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Адрес сервера' }), { target: { value: firstOrigin } });
    click('Подключиться');
    expect(await screen.findByRole('alert')).toHaveProperty('textContent',
      expect.stringContaining('Сервер недоступен'));
    expect(window.localStorage.getItem(storageKey)).toBeNull();
    click('Повторить подключение');
    await screen.findByRole('button', { name: deck.name });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      firstOrigin + '/health', firstOrigin + '/health', firstOrigin + '/api/decks',
    ]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('показывает ошибки полей и сохраняет изменения набора, добавляет и удаляет карточку', async () => {
    const fetchMock = installServer();
    await openDeck();
    click('Изменить набор');
    const name = screen.getByRole('textbox', { name: 'Название' });
    fireEvent.change(name, { target: { value: '   ' } });
    click('Сохранить');
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Заполните это поле.');
    fireEvent.change(name, { target: { value: '🙂'.repeat(101) } });
    click('Сохранить');
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Допустимо не более 100 символов.');
    expect(fetchMock.mock.calls.some(([, init]) => init.method === 'PUT')).toBe(false);
    fireEvent.change(name, { target: { value: '  Новое название  ' } });
    click('Сохранить');
    await screen.findByRole('heading', { name: 'Новое название' });

    click('Добавить карточку');
    fireEvent.change(screen.getByRole('textbox', { name: 'Вопрос' }), { target: { value: 'Два плюс два?' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Ответ' }), { target: { value: 'Четыре' } });
    click('Сохранить');
    await screen.findByRole('heading', { name: 'Два плюс два?' });
    expect(screen.getByText('Четыре')).toBeTruthy();
    click('Изменить карточку «Два плюс два?»');
    fireEvent.change(screen.getByRole('textbox', { name: 'Ответ' }), { target: { value: 'Число четыре' } });
    click('Сохранить');
    await screen.findByText('Число четыре');
    click('Удалить карточку «Два плюс два?»');
    const dialog = screen.getByRole('dialog', { name: 'Удалить карточку?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Два плюс два?' })).toBeNull());
  });

  it('подтверждает удаление набора и позволяет создать новый в пустой коллекции', async () => {
    installServer();
    await openDeck();
    click('Удалить набор');
    const dialog = screen.getByRole('dialog', { name: 'Удалить набор?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }));
    await screen.findByText('Наборов пока нет.');
    click('Создать набор');
    fireEvent.change(screen.getByRole('textbox', { name: 'Название' }), { target: { value: 'Новый набор' } });
    click('Сохранить');
    await screen.findByRole('heading', { name: 'Новый набор' });
    click('Начать');
    await screen.findByText('В этом наборе пока нет карточек.');
  });

  it('раскрывает ответ, блокирует оценку, не продвигается при сбое и повторяет тот же UUID', async () => {
    installServer();
    nextReviewFailure.network = true;
    await openStudy();
    const study = screen.getByRole('region', { name: 'Тренировка' });
    expect(within(study).queryByText('<b>Стокгольм</b>')).toBeNull();
    expect(within(study).queryByRole('button', { name: 'Помню' })).toBeNull();

    click('Показать ответ');
    expect(within(study).getByText('<b>Стокгольм</b>').querySelector('b')).toBeNull();
    click('Помню');
    expect(within(study).getByRole('button', { name: 'Не помню' })).toHaveProperty('disabled', true);
    await screen.findByRole('button', { name: 'Повторить отправку' });
    expect(screen.getByRole('heading', { name: 'Карточка 1 из 1' })).toBeTruthy();
    expect(reviews).toHaveLength(1);

    click('Повторить отправку');
    await screen.findByRole('heading', { name: 'Тренировка завершена' });
    expect(reviews).toHaveLength(2);
    expect(reviews[0]).toEqual(reviews[1]);
    expect(reviews[0].request_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(reviews[0]).toMatchObject({ remembered: true, revision: 2 });
    expect(await screen.findByText(/100\s*%/)).toBeTruthy();
    click('Повторить незапомненные');
    expect(await screen.findByText('Все карточки запомнены или набор пуст.')).toBeTruthy();
  });

  it('предлагает обновить список при устаревшей карточке', async () => {
    installServer();
    nextReviewFailure.stale = true;
    await openStudy();
    click('Показать ответ');
    click('Не помню');
    const button = await screen.findByRole('button', { name: 'Обновить тренировку' });
    expect(screen.queryByRole('heading', { name: 'Тренировка завершена' })).toBeNull();
    fireEvent.click(button);
    await screen.findByRole('button', { name: 'Показать ответ' });
    expect(screen.queryByRole('button', { name: 'Обновить тренировку' })).toBeNull();
  });
});
