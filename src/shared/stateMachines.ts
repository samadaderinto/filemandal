import { type AppError, createAppError, err, ok, type Result } from './result';

export type WorkspaceSection =
  | 'home'
  | 'docs'
  | 'slides'
  | 'sheets'
  | 'whiteboard'
  | 'notes'
  | 'kanban'
  | 'diagrams'
  | 'calendar'
  | 'pdf'
  | 'reader'
  | 'converter'
  | 'organizer'
  | 'study';

export type WhiteboardTool =
  | 'select'
  | 'pan'
  | 'rectangle'
  | 'ellipse'
  | 'diamond'
  | 'arrow'
  | 'line'
  | 'pen'
  | 'text'
  | 'frame'
  | 'laser'
  | 'eraser';

export type SaveState =
  | { readonly status: 'idle' }
  | { readonly status: 'dirty'; readonly pendingSince: number }
  | { readonly status: 'saving'; readonly startedAt: number }
  | { readonly status: 'saved'; readonly savedAt: number }
  | { readonly status: 'error'; readonly error: AppError; readonly failedAt: number };

export type SaveEvent =
  | { readonly type: 'MARK_DIRTY'; readonly timestamp: number }
  | { readonly type: 'START_SAVE'; readonly timestamp: number }
  | { readonly type: 'SAVE_SUCCEEDED'; readonly timestamp: number }
  | { readonly type: 'SAVE_FAILED'; readonly error: AppError; readonly timestamp: number }
  | { readonly type: 'RESET' };

export function transitionSaveState(
  current: SaveState,
  event: SaveEvent,
): Result<SaveState, AppError> {
  switch (event.type) {
    case 'RESET':
      return ok({ status: 'idle' });

    case 'MARK_DIRTY': {
      if (current.status === 'saving') {
        return err(
          createAppError(
            'INVALID_TRANSITION',
            'Cannot mark dirty while a save operation is actively in flight.',
          ),
        );
      }
      return ok({ status: 'dirty', pendingSince: event.timestamp });
    }

    case 'START_SAVE': {
      if (current.status !== 'dirty' && current.status !== 'error') {
        return err(
          createAppError(
            'INVALID_TRANSITION',
            `Cannot start save from "${current.status}" state.`,
          ),
        );
      }
      return ok({ status: 'saving', startedAt: event.timestamp });
    }

    case 'SAVE_SUCCEEDED': {
      if (current.status !== 'saving') {
        return err(
          createAppError(
            'INVALID_TRANSITION',
            `Cannot complete save from "${current.status}" state.`,
          ),
        );
      }
      return ok({ status: 'saved', savedAt: event.timestamp });
    }

    case 'SAVE_FAILED': {
      if (current.status !== 'saving') {
        return err(
          createAppError(
            'INVALID_TRANSITION',
            `Cannot fail save from "${current.status}" state.`,
          ),
        );
      }
      return ok({
        status: 'error',
        error: event.error,
        failedAt: event.timestamp,
      });
    }
  }
}

export type ConversionJobState =
  | { readonly status: 'idle' }
  | { readonly status: 'validating'; readonly jobLabel: string }
  | { readonly status: 'processing'; readonly jobLabel: string; readonly progressPercent: number }
  | { readonly status: 'completed'; readonly jobLabel: string; readonly outputPath: string; readonly outputSizeBytes: number }
  | { readonly status: 'failed'; readonly jobLabel: string; readonly error: AppError };

export type ConversionJobEvent =
  | { readonly type: 'VALIDATE'; readonly jobLabel: string }
  | { readonly type: 'START_PROCESSING'; readonly progressPercent: number }
  | { readonly type: 'UPDATE_PROGRESS'; readonly progressPercent: number }
  | { readonly type: 'COMPLETE'; readonly outputPath: string; readonly outputSizeBytes: number }
  | { readonly type: 'FAIL'; readonly error: AppError }
  | { readonly type: 'RESET' };

