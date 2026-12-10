import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { requireAuth, type AuthenticatedRequest } from '../auth.js';
import { db, getUploadsDir } from '../db.js';
import { chunkPages, parseDocument } from '../parser.js';
import { createEmbeddings, summarizeDocument, type Citation } from '../rag.js';

const router = Router();
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.txt', '.md', '.csv']);

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const authReq = req as AuthenticatedRequest;
    const userDir = path.join(getUploadsDir(), authReq.user!.userId);
    if (!fs.existsSync(userDir)) {
      fs.mkdirSync(userDir, { recursive: true });
    }
    cb(null, userDir);
  },
  filename: (_req, file, cb) => {
    const safeName = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeName}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error('Unsupported file type. Upload PDF, TXT, MD, or CSV files.'));
      return;
    }
    cb(null, true);
  },
});

interface DocumentRow {
  id: string;
  user_id: string;
  filename: string;
  file_type: string;
  file_size: number;
  page_count: number;
  version: number;
  is_active: number;
  summary: string;
  suggested_questions: string;
  storage_path: string;
  created_at: string;
}

function formatDocument(row: DocumentRow) {
  let suggestedQuestions: string[] = [];
  try {
    suggestedQuestions = JSON.parse(row.suggested_questions) as string[];
  } catch {
    suggestedQuestions = [];
  }

  return {
    id: row.id,
    filename: row.filename,
    fileType: row.file_type,
    fileSize: row.file_size,
    pageCount: row.page_count,
    version: row.version,
    summary: row.summary,
    suggestedQuestions,
    createdAt: row.created_at,
  };
}

function removeFileQuietly(filePath: string): void {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore file cleanup errors if already removed.
  }
}

function scrubDocumentCitations(userId: string, documentId: string, label: string): void {
  const msgRows = db
    .prepare('SELECT id, citations FROM messages WHERE user_id = ?')
    .all(userId) as unknown as Array<{ id: string; citations: string }>;

  const updateMsg = db.prepare('UPDATE messages SET citations = ? WHERE id = ? AND user_id = ?');
  for (const msg of msgRows) {
    let citations: Citation[] = [];
    try {
      citations = JSON.parse(msg.citations) as Citation[];
    } catch {
      continue;
    }

    let changed = false;
    const scrubbed = citations.map((c) => {
      if (c.documentId === documentId) {
        changed = true;
        return {
          ...c,
          filename: label,
          snippet: '',
          deleted: true,
        };
      }
      return c;
    });

    if (changed) {
      updateMsg.run(JSON.stringify(scrubbed), msg.id, userId);
    }
  }
}

router.get('/', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT * FROM documents
       WHERE user_id = ? AND is_active = 1
       ORDER BY created_at DESC`
    )
    .all(req.user!.userId) as unknown as DocumentRow[];

  res.json({ documents: rows.map(formatDocument) });
});

router.post('/upload', requireAuth, upload.single('file'), async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.userId;
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Please select a file to upload.' });
    return;
  }

  const originalName = path.basename(file.originalname);
  const ext = path.extname(originalName).toLowerCase();
  const replaceDocId = req.body?.replaceDocId ? String(req.body.replaceDocId) : null;

  try {
    const pages = await parseDocument(file.path, originalName);
    const chunks = chunkPages(pages);

    if (chunks.length === 0) {
      removeFileQuietly(file.path);
      res.status(400).json({
        error:
          'No readable text was found in this file. If it is a scanned image PDF, run OCR before uploading.',
      });
      return;
    }

    const embeddings = await createEmbeddings(chunks.map((c) => c.content));
    const { summary, suggestedQuestions } = await summarizeDocument(
      originalName,
      pages.length,
      chunks.map((c) => c.content)
    );

    // Check if this replaces an existing document (by explicit ID or matching filename).
    const existingDoc = replaceDocId
      ? (db
          .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ? AND is_active = 1')
          .get(replaceDocId, userId) as DocumentRow | undefined)
      : (db
          .prepare(
            'SELECT * FROM documents WHERE user_id = ? AND LOWER(filename) = LOWER(?) AND is_active = 1'
          )
          .get(userId, originalName) as DocumentRow | undefined);

    const newVersion = existingDoc ? existingDoc.version + 1 : 1;
    const docId = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    db.exec('BEGIN');
    try {
      if (existingDoc) {
        // Hard-remove old chunks and scrub stale snippets so old versions never linger.
        db.prepare('DELETE FROM chunks WHERE document_id = ? AND user_id = ?').run(
          existingDoc.id,
          userId
        );
        db.prepare('DELETE FROM documents WHERE id = ? AND user_id = ?').run(
          existingDoc.id,
          userId
        );
        scrubDocumentCitations(userId, existingDoc.id, '[superseded version]');
        removeFileQuietly(existingDoc.storage_path);
      }

      db.prepare(
        `INSERT INTO documents (
          id, user_id, filename, file_type, file_size, page_count,
          version, is_active, summary, suggested_questions, storage_path, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
      ).run(
        docId,
        userId,
        originalName,
        ext.replace('.', ''),
        file.size,
        pages.length,
        newVersion,
        summary,
        JSON.stringify(suggestedQuestions),
        file.path,
        createdAt
      );

      const insertChunk = db.prepare(
        `INSERT INTO chunks (
          id, document_id, user_id, chunk_index, page_number, content, embedding, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const emb = embeddings[i];
        insertChunk.run(
          crypto.randomUUID(),
          docId,
          userId,
          chunk.chunkIndex,
          chunk.pageNumber,
          chunk.content,
          emb ? JSON.stringify(emb) : null,
          createdAt
        );
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const saved = db
      .prepare('SELECT * FROM documents WHERE id = ?')
      .get(docId) as unknown as DocumentRow;

    res.status(201).json({
      document: formatDocument(saved),
      replacedPreviousVersion: Boolean(existingDoc),
      chunkCount: chunks.length,
    });
  } catch (err) {
    removeFileQuietly(file.path);
    const message = err instanceof Error ? err.message : 'Failed to process uploaded file.';
    res.status(500).json({ error: message });
  }
});

router.delete('/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.user!.userId;
  const docId = String(req.params.id);

  const doc = db
    .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
    .get(docId, userId) as DocumentRow | undefined;

  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM chunks WHERE document_id = ? AND user_id = ?').run(docId, userId);
    db.prepare('DELETE FROM documents WHERE id = ? AND user_id = ?').run(docId, userId);
    scrubDocumentCitations(userId, docId, '[deleted document]');

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  removeFileQuietly(doc.storage_path);
  res.json({ deleted: true, id: docId });
});

export default router;
