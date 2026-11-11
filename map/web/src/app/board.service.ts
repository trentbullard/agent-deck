import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Board } from '../../../shared/board';

@Injectable({ providedIn: 'root' })
export class BoardService {
  private readonly state = signal<Board | null>(null);
  private readonly live = signal(false);
  readonly board = this.state.asReadonly();
  /** False while the event stream is down, e.g. after the deck (and the service) went away. */
  readonly connected = this.live.asReadonly();

  constructor() {
    // The browser reconnects an EventSource on its own; the server sends the current board on connect.
    const source = new EventSource('/api/events');
    source.onopen = () => this.live.set(true);
    source.onerror = () => this.live.set(false);
    source.onmessage = (event: MessageEvent<string>) => {
      this.live.set(true);
      try {
        this.state.set(JSON.parse(event.data) as Board);
      } catch {
        // ignore a malformed message; the next one replaces it
      }
    };
    inject(DestroyRef).onDestroy(() => source.close());
  }
}
