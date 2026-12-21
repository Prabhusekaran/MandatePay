import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/**
 * The daily limit on AI use by visitors without a key (security section, T3).
 * Counts are kept in one small file per day (UTC) in the app's S3 bucket. Two
 * visitors at the same moment cannot both take the last run: every write only
 * succeeds if nobody else wrote in between, otherwise it is tried again.
 * With no bucket connected, visitors cannot start AI runs at all.
 */
export const PUBLIC_LIMITS = { runs_per_day: 10, answers_per_day: 150 } as const;
export type Counts = { runs: number; answers: number };
export type Take = { ok: boolean; counts: Counts; reason?: string };

export interface DailyLimit {
  readonly enabled: boolean;
  peek(now?: Date): Promise<Counts>;
  take(kind: "run" | "answer", now?: Date): Promise<Take>;
}

const dayOf = (now: Date) => now.toISOString().slice(0, 10);

export class NoLimitStore implements DailyLimit {
  readonly enabled = false;
  async peek(): Promise<Counts> {
    return { runs: 0, answers: 0 };
  }
  async take(): Promise<Take> {
    return { ok: false, counts: await this.peek(), reason: "Live runs for visitors are not switched on yet." };
  }
}

type Send = (command: GetObjectCommand | PutObjectCommand) => Promise<unknown>;

export class S3DailyLimit implements DailyLimit {
  readonly enabled = true;
  constructor(
    private readonly bucket: string,
    private readonly send: Send,
  ) {}

  private key(now: Date) {
    return `daily-limits/${dayOf(now)}.json`;
  }

  private async read(now: Date): Promise<{ counts: Counts; etag: string | null }> {
    try {
      const out = (await this.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.key(now) }))) as {
        Body?: { transformToString(): Promise<string> };
        ETag?: string;
      };
      const parsed = JSON.parse((await out.Body?.transformToString()) ?? "{}") as Partial<Counts>;
      return { counts: { runs: Number(parsed.runs) || 0, answers: Number(parsed.answers) || 0 }, etag: out.ETag ?? null };
    } catch (e) {
      const name = (e as { name?: string }).name;
      if (name === "NoSuchKey" || name === "NotFound") return { counts: { runs: 0, answers: 0 }, etag: null };
      throw e;
    }
  }

  async peek(now: Date = new Date()): Promise<Counts> {
    return (await this.read(now)).counts;
  }

  async take(kind: "run" | "answer", now: Date = new Date()): Promise<Take> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { counts, etag } = await this.read(now);
      if (kind === "run" && counts.runs >= PUBLIC_LIMITS.runs_per_day) return { ok: false, counts, reason: "Today's live runs for visitors are used up." };
      if (counts.answers >= PUBLIC_LIMITS.answers_per_day) return { ok: false, counts, reason: "Today's AI budget for visitors is used up." };
      const next: Counts = kind === "run" ? { ...counts, runs: counts.runs + 1 } : { ...counts, answers: counts.answers + 1 };
      try {
        await this.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: this.key(now),
            Body: JSON.stringify(next),
            ContentType: "application/json",
            ...(etag ? { IfMatch: etag } : { IfNoneMatch: "*" }),
          }),
        );
        return { ok: true, counts: next };
      } catch (e) {
        const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
        if (status === 412 || status === 409) continue; // someone else wrote in between: read again
        throw e;
      }
    }
    return { ok: false, counts: await this.peek(now), reason: "Too many visitors at once. Try again in a moment." };
  }
}

let limiter: { id: string; limit: DailyLimit } | null = null;
/** The S3 bucket comes from the Amplify integration's variables. */
export function dailyLimit(env: NodeJS.ProcessEnv = process.env): DailyLimit {
  const bucket = env.BUCKET_NAME;
  const region = env.BUCKET_REGION;
  if (!bucket || !region) return new NoLimitStore();
  const id = `${region}/${bucket}`;
  if (limiter?.id !== id) {
    const client = new S3Client({ region, maxAttempts: 3 });
    limiter = { id, limit: new S3DailyLimit(bucket, (c) => client.send(c as never)) };
  }
  return limiter.limit;
}
