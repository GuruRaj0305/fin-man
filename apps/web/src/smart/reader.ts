// One reader per Smart Activity screen. Keep the engine warm between dialogs.
type Progress = (label: string) => void;
async function start(report: Progress) {
  const { openWorker, scan } = await import('./image');
  return { worker: await openWorker(report), scan };
}

export class ScreenshotReader {
  private ready?: ReturnType<typeof start>;
  private idle?: ReturnType<typeof setTimeout>;
  private report?: Progress;
  private cancel?: () => void;

  private load() {
    return (this.ready ??= start((label) => this.report?.(label)));
  }

  private releaseLater() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(), 60_000);
  }

  warm() {
    if (this.cancel) return;
    const pending = this.load();
    this.releaseLater();
    // A failed prefetch must not block typing or the next file selection.
    void pending.catch(() => {
      if (this.ready === pending) this.close();
    });
  }

  close() {
    clearTimeout(this.idle);
    this.cancel?.();
    this.cancel = undefined;
    this.report = undefined;
    void this.ready?.then(
      ({ worker }) => worker.terminate(),
      () => {},
    );
    this.ready = undefined;
  }

  async scan(file: File, signal: AbortSignal, report: Progress) {
    signal.throwIfAborted();
    if (this.cancel) this.close();
    clearTimeout(this.idle);
    report('Loading the on-device reader…');
    const pending = this.load();
    this.report = report;
    // Terminating Tesseract alone leaves in-flight recognize() promises pending.
    const cancelled = new Promise<never>((_, reject) => {
      this.cancel = () => reject(signal.reason ?? new DOMException('Scan closed', 'AbortError'));
    });
    const abort = () => {
      if (this.ready === pending) this.close();
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      const { worker, scan } = await Promise.race([pending, cancelled]);
      signal.throwIfAborted();
      const checked = (label: string) => {
        // Do not restart the progress bar for each small verification crop.
        this.report = undefined;
        report(label);
      };
      const result = await Promise.race([scan(worker, file, signal, checked), cancelled]);
      this.releaseLater();
      return result;
    } catch (error) {
      if (this.ready === pending) this.close();
      throw error;
    } finally {
      signal.removeEventListener('abort', abort);
      if (this.ready === pending) {
        this.cancel = undefined;
        this.report = undefined;
      }
    }
  }
}
