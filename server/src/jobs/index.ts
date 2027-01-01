import { Queue, Worker, type Job } from 'bullmq';
import { redis } from '../plugins/redis.js';
import { checkPriceAlerts, sendDailySummaries } from '../services/notifications.js';

const QUEUE_NAME = 'notifications';

/** 排程設定；時區必須明確指定，容器預設為 UTC */
export const SCHEDULES = {
  'daily-summary': { pattern: '30 16 * * 1-5', tz: 'Asia/Taipei' }, // 台灣時間平日 16:30
  'price-alerts': { every: 60_000 }, // 每 60 秒巡檢一次
} as const;

let queue: Queue | undefined;
let worker: Worker | undefined;

/**
 * 註冊排程任務並啟動 Worker
 */
export async function initializeScheduledJobs() {
  queue = new Queue(QUEUE_NAME, { connection: redis as any });
  worker = new Worker(
    QUEUE_NAME,
    async (job: Job) => {
      if (job.name === 'daily-summary') await sendDailySummaries();
      else if (job.name === 'price-alerts') await checkPriceAlerts();
    },
    { connection: redis as any }
  );
  worker.on('failed', (job, err) => {
    console.error(`[BullMQ Job ${job?.id} Failed]:`, err.message);
  });
  worker.on('error', (err) => console.error('[BullMQ Worker Error]:', err.message));

  try {
    // 舊版排程（沒有時區）仍留在 Redis，不清掉會在錯誤的時間多推播一次
    for (const job of await queue.getRepeatableJobs()) {
      if (!(job.key in SCHEDULES)) await queue.removeRepeatableByKey(job.key);
    }
    for (const [name, repeat] of Object.entries(SCHEDULES)) {
      await queue.upsertJobScheduler(name, repeat, { name });
    }
    console.log('[BullMQ] Scheduled background jobs registered successfully.');
  } catch (err: any) {
    console.warn('[BullMQ Schedule warn]:', err.message);
  }
}

export async function closeScheduledJobs() {
  await worker?.close();
  await queue?.close();
}
