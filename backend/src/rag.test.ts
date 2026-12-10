import assert from 'node:assert/strict';
import test from 'node:test';
import { chunkPages, reconstructPageLines } from './parser.js';
import { scoreChunksHybrid, type StoredChunk } from './rag.js';

test('reconstructPageLines keeps table columns together on one row', () => {
  const text = reconstructPageLines([
    { str: 'Plan', x: 50, y: 700, width: 25 },
    { str: 'Monthly Price', x: 200, y: 700, width: 60 },
    { str: 'Starter', x: 50, y: 680, width: 35 },
    { str: '$29', x: 200, y: 680, width: 20 },
  ]);

  assert.equal(text, 'Plan | Monthly Price\nStarter | $29');
});

test('chunkPages preserves page numbers and overlaps lines', () => {
  const chunks = chunkPages(
    [
      {
        pageNumber: 2,
        text: 'Line one\nLine two\nLine three\nLine four\nLine five',
      },
    ],
    22,
    1
  );

  assert.ok(chunks.length >= 2);
  assert.equal(chunks[0].pageNumber, 2);
  assert.ok(chunks[0].content.includes('Line one'));
});

test('scoreChunksHybrid ranks matching table row first and returns empty for unrelated query', () => {
  const chunks: StoredChunk[] = [
    {
      id: '1',
      document_id: 'd1',
      filename: 'sla.pdf',
      version: 1,
      page_number: 3,
      content: 'Tier | Uptime Guarantee | Response Time\nEnterprise | 99.95% | 15 minutes',
      embedding: null,
    },
    {
      id: '2',
      document_id: 'd1',
      filename: 'sla.pdf',
      version: 1,
      page_number: 1,
      content: 'General definitions and overview of customer onboarding steps.',
      embedding: null,
    },
  ];

  const hits = scoreChunksHybrid('Enterprise uptime guarantee', chunks, null, 3);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].chunk.id, '1');

  const misses = scoreChunksHybrid('blueberry muffin recipe', chunks, null, 3);
  assert.equal(misses.length, 0);
});
