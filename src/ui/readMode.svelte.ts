// Reading mode choice, stored per device. The filter is a CSS variable on <html> used by the PDF canvas only (no re-render).
import { parseReadMode, READ_FILTER, type ReadMode } from "../core/readMode";

const KEY = "nito.readMode";

class ReadModeState {
  mode = $state<ReadMode>("normal");

  constructor() {
    try {
      this.mode = parseReadMode(localStorage.getItem(KEY));
    } catch {
      /* storage blocked: Normal */
    }
    this.apply();
  }

  set(m: ReadMode): void {
    this.mode = m;
    this.apply();
    try {
      localStorage.setItem(KEY, m);
    } catch {
      /* lasts for this session only */
    }
  }

  private apply(): void {
    document.documentElement.style.setProperty("--read-filter", READ_FILTER[this.mode]);
    document.documentElement.dataset.readMode = this.mode;
  }
}

export const readMode = new ReadModeState();
