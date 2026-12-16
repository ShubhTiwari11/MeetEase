import { logger } from '../utils/logger';

interface Job {
  label: string;
  run: () => Promise<unknown>;
  attempts: number;
  maxAttempts: number;
}

const queue: Job[] = [];
let running = 0;
const CONCURRENCY = 2;

export function enqueueJob(label: string, run: () => Promise<unknown>, maxAttempts = 2): void {
  queue.push({ label, run, attempts: 0, maxAttempts });
  pump();
}

function pump(): void {
  while (running < CONCURRENCY && queue.length) {
    const job = queue.shift()!;
    running++;
    job
      .run()
      .then(() => {
        logger.info(`[job] ${job.label} completed`);
      })
      .catch((err) => {
        job.attempts++;
        logger.warn(`[job] ${job.label} failed (attempt ${job.attempts}/${job.maxAttempts})`, err);
        if (job.attempts < job.maxAttempts) {
          setTimeout(() => {
            queue.push(job);
            pump();
          }, 1500 * job.attempts);
        } else {
          logger.error(`[job] ${job.label} exhausted retries`);
        }
      })
      .finally(() => {
        running--;
        pump();
      });
  }
}

export function jobStats() {
  return { queued: queue.length, running };
}
