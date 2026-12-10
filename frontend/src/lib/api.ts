const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface DocumentItem {
  id: string;
  filename: string;
  fileType: string;
  fileSize: number;
  pageCount: number;
  version: number;
  summary: string;
  suggestedQuestions: string[];
  createdAt: string;
}

export interface Citation {
  index: number;
  chunkId: string;
  documentId: string;
  filename: string;
  version: number;
  pageNumber: number;
  snippet: string;
  score: number;
  deleted?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  createdAt: string;
}

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('docshelf_token');
}

export function setToken(token: string): void {
  localStorage.setItem('docshelf_token', token);
}

export function clearToken(): void {
  localStorage.removeItem('docshelf_token');
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => request<{ ok: boolean; llmConfigured: boolean }>('/api/health'),

  register: (name: string, email: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: () => request<{ user: User }>('/api/auth/me'),

  listDocuments: () => request<{ documents: DocumentItem[] }>('/api/documents'),

  uploadDocument: (file: File, replaceDocId?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (replaceDocId) {
      form.append('replaceDocId', replaceDocId);
    }
    return request<{
      document: DocumentItem;
      replacedPreviousVersion: boolean;
      chunkCount: number;
    }>('/api/documents/upload', {
      method: 'POST',
      body: form,
    });
  },

  deleteDocument: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/documents/${id}`, {
      method: 'DELETE',
    }),

  getMessages: () => request<{ messages: ChatMessage[] }>('/api/chat/messages'),

  clearMessages: () =>
    request<{ cleared: boolean }>('/api/chat/messages', {
      method: 'DELETE',
    }),

  ask: (question: string, documentIds: string[]) =>
    request<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>('/api/chat/ask', {
      method: 'POST',
      body: JSON.stringify({ question, documentIds }),
    }),
};
