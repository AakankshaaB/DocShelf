# DocShelf

A private "chat with your documents" web app built with Next.js, Tailwind CSS, Express, SQLite, and a custom retrieval-augmented generation (RAG) pipeline in TypeScript.

---

## How to Run It

### Prerequisites
- Node.js 22.5+ (uses Node's built-in `node:sqlite` module — no external database setup required)
- An OpenAI API key (or any OpenAI-compatible endpoint such as OpenRouter, Groq, or local Ollama)

### Quick Start (One Command)

1. Install dependencies for root, backend, and frontend:
   ```bash
   npm run setup
   ```

2. Configure environment variables:
   ```bash
   cp backend/.env.example backend/.env
   ```
   Open `backend/.env` and set a `JWT_SECRET` and your `OPENAI_API_KEY` (or point `LLM_BASE_URL` at a local Ollama instance like `http://localhost:11434/v1`).

   *(Optional)* If your backend runs on a non-default port, copy `frontend/.env.example` to `frontend/.env.local`.

3. Start both the Express API (`http://localhost:4000`) and Next.js frontend (`http://localhost:3000`):
   ```bash
   npm run dev
   ```

4. Run backend tests:
   ```bash
   npm test
   ```

---

## How It Works

1. **Private Accounts & Isolation**:
   - Users sign up with email + password (`bcryptjs` hashing) and receive a signed JWT (`jsonwebtoken`).
   - Every database query (`documents`, `chunks`, `messages`) is scoped by `user_id`, and uploaded raw files are stored per user under `backend/data/uploads/<userId>/` with no static public file serving.

2. **PDF Table Parsing & Chunking (`backend/src/parser.ts`)**:
   - Uses `pdfjs-dist` to read raw text items with `(x, y)` coordinates page by page rather than dumping an unformatted text stream.
   - Groups items by horizontal row (`y` tolerance) and separates wide horizontal column gaps with ` | ` so multi-column PDF tables remain intact row-by-row.
   - Also supports `.txt`, `.md`, and `.csv` files.
   - Splits text on line boundaries (~900 characters with a 2-line overlap) and preserves the exact `pageNumber` on every chunk.

3. **Document Summaries for Unfamiliar Files**:
   - On upload, DocShelf generates a short 2-sentence summary and 3 starter questions from the document's opening pages so users can quickly see what an unfamiliar file contains before asking questions.

4. **Version Replacement**:
   - Uploading a file with the same filename (or clicking **New version** on a document) increments the version badge (`v1` -> `v2`), removes the old file from disk, and deletes all old chunks in a transaction before indexing the new version. Answers can never come from a superseded draft.

5. **Hybrid Retrieval & Strict Grounding (`backend/src/rag.ts`)**:
   - Combines vector cosine similarity (when an embeddings endpoint is available) with BM25 keyword + exact-phrase scoring. Hybrid scoring prevents exact contract clauses, SKUs, and table figures from getting lost in dense vector similarity alone.
   - If no chunk passes the relevance threshold, or if the retrieved excerpts don't answer the question, the app refuses to guess and says so plainly.
   - Every grounded answer includes inline `[1]`, `[2]` references mapped to expandable source cards showing the filename, version, page number, and exact text excerpt.

6. **True Deletion**:
   - Deleting a document removes its file from disk, deletes the document and all chunks from SQLite, and scrubs any saved citation snippets referencing that document from chat history.

---

## Decisions & Trade-offs

- **Built-in `node:sqlite` instead of Postgres + pgvector**: Keeps setup to a single `npm run dev` command with zero Docker or database server dependencies, while still supporting foreign keys, transactions, and strict `user_id` isolation. Trade-off: vector search runs in-process over a user's chunks rather than an indexed vector DB, which is fast for hundreds of documents per user but would need pgvector or Qdrant at tens of thousands of chunks per account.
- **Coordinate-based PDF line reconstruction (`pdfjs-dist`) instead of `pdf-parse`**: Plain text extraction scrambles multi-column PDFs and tables into unreadable strings. Reconstructing rows by `(x, y)` coordinates is simple and keeps table cells together, though scanned image PDFs without embedded text still require OCR upstream.
- **Hybrid BM25 + embeddings instead of embeddings only**: Contracts and policy tables are full of exact identifiers (`Section 4.2`, `$1,250`, `99.95%`). Mixing BM25 with vector similarity catches exact matches and falls back cleanly to BM25 if an OpenAI-compatible provider only serves chat completions without embeddings.
- **Replace-in-place versioning**: Purging superseded chunks immediately guarantees old versions never leak into answers. The trade-off is that users cannot diff or query older versions once replaced.

---

## What I Chose Not to Build (and Why)

- **OCR for scanned PDFs**: Running Tesseract or a vision pipeline adds heavy system binaries and latency; better to detect empty-text PDFs clearly and tell the user right away.
- **Streaming responses (SSE)**: Standard request/response keeps citation filtering (stripping unused `[N]` references and checking for "not found" refusals before displaying sources) reliable and easy to reason about.
- **Team workspaces / shared folders**: Early users emphasized strict privacy above collaboration, so every resource is strictly single-owner.
- **Multi-turn chat threads**: A single focused workspace per user with a "Clear chat" action and per-document checkboxes covers document lookup without extra navigation overhead.

---

## Biggest Risks in This Product

1. **Scanned or poorly encoded PDFs**: A PDF made of images yields no text items; right now we reject it with a clear error, which avoids silent failure but blocks scanned contracts until OCR is added.
2. **Complex PDF layouts**: Multi-line table cells or rotated pages can still misalign columns during coordinate grouping, so showing the exact retrieved excerpt next to every answer is essential for user verification.
3. **Prompt injection inside third-party documents**: Since users upload documents written by other people, malicious instructions inside a PDF could try to steer the LLM. Keeping retrieved text strictly inside the user message context and instructing the model to treat excerpts as untrusted data mitigates most cases, though not 100%.
4. **Over-trusting answers without checking sources**: Even with strict prompting, LLMs can misread an ambiguous table row. Clickable page citations are built into every response to encourage verification before making real decisions.

---

## AI Setup & Notes

See [`CLAUDE.md`](./CLAUDE.md) for the project instructions used during development.

### One Place the AI Was Wrong (and How I Caught It)
- **What happened**: Initially, the AI suggested installing `better-sqlite3` for SQLite storage. During `npm install` on Node 24 (Windows), `better-sqlite3` had no prebuilt binary and failed during `node-gyp` native C++ compilation because the exact Windows SDK version wasn't installed.
- **How I caught it**: Running the backend install immediately surfaced the MSBuild SDK error. Instead of forcing evaluators to install C++ build tools, I switched `backend/src/db.ts` to Node's built-in `node:sqlite` (`DatabaseSync`) module, which keeps the exact same synchronous SQLite API with zero native compilation.
