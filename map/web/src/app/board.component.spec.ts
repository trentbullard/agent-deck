import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Board, SessionCard, SessionStatus } from '../../../shared/board';
import { BoardComponent } from './board.component';
import { BoardService } from './board.service';

const NOW = 1_800_000_000_000;

function session(id: string, over: Partial<SessionCard> = {}): SessionCard {
  return {
    id, name: `name-${id}`, title: null, folder: 'proj', status: 'working', rawStatus: null,
    entrypoint: null, lastPromptAt: NOW - 60_000, lastActivityAt: NOW, workingAgents: 1,
    agents: [{
      id: `${id}-a`, type: 'Explore', description: 'Look around', status: 'working',
      lastAction: 'first action', lastActivityAt: NOW - 120_000,
    }],
    ...over,
  };
}

function boardOf(...sessions: SessionCard[]): Board {
  return { generatedAt: NOW, sessions };
}

describe('BoardComponent', () => {
  let board: WritableSignal<Board | null>;
  let connected: WritableSignal<boolean>;

  function create(initial: Board | null, live = true) {
    board = signal(initial);
    connected = signal(live);
    TestBed.configureTestingModule({
      providers: [{ provide: BoardService, useValue: { board, connected } }],
    });
    const fixture = TestBed.createComponent(BoardComponent);
    fixture.detectChanges();
    return fixture;
  }
  const el = (f: { nativeElement: unknown }) => f.nativeElement as HTMLElement;

  it('cards start collapsed', () => {
    const f = create(boardOf(session('1'), session('2')));
    expect(el(f).querySelectorAll('app-session-card').length).toBe(2);
    expect(el(f).querySelectorAll('app-agent-row').length).toBe(0);
  });

  it('clicking a card shows its agents', async () => {
    const f = create(boardOf(session('1'), session('2')));
    (el(f).querySelector('app-session-card button') as HTMLButtonElement).click();
    await f.whenStable();
    f.detectChanges();
    expect(el(f).querySelectorAll('app-agent-row').length).toBe(1);
    expect(el(f).textContent).toContain('Explore');
    expect(el(f).textContent).toContain('first action');
  });

  it('an opened card stays open when a new board arrives', async () => {
    const f = create(boardOf(session('1')));
    (el(f).querySelector('app-session-card button') as HTMLButtonElement).click();
    await f.whenStable();
    f.detectChanges();
    const s = session('1');
    s.agents = [{ ...s.agents[0], lastAction: 'second action' }];
    board.set(boardOf(s));
    await f.whenStable();
    f.detectChanges();
    expect(el(f).querySelectorAll('app-agent-row').length).toBe(1);
    expect(el(f).textContent).toContain('second action');
    expect(el(f).textContent).not.toContain('first action');
  });

  it('empty board shows the empty-state text', () => {
    const f = create(boardOf());
    expect(el(f).textContent).toContain('Nothing ran in the last 24 hours.');
  });

  it('status pills show their labels', () => {
    const cases: [SessionStatus, string][] = [
      ['working', 'Working'],
      ['waiting', 'Waiting on you'],
      ['ended', 'Ended · resumable'],
      ['oneshot-running', 'One-shot · Running'],
      ['oneshot-finished', 'One-shot · Finished'],
      ['oneshot-failed', 'One-shot · Failed'],
    ];
    const f = create(
      boardOf(
        ...cases.map(([status], i) => session(String(i), { status, workingAgents: 0, agents: [] })),
        session('x', { status: 'running-other', rawStatus: 'paused', agents: [] }),
      ),
    );
    const text = el(f).textContent ?? '';
    for (const [, label] of cases) expect(text).toContain(label);
    expect(text).toContain('Running · paused');
  });

  it('the status pill carries the raw status as its title', () => {
    const f = create(
      boardOf(
        session('x', { status: 'running-other', rawStatus: 'paused', agents: [] }),
        session('y', { status: 'ended', rawStatus: null, agents: [] }),
      ),
    );
    const pills = [...el(f).querySelectorAll('.st')] as HTMLElement[];
    expect(pills.map((p) => p.getAttribute('title'))).toEqual(['paused', '']);
  });

  describe('connection banner', () => {
    const BANNER = 'Disconnected — waiting for the deck…';

    it('is absent while connected', () => {
      const f = create(boardOf(session('1')));
      expect(el(f).textContent).not.toContain(BANNER);
      expect(el(f).querySelector('.grid')!.classList).not.toContain('faded');
    });

    it('is absent before any board has been shown', () => {
      const f = create(null, false);
      expect(el(f).textContent).not.toContain(BANNER);
    });

    it('appears above a faded grid when the connection drops', async () => {
      const f = create(boardOf(session('1')));
      connected.set(false);
      await f.whenStable();
      f.detectChanges();
      const banner = el(f).querySelector('.banner') as HTMLElement;
      expect(banner.textContent?.trim()).toBe(BANNER);
      const grid = el(f).querySelector('.grid') as HTMLElement;
      expect(grid.classList).toContain('faded');
      expect(banner.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('goes away when the connection comes back', async () => {
      const f = create(boardOf(session('1')), false);
      expect(el(f).textContent).toContain(BANNER);
      connected.set(true);
      await f.whenStable();
      f.detectChanges();
      expect(el(f).textContent).not.toContain(BANNER);
      expect(el(f).querySelector('.grid')!.classList).not.toContain('faded');
    });
  });
});
