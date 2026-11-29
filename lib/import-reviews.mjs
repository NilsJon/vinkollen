import { setTimeout as pause } from 'node:timers/promises';
import { IMPORT_QUERY, pageFingerprint, vinlocusPage } from './vinlocus.mjs';
import { IntegrityError } from './review-store.mjs';

// Network calls are injectable so resume and failure behavior can be tested offline.
export async function importReviews({ store, maxPages = 3, pageSize = 50, fresh = false, retryInvalid = false,
  fetchPage = vinlocusPage, delayMs = 750, shouldStop = () => false, onProgress = () => {} }) {
  let run = fresh ? null : store.latest();
  if (run?.status === 'complete') return store.summary(run.id);
  if (run?.status === 'invalid' && !retryInvalid) throw new Error('Den senaste importen har ändrad källdata eller dubbletter. Använd --new eller --retry-invalid efter att orsaken undersökts.');
  if (run && (run.page_size !== pageSize || run.config !== JSON.stringify(IMPORT_QUERY))) {
    throw new Error('Importinställningarna skiljer sig från checkpointen. Använd samma inställningar eller --new.');
  }
  run ??= store.create(pageSize);
  let requests = 0;
  async function request(index) {
    if (requests++) await pause(delayMs);
    return fetchPage({ pageIndex: index, pageSize: run.page_size });
  }
  async function verifyBoundary(index) {
    const data = await request(index);
    if (data.total !== run.expected_total || pageFingerprint(data.reviews) !== store.page(run.id, index)?.fingerprint) {
      throw new IntegrityError(`Vinlocus sida ${index} har ändrats sedan den sparades. Starta om med --new.`);
    }
  }
  store.setState(run.id, 'running');
  try {
    if (run.next_page) {
      // Check both the start and the resume boundary before appending data.
      for (const index of new Set([0, run.next_page - 1])) await verifyBoundary(index);
    }
    let saved = 0;
    while (saved < maxPages && !shouldStop()
      && (run.expected_total === null || run.next_page * run.page_size < run.expected_total)) {
      const data = await request(run.next_page);
      run = store.savePage(run.id, run.next_page, data);
      saved++;
      onProgress(store.summary(run.id));
    }
    if (run.expected_total !== null && run.next_page * run.page_size >= run.expected_total) {
      for (const index of new Set([0, run.next_page - 1])) await verifyBoundary(index);
      const summary = store.summary(run.id);
      if (summary.processedRecords !== summary.expectedTotal) throw new IntegrityError('Importen täcker inte det rapporterade totalantalet.');
      store.setState(run.id, 'complete');
    } else {
      store.setState(run.id, 'paused');
    }
    return store.summary(run.id);
  } catch (error) {
    store.setState(run.id, error instanceof IntegrityError ? 'invalid' : 'paused', error.message);
    throw error;
  }
}
