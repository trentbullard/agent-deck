import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Board } from '../../../shared/board';

@Injectable({ providedIn: 'root' })
export class BoardService {
  private readonly state = signal<Board | null>(null);
  readonly board = this.state.asReadonly();

  constructor() {
    // The browser reconnects an EventSource on its own; the server sends the current board on connect.
    const source = new EventSource('/api/events');
    source.onmessage = (event: MessageEvent<string>) => {
      try {
        this.state.set(JSON.parse(event.data) as Board);
      } catch {
        // ignore a malformed message; the next one replaces it
      }
    };
    inject(DestroyRef).onDestroy(() => source.close());
  }
}
