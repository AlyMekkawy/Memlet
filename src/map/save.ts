import type { MapDocument } from "../api/bindings/MapDocument";
import { messageOf } from "../api/campaign";
import { type Pending, QUIET, track } from "../state/autosave";

export const MAP_SAVE_DELAY = 800;

const time = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export class MapBuffer implements Pending {
  state = QUIET;
  private next: MapDocument | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private closed = false;
  private tracked: ReturnType<typeof track> | null = null;

  constructor(
    private readonly write: (map: MapDocument) => Promise<void>,
    private readonly onStatus: (text: string, failure: string) => void,
  ) {}

  open() {
    this.closed = false;
    this.tracked = track(this);
  }

  edit(map: MapDocument) {
    this.next = map;
    this.onStatus("Saving…", "");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush().catch(() => undefined), MAP_SAVE_DELAY);
  }

  flush = (): Promise<void> => {
    clearTimeout(this.timer);
    if (!this.running && !this.next) return Promise.resolve();
    this.running ??= this.save().finally(() => {
      this.running = null;
      this.leave();
    });
    return this.running;
  };

  close() {
    this.closed = true;
    void this.flush().catch(() => undefined);
    this.leave();
  }

  async forget(removing: () => Promise<unknown>) {
    await this.flush().catch(() => undefined);
    await removing();
    this.next = null;
    this.state = QUIET;
    this.tracked?.tell();
  }

  private leave() {
    if (this.closed && !this.running && !this.next) this.tracked?.drop();
  }

  private async save() {
    while (this.next) {
      const sending = this.next;
      this.next = null;
      try {
        await this.write(sending);
      } catch (e) {
        this.next ??= sending;
        this.state = { text: messageOf(e), failed: true };
        this.tracked?.tell();
        this.onStatus("Not saved", messageOf(e));
        throw e;
      }
    }
    this.state = QUIET;
    this.tracked?.tell();
    this.tracked?.saved();
    this.onStatus(`Saved ${time()}`, "");
  }
}
