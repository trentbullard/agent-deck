import { TestBed } from '@angular/core/testing';
import { Board } from '../../../shared/board';
import { BoardService } from './board.service';

class FakeEventSource {
  static last: FakeEventSource | null = null;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  closed = false;

  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }

  close(): void {
    this.closed = true;
  }
}

const BOARD: Board = { generatedAt: 1, sessions: [] };

describe('BoardService', () => {
  let service: BoardService;
  let source: FakeEventSource;

  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
    service = TestBed.inject(BoardService);
    source = FakeEventSource.last!;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('listens to the events endpoint and starts disconnected', () => {
    expect(source.url).toBe('/api/events');
    expect(service.connected()).toBe(false);
  });

  it('open and error drive the connected signal', () => {
    source.onopen!(new Event('open'));
    expect(service.connected()).toBe(true);
    source.onerror!(new Event('error'));
    expect(service.connected()).toBe(false);
  });

  it('a message sets the board and marks the connection live', () => {
    source.onerror!(new Event('error'));
    source.onmessage!(new MessageEvent('message', { data: JSON.stringify(BOARD) }));
    expect(service.board()).toEqual(BOARD);
    expect(service.connected()).toBe(true);
  });
});
