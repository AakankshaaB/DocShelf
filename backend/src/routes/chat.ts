import crypto from 'node:crypto';
import { Router } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../auth.js';
import { db } from '../db.js';
import { answerQuestion, type Citation, type StoredChunk } from '../rag.js';

const router = Router();

interface MessageRow {
  id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: string;
  created_at: string;
}

function formatMessage(row: MessageRow) {
  let citations: Citation[] = [];
  try {
    citations = JSON.parse(row.citations) as Citation[];
  } catch {
    citations = [];
  }

  return {
    id: row.id,
    role: row.role,
    content: row.content,
    citations,
    createdAt: row.created_at,
  };
}

router.get('/messages', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM messages WHERE user_id = ? ORDER BY created_at ASC')
    .all(req.user!.userId) as unknown as MessageRow[];

  res.json({ messages: rows.map(formatMessage) });
});

router.delete('/messages', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('DELETE FROM messages WHERE user_id = ?').run(req.user!.userId);
  res.json({ cleared: true });
});

router.post('/ask', requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.userId;
  const question = String(req.body?.question || '').trim();
  const documentIds = Array.isArray(req.body?.documentIds)
    ? req.body.documentIds.map((id: unknown) => String(id))
    : [];

  if (!question) {
    res.status(400).json({ error: 'Please enter a question.' });
    return;
  }

  let chunks: StoredChunk[];
  if (documentIds.length > 0) {
    const placeholders = documentIds.map(() => '?').join(',');
    chunks = db
      .prepare(
        `SELECT c.id, c.document_id, d.filename, d.version, c.page_number, c.content, c.embedding
         FROM chunks c
         JOIN documents d ON d.id = c.document_id
         WHERE c.user_id = ? AND d.user_id = ? AND d.is_active = 1 AND d.id IN (${placeholders})`
      )
      .all(userId, userId, ...documentIds) as unknown as StoredChunk[];
  } else {
    chunks = db
      .prepare(
        `SELECT c.id, c.document_id, d.filename, d.version, c.page_number, c.content, c.embedding
         FROM chunks c
         JOIN documents d ON d.id = c.document_id
         WHERE c.user_id = ? AND d.user_id = ? AND d.is_active = 1`
      )
      .all(userId, userId) as unknown as StoredChunk[];
  }

  const recentRows = db
    .prepare('SELECT role, content FROM messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 6')
    .all(userId) as unknown as Array<{ role: 'user' | 'assistant'; content: string }>;
  const recentHistory = recentRows.reverse();

  try {
    const { answer, citations } = await answerQuestion(question, chunks, recentHistory);

    const userMsgId = crypto.randomUUID();
    const assistantMsgId = crypto.randomUUID();
    const userTime = new Date().toISOString();
    const assistantTime = new Date(Date.now() + 1).toISOString();

    const insertMsg = db.prepare(
      'INSERT INTO messages (id, user_id, role, content, citations, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );

    insertMsg.run(userMsgId, userId, 'user', question, '[]', userTime);
    insertMsg.run(
      assistantMsgId,
      userId,
      'assistant',
      answer,
      JSON.stringify(citations),
      assistantTime
    );

    res.json({
      userMessage: {
        id: userMsgId,
        role: 'user',
        content: question,
        citations: [],
        createdAt: userTime,
      },
      assistantMessage: {
        id: assistantMsgId,
        role: 'assistant',
        content: answer,
        citations,
        createdAt: assistantTime,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to answer question.';
    res.status(500).json({ error: message });
  }
});

export default router;
