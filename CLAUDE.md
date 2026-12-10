# Project Guidelines for DocShelf

## Stack
- TypeScript everywhere
- Frontend: Next.js (App Router) + Tailwind CSS in `frontend/`
- Backend: Express + Node `node:sqlite` in `backend/`
- No external vector DB or Docker required for local evaluation

## Core Product Rules
1. **Privacy first**: Every DB table query (`documents`, `chunks`, `messages`) must filter by `req.user.userId`. Never expose uploaded files via static middleware.
2. **Accuracy over guessing**: The RAG prompt must instruct the LLM to answer strictly from retrieved excerpts and say it doesn't know if the answer isn't there. Always attach clickable citations with filename, version, page number, and snippet.
3. **Version hygiene**: Uploading a file with the same name (or replacing an existing document) must delete the old chunks and old file on disk so stale versions can never appear in search results.
4. **PDF tables**: Use `pdfjs-dist` coordinate reconstruction (`reconstructPageLines`) so columns stay on the same row instead of collapsing into unreadable text.
5. **True delete**: Deleting a document must remove its file from disk, delete its chunks and DB row, and scrub saved citation snippets referencing that document from chat history.
6. **Keep it simple**: Prefer plain, readable TypeScript functions over heavy abstractions. Keep UI clean and functional.
