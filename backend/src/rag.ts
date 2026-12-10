export interface StoredChunk {
  id: string;
  document_id: string;
  filename: string;
  version: number;
  page_number: number;
  content: string;
  embedding: string | null;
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

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have',
  'in', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'to', 'was', 'were',
  'will', 'with', 'what', 'when', 'where', 'which', 'who', 'why', 'how', 'can',
  'could', 'would', 'should', 'do', 'does', 'did', 'this', 'these', 'those',
  'my', 'our', 'your', 'their', 'about', 'into', 'there', 'here', 'me', 'us',
]);

function getLlmConfig() {
  const apiKey = (process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || '').trim();
  const baseUrl = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = process.env.LLM_MODEL || 'gpt-4o-mini';
  const embeddingModel = process.env.EMBEDDING_MODEL || 'text-embedding-3-small';
  return { apiKey, baseUrl, model, embeddingModel };
}

export function isLlmConfigured(): boolean {
  const { apiKey, baseUrl } = getLlmConfig();
  // Local endpoints like Ollama may not require an API key, while hosted APIs do.
  const isLocal = baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1');
  return Boolean(apiKey) || isLocal;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9.$%-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function scoreChunksHybrid(
  query: string,
  chunks: StoredChunk[],
  queryEmbedding: number[] | null,
  topK = 6
): Array<{ chunk: StoredChunk; score: number; keywordHits: number }> {
  if (chunks.length === 0) return [];

  const queryTerms = tokenize(query);
  const queryLower = query.toLowerCase().trim();

  // Compute document frequency for BM25
  const docFreq = new Map<string, number>();
  const tokenizedChunks = chunks.map((c) => tokenize(c.content));
  let totalTokens = 0;

  for (const tokens of tokenizedChunks) {
    totalTokens += tokens.length;
    const seen = new Set(tokens);
    for (const term of seen) {
      docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
    }
  }

  const avgLen = totalTokens / Math.max(1, chunks.length);
  const k1 = 1.5;
  const b = 0.75;

  const rawScores = chunks.map((chunk, idx) => {
    const tokens = tokenizedChunks[idx];
    const tfMap = new Map<string, number>();
    for (const t of tokens) {
      tfMap.set(t, (tfMap.get(t) ?? 0) + 1);
    }

    let bm25 = 0;
    let keywordHits = 0;
    for (const term of queryTerms) {
      const tf = tfMap.get(term) ?? 0;
      if (tf > 0) keywordHits++;
      const df = docFreq.get(term) ?? 0;
      const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5));
      const denom = tf + k1 * (1 - b + (b * tokens.length) / Math.max(1, avgLen));
      bm25 += idf * ((tf * (k1 + 1)) / Math.max(1e-6, denom));
    }

    // Boost exact phrase matches (helps with contract clauses, IDs, table values)
    if (queryLower.length >= 4 && chunk.content.toLowerCase().includes(queryLower)) {
      bm25 += 2.0;
    }

    let vecScore = 0;
    let hasVector = false;
    if (queryEmbedding && chunk.embedding) {
      try {
        const parsed = JSON.parse(chunk.embedding) as number[];
        vecScore = Math.max(0, cosineSimilarity(queryEmbedding, parsed));
        hasVector = true;
      } catch {
        hasVector = false;
      }
    }

    return { chunk, bm25, vecScore, hasVector, keywordHits };
  });

  const maxBm25 = Math.max(1e-6, ...rawScores.map((r) => r.bm25));

  const ranked = rawScores.map((r) => {
    const normBm25 = r.bm25 / maxBm25;
    const combined = r.hasVector ? 0.6 * r.vecScore + 0.4 * normBm25 : normBm25;
    return {
      chunk: r.chunk,
      score: Number(combined.toFixed(4)),
      keywordHits: r.keywordHits,
      vecScore: r.vecScore,
      rawBm25: r.bm25,
    };
  });

  ranked.sort((a, b) => b.score - a.score);

  // Keep chunks that have at least some lexical or semantic signal.
  return ranked
    .filter((r) => r.rawBm25 > 0 || r.vecScore >= 0.28)
    .slice(0, topK)
    .map(({ chunk, score, keywordHits }) => ({ chunk, score, keywordHits }));
}

export async function createEmbeddings(texts: string[]): Promise<Array<number[] | null>> {
  const { apiKey, baseUrl, embeddingModel } = getLlmConfig();
  if (!isLlmConfigured() || texts.length === 0) {
    return texts.map(() => null);
  }

  const results: Array<number[] | null> = new Array(texts.length).fill(null);
  const batchSize = 40;

  try {
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const res = await fetch(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: embeddingModel,
          input: batch,
        }),
      });

      if (!res.ok) {
        // Some providers only serve chat completions without embeddings; fall back to BM25 cleanly.
        return texts.map(() => null);
      }

      const json = (await res.json()) as {
        data?: Array<{ index: number; embedding: number[] }>;
      };

      if (!json.data) return texts.map(() => null);

      for (const item of json.data) {
        results[i + item.index] = item.embedding;
      }
    }
    return results;
  } catch {
    return texts.map(() => null);
  }
}

