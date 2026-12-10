'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChatArea } from '@/components/ChatArea';
import { DocumentSidebar } from '@/components/DocumentSidebar';
import {
  api,
  clearToken,
  getToken,
  type ChatMessage,
  type DocumentItem,
  type User,
} from '@/lib/api';

export default function ChatPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [llmConfigured, setLlmConfigured] = useState(true);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }

    async function load() {
      try {
        const [meRes, docsRes, msgsRes, healthRes] = await Promise.all([
          api.me(),
          api.listDocuments(),
          api.getMessages(),
          api.health(),
        ]);
        setUser(meRes.user);
        setDocuments(docsRes.documents);
        setMessages(msgsRes.messages);
        setLlmConfigured(healthRes.llmConfigured);
      } catch {
        clearToken();
        router.replace('/login');
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [router]);

  async function handleUpload(file: File, replaceDocId?: string) {
    setError('');
    setUploadNotice('');
    setUploading(true);
    try {
      const res = await api.uploadDocument(file, replaceDocId);
      const docsRes = await api.listDocuments();
      setDocuments(docsRes.documents);
      if (replaceDocId) {
        setSelectedIds((prev) => prev.filter((id) => id !== replaceDocId));
      }
      setUploadNotice(
        res.replacedPreviousVersion
          ? `Updated "${res.document.filename}" to v${res.document.version} (${res.chunkCount} chunks).`
          : `Indexed "${res.document.filename}" (${res.chunkCount} chunks).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(id: string) {
    setError('');
    setUploadNotice('');
    try {
      await api.deleteDocument(id);
      setDocuments((prev) => prev.filter((d) => d.id !== id));
      setSelectedIds((prev) => prev.filter((item) => item !== id));
      const msgsRes = await api.getMessages();
      setMessages(msgsRes.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete document.');
    }
  }

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || sending) return;

    setError('');
    setSending(true);
    setQuestion('');

    try {
      const res = await api.ask(trimmed, selectedIds);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
    } catch (err) {
      setQuestion(trimmed);
      setError(err instanceof Error ? err.message : 'Failed to get an answer.');
    } finally {
      setSending(false);
    }
  }

  async function handleClearChat() {
    setError('');
    try {
      await api.clearMessages();
      setMessages([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear chat.');
    }
  }

  function handleLogout() {
    clearToken();
    router.replace('/login');
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Loading workspace...
      </main>
    );
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          <h1 className="text-base font-semibold text-slate-900">DocShelf</h1>
          {user && <span className="hidden text-xs text-slate-500 sm:inline">{user.email}</span>}
        </div>

        <div className="flex items-center gap-3 text-xs">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              className="rounded border border-slate-200 px-2.5 py-1.5 text-slate-600 hover:bg-slate-50"
            >
              Clear chat
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="rounded border border-slate-200 px-2.5 py-1.5 text-slate-600 hover:bg-slate-50"
          >
            Log out
          </button>
        </div>
      </header>

      {error && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      <main className="flex flex-1 flex-col overflow-hidden md:flex-row">
        <DocumentSidebar
          documents={documents}
          selectedIds={selectedIds}
          uploading={uploading}
          uploadNotice={uploadNotice}
          onToggleSelect={(id) =>
            setSelectedIds((prev) =>
              prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
            )
          }
          onUpload={handleUpload}
          onDelete={handleDelete}
          onPickQuestion={(q) => setQuestion(q)}
        />

        <ChatArea
          messages={messages}
          question={question}
          sending={sending}
          hasDocuments={documents.length > 0}
          selectedCount={selectedIds.length}
          totalCount={documents.length}
          llmConfigured={llmConfigured}
          onQuestionChange={setQuestion}
          onSubmit={handleAsk}
        />
      </main>
    </div>
  );
}