export function transitionConversionState(
  current: ConversionJobState,
  event: ConversionJobEvent,
): Result<ConversionJobState, AppError> {
  switch (event.type) {
    case 'RESET':
      return ok({ status: 'idle' });

    case 'VALIDATE': {
      if (current.status === 'validating' || current.status === 'processing') {
        return err(
          createAppError(
            'INVALID_TRANSITION',
            `Cannot start validation while job is "${current.status}".`,
          ),
        );
      }
      return ok({ status: 'validating', jobLabel: event.jobLabel });
    }

    case 'START_PROCESSING': {
      if (current.status !== 'validating') {
        return err(
          createAppError(
            'INVALID_TRANSITION',
            `Cannot start processing from "${current.status}" state.`,
          ),
        );
      }
      return ok({
        status: 'processing',
        jobLabel: current.jobLabel,
        progressPercent: Math.max(0, Math.min(100, event.progressPercent)),
      });
    }

    case 'UPDATE_PROGRESS': {
      if (current.status !== 'processing') {
        return err(
          createAppError(
            'INVALID_TRANSITION',
            `Cannot update progress from "${current.status}" state.`,
          ),
        );
      }
      return ok({
        status: 'processing',
        jobLabel: current.jobLabel,
        progressPercent: Math.max(0, Math.min(100, event.progressPercent)),
      });
    }

    case 'COMPLETE': {
      if (current.status !== 'processing') {
        return err(
          createAppError(
            'INVALID_TRANSITION',
            `Cannot complete conversion from "${current.status}" state.`,
          ),
        );
      }
      return ok({
        status: 'completed',
        jobLabel: current.jobLabel,
        outputPath: event.outputPath,
        outputSizeBytes: event.outputSizeBytes,
      });
    }

    case 'FAIL': {
      if (current.status !== 'validating' && current.status !== 'processing') {
        return err(
          createAppError(
            'INVALID_TRANSITION',
            `Cannot fail conversion from "${current.status}" state.`,
          ),
        );
      }
      return ok({
        status: 'failed',
        jobLabel: current.jobLabel,
        error: event.error,
      });
    }
  }
}

export type PdfToolMode =
  | 'view'
  | 'annotate-text'
  | 'highlight'
  | 'draw'
  | 'insert-image'
  | 'redact'
  | 'whiteout'
  | 'draw-rect'
  | 'draw-arrow'
  | 'crop';

export type StudyIndexState =
  | { readonly status: 'idle'; readonly rootDir: string }
  | { readonly status: 'indexing'; readonly rootDir: string; readonly startedAt: number }
  | { readonly status: 'ready'; readonly rootDir: string; readonly indexedDocs: number; readonly totalPages: number }
  | { readonly status: 'error'; readonly rootDir: string; readonly error: AppError };

export type StudyIndexEvent =
  | { readonly type: 'START_INDEX'; readonly rootDir: string; readonly timestamp: number }
  | { readonly type: 'INDEX_SUCCEEDED'; readonly rootDir: string; readonly indexedDocs: number; readonly totalPages: number }
  | { readonly type: 'INDEX_FAILED'; readonly rootDir: string; readonly error: AppError }
  | { readonly type: 'RESET'; readonly rootDir: string };

export function transitionStudyIndexState(
  current: StudyIndexState,
  event: StudyIndexEvent,
): Result<StudyIndexState> {
  switch (event.type) {
    case 'RESET':
      return ok({ status: 'idle', rootDir: event.rootDir });

    case 'START_INDEX':
      if (current.status === 'indexing') {
        return err(createAppError('INVALID_TRANSITION', 'Study index is already running.'));
      }
      return ok({ status: 'indexing', rootDir: event.rootDir, startedAt: event.timestamp });

    case 'INDEX_SUCCEEDED':
      return ok({
        status: 'ready',
        rootDir: event.rootDir,
        indexedDocs: event.indexedDocs,
        totalPages: event.totalPages,
      });

    case 'INDEX_FAILED':
      return ok({
        status: 'error',
        rootDir: event.rootDir,
        error: event.error,
      });
  }
}