async function callChatCompletion(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  temperature = 0.1
): Promise<string> {
  const { apiKey, baseUrl, model } = getLlmConfig();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature,
      messages,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`LLM request failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  return json.choices?.[0]?.message?.content?.trim() || '';
}

export async function summarizeDocument(
  filename: string,
  pageCount: number,
  sampleChunks: string[]
): Promise<{ summary: string; suggestedQuestions: string[] }> {
  const excerpt = sampleChunks.slice(0, 4).join('\n\n').slice(0, 3500);
  const fallbackSummary =
    excerpt.slice(0, 240).replace(/\s+/g, ' ').trim() +
    (excerpt.length > 240 ? '...' : '');
  const fallbackQuestions = [
    `What is the main purpose of ${filename}?`,
    `What key numbers, dates, or deadlines are in ${filename}?`,
    `Are there any important obligations or rules listed in ${filename}?`,
  ];

  if (!isLlmConfigured() || !excerpt) {
    return {
      summary: fallbackSummary || `Uploaded ${filename} (${pageCount} page${pageCount === 1 ? '' : 's'}).`,
      suggestedQuestions: fallbackQuestions,
    };
  }

  try {
    const raw = await callChatCompletion(
      [
        {
          role: 'system',
          content:
            'You summarize uploaded documents for a reader who did not write them. Return valid JSON only with keys "summary" (2 concise sentences) and "questions" (array of 3 short practical questions based strictly on the excerpt).',
        },
        {
          role: 'user',
          content: `Filename: ${filename}\nPages: ${pageCount}\n\nExcerpt:\n${excerpt}`,
        },
      ],
      0.2
    );

    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { summary: fallbackSummary, suggestedQuestions: fallbackQuestions };
    }

    const parsed = JSON.parse(jsonMatch[0]) as {
      summary?: string;
      questions?: string[];
    };

    return {
      summary: parsed.summary?.trim() || fallbackSummary,
      suggestedQuestions:
        Array.isArray(parsed.questions) && parsed.questions.length > 0
          ? parsed.questions.slice(0, 3).map((q) => String(q))
          : fallbackQuestions,
    };
  } catch {
    return { summary: fallbackSummary, suggestedQuestions: fallbackQuestions };
  }
}

export async function answerQuestion(
  question: string,
  allUserChunks: StoredChunk[],
  recentHistory: Array<{ role: 'user' | 'assistant'; content: string }>
): Promise<{ answer: string; citations: Citation[] }> {
  if (allUserChunks.length === 0) {
    return {
      answer:
        "You don't have any active documents uploaded yet. Upload a PDF, text, Markdown, or CSV file in the sidebar first.",
      citations: [],
    };
  }

  const [queryEmbedding] = await createEmbeddings([question]);
  const topMatches = scoreChunksHybrid(question, allUserChunks, queryEmbedding, 6);

  if (topMatches.length === 0) {
    return {
      answer:
        "I couldn't find anything in your uploaded documents that answers that question. Try rephrasing or check whether the right document version is uploaded.",
      citations: [],
    };
  }

  const candidateCitations: Citation[] = topMatches.map((m, idx) => ({
    index: idx + 1,
    chunkId: m.chunk.id,
    documentId: m.chunk.document_id,
    filename: m.chunk.filename,
    version: m.chunk.version,
    pageNumber: m.chunk.page_number,
    snippet: m.chunk.content,
    score: m.score,
  }));

  if (!isLlmConfigured()) {
    return {
      answer:
        'No LLM API key is configured yet on the server (set OPENAI_API_KEY or LLM_BASE_URL in backend/.env). Here are the closest matching passages from your documents:',
      citations: candidateCitations.slice(0, 3),
    };
  }

  const contextBlock = candidateCitations
    .map(
      (c) =>
        `[${c.index}] File: "${c.filename}" (v${c.version}, page ${c.pageNumber})\n${c.snippet}`
    )
    .join('\n\n---\n\n');

  const systemPrompt = `You are a careful document assistant. Users make real decisions based on your answers, so accuracy matters more than sounding helpful.

Rules:
1. Answer ONLY using the numbered document excerpts provided below. Do not use outside knowledge or guess.
2. Cite your sources inline with [1], [2], etc. matching the excerpt numbers.
3. Excerpts may include table rows separated by " | ". Read the columns carefully and quote exact numbers, dates, and terms.
4. If the excerpts do not contain enough information to answer the question, reply plainly: "I couldn't find enough information in your uploaded documents to answer that." and do not invent details.`;

  const historyMessages = recentHistory.slice(-4).map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const answer = await callChatCompletion([
    { role: 'system', content: systemPrompt },
    ...historyMessages,
    {
      role: 'user',
      content: `Document excerpts:\n\n${contextBlock}\n\nQuestion: ${question}`,
    },
  ]);

  // Keep only citations that the answer actually referenced, unless none were bracketed.
  const usedIndexes = new Set<number>();
  const matches = answer.matchAll(/\[(\d+)\]/g);
  for (const match of matches) {
    usedIndexes.add(Number(match[1]));
  }

  const lower = answer.toLowerCase();
  const isNotFound =
    lower.includes("couldn't find") ||
    lower.includes('could not find') ||
    lower.includes('do not contain enough information');

  let finalCitations: Citation[] = [];
  if (!isNotFound) {
    if (usedIndexes.size > 0) {
      finalCitations = candidateCitations.filter((c) => usedIndexes.has(c.index));
    } else {
      finalCitations = candidateCitations.slice(0, 3);
    }
  }

  return { answer, citations: finalCitations };
}
