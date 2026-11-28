export type Deck = {
  id: number;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
};

export type Card = {
  id: number;
  deck_id: number;
  question: string;
  answer: string;
  revision: number;
  created_at: string;
  updated_at: string;
};

export type ReviewInput = { request_id: string; revision: number; remembered: boolean };
export type Review = Omit<ReviewInput, 'revision'> & {
  id: number;
  card_id: number;
  reviewed_at: string;
};
export type Statistics = {
  total: number;
  new_count: number;
  remembered_count: number;
  forgotten_count: number;
  review_count: number;
};
export type StudyMode = 'all' | 'unlearned';
export type Fields = Record<string, string>;
export type DeckInput = Pick<Deck, 'name' | 'description'>;
export type CardInput = Pick<Card, 'question' | 'answer'>;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields: Fields = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const localServerUrl = 'http://127.0.0.1:8081';
export const storageKey = 'flashcards.server';

export function serverUrl(value: string): string {
  const text = value.trim();
  const message = `Укажите HTTP(S)-адрес сервера, например ${localServerUrl}.`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(message);
  }
  if (!/^https?:\/\//i.test(text) || url.username || url.password || url.search || url.hash) {
    throw new Error(message);
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export function savedServer(): string {
  try {
    return serverUrl(window.localStorage.getItem(storageKey) ?? '');
  } catch {
    return '';
  }
}

export function saveServer(value: string): boolean {
  try {
    window.localStorage.setItem(storageKey, value);
    return true;
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function makeApi(origin: string) {
  async function request<T>(path: string, method = 'GET', data?: object, signal?: AbortSignal): Promise<T> {
    const headers = new Headers({ Accept: 'application/json' });
    if (data !== undefined) headers.set('Content-Type', 'application/json');

    let response: Response;
    try {
      response = await fetch(origin + path, {
        method,
        headers,
        body: data === undefined ? undefined : JSON.stringify(data),
        cache: 'no-store',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
      });
    } catch {
      throw new ApiError('Сервер недоступен. Проверьте соединение и повторите запрос.', 0);
    }
    if (!response.ok) {
      const error: unknown = await response.json().catch(() => null);
      const fields: Fields = {};
      if (isRecord(error) && isRecord(error.fields)) {
        for (const [key, value] of Object.entries(error.fields)) {
          if (typeof value === 'string') fields[key] = value;
        }
      }
      const message = isRecord(error) && typeof error.message === 'string'
        ? error.message : `Ошибка сервера (HTTP ${response.status}).`;
      throw new ApiError(message, response.status, fields);
    }
    if (response.status === 204) return undefined as T;
    return response.json().catch(() => {
      throw new ApiError('Сервер вернул ответ в неожиданном формате.', 0);
    });
  }

  return {
    async health(signal?: AbortSignal) {
      const result = await request<unknown>('/health', 'GET', undefined, signal);
      if (!isRecord(result) || result.status !== 'ok') {
        throw new ApiError('Ответ /health не соответствует API Flashcards.', 0);
      }
    },
    async decks(signal?: AbortSignal): Promise<Deck[]> {
      const result = await request<unknown>('/api/decks', 'GET', undefined, signal);
      if (!Array.isArray(result)) {
        throw new ApiError('Сервер вернул ответ в неожиданном формате.', 0);
      }
      return result;
    },
    createDeck: (data: DeckInput) => request<Deck>('/api/decks', 'POST', data),
    updateDeck: (id: number, data: DeckInput) => request<Deck>(`/api/decks/${id}`, 'PUT', data),
    deleteDeck: (id: number) => request<void>(`/api/decks/${id}`, 'DELETE'),
    deck: (id: number, signal?: AbortSignal) => request<Deck>(`/api/decks/${id}`, 'GET', undefined, signal),
    cards: (id: number, signal?: AbortSignal) => request<Card[]>(`/api/decks/${id}/cards`, 'GET', undefined, signal),
    createCard: (id: number, data: CardInput) => request<Card>(`/api/decks/${id}/cards`, 'POST', data),
    updateCard: (id: number, data: CardInput) => request<Card>(`/api/cards/${id}`, 'PUT', data),
    deleteCard: (id: number) => request<void>(`/api/cards/${id}`, 'DELETE'),
    study: (id: number, mode: StudyMode, signal?: AbortSignal) =>
      request<Card[]>(`/api/decks/${id}/study?mode=${mode}`, 'GET', undefined, signal),
    review: (id: number, data: ReviewInput) => request<Review>(`/api/cards/${id}/reviews`, 'POST', data),
    statistics: (id: number, signal?: AbortSignal) =>
      request<Statistics>(`/api/decks/${id}/statistics`, 'GET', undefined, signal),
  };
}
export type Api = ReturnType<typeof makeApi>;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Не удалось выполнить действие.';
}

export function actionId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // getRandomValues is also available for a locally served, non-secure UI.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
