'use client';

import { useEffect, useRef } from 'react';
import type { ChatMessage } from '@/lib/api';
import { CitationCard } from './CitationCard';

interface ChatAreaProps {
  messages: ChatMessage[];
  question: string;
  sending: boolean;
  hasDocuments: boolean;
  selectedCount: number;
  totalCount: number;
  llmConfigured: boolean;
  onQuestionChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function ChatArea({
  messages,
  question,
  sending,
  hasDocuments,
  selectedCount,
  totalCount,
  llmConfigured,
  onQuestionChange,
  onSubmit,
}: ChatAreaProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const scopeLabel =
    selectedCount > 0
      ? `Searching ${selectedCount} selected document${selectedCount === 1 ? '' : 's'}`
      : `Searching all ${totalCount} document${totalCount === 1 ? '' : 's'}`;

  return (
    <section className="flex flex-1 flex-col overflow-hidden bg-slate-50">
      {!llmConfigured && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
          Server notice: no LLM API key is configured in <code>backend/.env</code> yet. Search will
          still return matching excerpts, and adding <code>OPENAI_API_KEY</code> (or an
          OpenAI-compatible <code>LLM_BASE_URL</code>) enables full answers.
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        {messages.length === 0 ? (
          <div className="mx-auto mt-12 max-w-lg rounded-lg border border-slate-200 bg-white p-6 text-center">
            <h2 className="text-base font-semibold text-slate-900">Ask your documents</h2>
            <p className="mt-2 text-sm text-slate-600">
              {hasDocuments
                ? 'Ask a question below. Answers only come from your uploaded files and include page citations you can inspect.'
                : 'Upload a PDF, text, Markdown, or CSV file on the left to get started.'}
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[85%] rounded-lg bg-blue-600 px-4 py-2.5 text-sm text-white">
                    {msg.content}
                  </div>
                ) : (
                  <div className="w-full max-w-[92%] rounded-lg border border-slate-200 bg-white p-4">
                    <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
                      {msg.content}
                    </div>

                    {msg.citations.length > 0 && (
                      <div className="mt-3 border-t border-slate-100 pt-3">
                        <p className="mb-1.5 text-xs font-medium text-slate-500">Sources</p>
                        <div className="space-y-1.5">
                          {msg.citations.map((c) => (
                            <CitationCard key={`${msg.id}-${c.index}-${c.chunkId}`} citation={c} />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="flex justify-start">
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500">
                  Searching your documents...
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <form onSubmit={onSubmit} className="border-t border-slate-200 bg-white p-4">
        <div className="mx-auto max-w-3xl">
          <div className="flex gap-2">
            <input
              type="text"
              value={question}
              onChange={(e) => onQuestionChange(e.target.value)}
              placeholder={
                hasDocuments
                  ? 'Ask a question about your documents...'
                  : 'Upload a document first...'
              }
              disabled={sending}
              className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || !question.trim()}
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              Ask
            </button>
          </div>
          {hasDocuments && <p className="mt-1.5 text-xs text-slate-500">{scopeLabel}</p>}
        </div>
      </form>
    </section>
  );
}
