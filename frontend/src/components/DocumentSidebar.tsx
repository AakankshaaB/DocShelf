'use client';

import { useRef, useState } from 'react';
import type { DocumentItem } from '@/lib/api';

interface DocumentSidebarProps {
  documents: DocumentItem[];
  selectedIds: string[];
  uploading: boolean;
  uploadNotice: string;
  onToggleSelect: (id: string) => void;
  onUpload: (file: File, replaceDocId?: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onPickQuestion: (question: string) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DocumentSidebar({
  documents,
  selectedIds,
  uploading,
  uploadNotice,
  onToggleSelect,
  onUpload,
  onDelete,
  onPickQuestion,
}: DocumentSidebarProps) {
  const newFileInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | undefined>(undefined);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>, replaceId?: string) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onUpload(file, replaceId);
  }

  return (
    <aside className="flex w-full flex-col border-b border-slate-200 bg-white md:w-80 md:shrink-0 md:border-b-0 md:border-r">
      <div className="border-b border-slate-200 p-4">
        <input
          ref={newFileInputRef}
          type="file"
          accept=".pdf,.txt,.md,.csv"
          className="hidden"
          onChange={(e) => handleFileChange(e)}
        />
        <input
          ref={replaceFileInputRef}
          type="file"
          accept=".pdf,.txt,.md,.csv"
          className="hidden"
          onChange={(e) => handleFileChange(e, replaceTargetId)}
        />

        <button
          type="button"
          disabled={uploading}
          onClick={() => newFileInputRef.current?.click()}
          className="w-full rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {uploading ? 'Uploading & indexing...' : '+ Upload document'}
        </button>

        <p className="mt-2 text-xs text-slate-500">
          PDF, TXT, MD, or CSV (max 20 MB). Uploading the same filename automatically replaces the
          old version.
        </p>

        {uploadNotice && (
          <p className="mt-2 rounded bg-slate-100 px-2.5 py-1.5 text-xs text-slate-700">
            {uploadNotice}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2 text-xs text-slate-500">
        <span>Your documents ({documents.length})</span>
        {selectedIds.length > 0 && <span>{selectedIds.length} selected</span>}
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {documents.length === 0 ? (
          <div className="p-4 text-sm text-slate-500">
            No documents uploaded yet. Your files stay private to your account.
          </div>
        ) : (
          documents.map((doc) => {
            const isSelected = selectedIds.includes(doc.id);
            const isExpanded = expandedId === doc.id;

            return (
              <div key={doc.id} className="p-3.5">
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => onToggleSelect(doc.id)}
                    title="Filter questions to selected documents"
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-slate-900">
                        {doc.filename}
                      </span>
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                        v{doc.version}
                      </span>
                    </div>

                    <div className="mt-0.5 text-xs text-slate-500">
                      {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'} ·{' '}
                      {formatSize(doc.fileSize)}
                    </div>

                    <div className="mt-2 flex flex-wrap gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : doc.id)}
                        className="text-blue-600 hover:underline"
                      >
                        {isExpanded ? 'Hide summary' : 'Summary & ideas'}
                      </button>

                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => {
                          setReplaceTargetId(doc.id);
                          replaceFileInputRef.current?.click();
                        }}
                        className="text-slate-600 hover:text-slate-900 hover:underline"
                      >
                        New version
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Delete "${doc.filename}" and remove all indexed text from your account?`
                            )
                          ) {
                            onDelete(doc.id);
                          }
                        }}
                        className="text-red-600 hover:underline"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700">
                    <p className="leading-relaxed">{doc.summary}</p>
                    {doc.suggestedQuestions.length > 0 && (
                      <div className="mt-2 space-y-1">
                        <p className="font-medium text-slate-600">Try asking:</p>
                        {doc.suggestedQuestions.map((q, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => onPickQuestion(q)}
                            className="block w-full rounded border border-slate-200 bg-white px-2 py-1 text-left text-slate-700 hover:border-blue-300 hover:text-blue-700"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
