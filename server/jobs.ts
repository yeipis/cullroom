export type JobType = 'scan' | 'analyze' | 'import-scan' | 'import-run' | 'ai-names';
export type JobStatus = 'running' | 'done' | 'error';

export interface JobRecord {
  id: string;
  type: JobType;
  phase: string;
  progress: number;
  total: number;
  status: JobStatus;
  message?: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  result?: unknown;
}

export interface JobContext {
  setPhase(phase: string, total?: number): void;
  setProgress(progress: number, total?: number, message?: string): void;
}

export class JobManager {
  private jobs: JobRecord[] = [];
  private seq = 1;

  getJobs(): JobRecord[] {
    return [...this.jobs].reverse();
  }

  getJob(id: string): JobRecord | undefined {
    return this.jobs.find((j) => j.id === id);
  }

  hasRunning(types?: JobType[]): boolean {
    return this.jobs.some((j) => j.status === 'running' && (!types || types.includes(j.type)));
  }

  startJob<T>(
    type: JobType,
    initialPhase: string,
    runner: (ctx: JobContext) => Promise<T>,
  ): JobRecord {
    const id = `job-${this.seq++}-${Date.now()}`;
    const record: JobRecord = {
      id,
      type,
      phase: initialPhase,
      progress: 0,
      total: 0,
      status: 'running',
      startedAt: Date.now(),
    };
    this.jobs.push(record);
    if (this.jobs.length > 30) {
      this.jobs.shift();
    }

    const ctx: JobContext = {
      setPhase: (phase: string, total?: number) => {
        record.phase = phase;
        if (typeof total === 'number') record.total = total;
        record.progress = 0;
      },
      setProgress: (progress: number, total?: number, message?: string) => {
        record.progress = progress;
        if (typeof total === 'number') record.total = total;
        if (message !== undefined) record.message = message;
      },
    };

    void runner(ctx)
      .then((result) => {
        record.status = 'done';
        record.result = result;
        record.finishedAt = Date.now();
        if (record.total > 0 && record.progress < record.total) {
          record.progress = record.total;
        }
      })
      .catch((err: unknown) => {
        record.status = 'error';
        record.error = err instanceof Error ? err.message : String(err);
        record.finishedAt = Date.now();
      });

    return record;
  }
}
