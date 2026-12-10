'use client';

import { useState } from 'react';
import type { Citation } from '@/lib/api';

export function CitationCard({ citation }: { citation: Citation }) {
  const [open, setOpen] = useState(false);

  if (citation.deleted) {
    return (
      <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-400">
        [{citation.index}] {citation.filename}
      </div>
    );
  }

  return (
    <div className="rounded border border-slate-200 bg-slate-50 text-xs">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-slate-100"
      >
        <span className="truncate font-medium text-slate-700">
          [{citation.index}] {citation.filename}{' '}
          <span className="font-normal text-slate-500">
            (v{citation.version}, p. {citation.pageNumber})
          </span>
        </span>
        <span className="shrink-0 text-blue-600">{open ? 'Hide excerpt' : 'View excerpt'}</span>
      </button>

      {open && (
        <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap border-t border-slate-200 bg-white p-2.5 font-sans text-xs leading-relaxed text-slate-700">
          {citation.snippet}
        </pre>
      )}
    </div>
  );
}
