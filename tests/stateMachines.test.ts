import { describe, expect, it } from 'vitest';
import { createAppError } from '../src/shared/result';
import {
  type ConversionJobState,
  type SaveState,
  transitionConversionState,
  transitionSaveState,
} from '../src/shared/stateMachines';

describe('SaveState machine', () => {
  it('follows valid lifecycle idle -> dirty -> saving -> saved', () => {
    const s0: SaveState = { status: 'idle' };
    const s1 = transitionSaveState(s0, { type: 'MARK_DIRTY', timestamp: 100 });
    expect(s1.ok).toBe(true);
    if (!s1.ok) return;
    expect(s1.value.status).toBe('dirty');

    const s2 = transitionSaveState(s1.value, { type: 'START_SAVE', timestamp: 200 });
    expect(s2.ok).toBe(true);
    if (!s2.ok) return;
    expect(s2.value.status).toBe('saving');

    const s3 = transitionSaveState(s2.value, { type: 'SAVE_SUCCEEDED', timestamp: 300 });
    expect(s3.ok).toBe(true);
    if (!s3.ok) return;
    expect(s3.value).toEqual({ status: 'saved', savedAt: 300 });
  });

  it('rejects invalid transitions such as SAVE_SUCCEEDED from idle', () => {
    const res = transitionSaveState(
      { status: 'idle' },
      { type: 'SAVE_SUCCEEDED', timestamp: 100 },
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('INVALID_TRANSITION');
  });

  it('allows retry from error state via START_SAVE', () => {
    const errState: SaveState = {
      status: 'error',
      error: createAppError('FILE_WRITE_FAILED', 'Disk full'),
      failedAt: 100,
    };
    const next = transitionSaveState(errState, { type: 'START_SAVE', timestamp: 200 });
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.value.status).toBe('saving');
  });
});

describe('ConversionJobState machine', () => {
  it('transitions idle -> validating -> processing -> completed', () => {
    const s0: ConversionJobState = { status: 'idle' };
    const s1 = transitionConversionState(s0, { type: 'VALIDATE', jobLabel: 'images-to-pdf' });
    expect(s1.ok).toBe(true);
    if (!s1.ok) return;

    const s2 = transitionConversionState(s1.value, {
      type: 'START_PROCESSING',
      progressPercent: 25,
    });
    expect(s2.ok).toBe(true);
    if (!s2.ok) return;

    const s3 = transitionConversionState(s2.value, {
      type: 'COMPLETE',
      outputPath: '/tmp/out.pdf',
      outputSizeBytes: 1024,
    });
    expect(s3.ok).toBe(true);
    if (!s3.ok) return;
    expect(s3.value.status).toBe('completed');
  });

  it('rejects COMPLETE directly from validating', () => {
    const s1: ConversionJobState = { status: 'validating', jobLabel: 'pdf-to-docx' };
    const res = transitionConversionState(s1, {
      type: 'COMPLETE',
      outputPath: '/tmp/out.docx',
      outputSizeBytes: 512,
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('INVALID_TRANSITION');
  });
});
