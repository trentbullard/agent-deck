import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Board, SessionCard, SessionStatus } from '../../../shared/board';
import { BoardComponent } from './board.component';
import { BoardService } from './board.service';

const NOW = 1_800_000_000_000;

function session(id: string, over: Partial<SessionCard> = {}): SessionCard {
  return {
    id, name: `name-${id}`, title: null, folder: 'proj', status: 'working', rawStatus: null,
    directory: 'C:\\w\\proj', entrypoint: null, lastPromptAt: NOW - 60_000, lastActivityAt: NOW, workingAgents: 1,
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

  it('resume info is collapsed and holds the session id and directory', async () => {
    const f = create(boardOf(session('abc-123')));
    const info = el(f).querySelector('app-session-card details.resume') as HTMLDetailsElement;
    expect(info.open).toBe(false);
    expect(info.querySelector('summary')?.textContent).toContain('Resume info');
    const values = [...info.querySelectorAll('dd')].map((d) => d.textContent?.trim());
    expect(values).toEqual(['abc-123', 'C:\\w\\proj']);
    info.querySelector('summary')!.click();
    await f.whenStable();
    f.detectChanges();
    expect(info.open).toBe(true);
    expect(el(f).querySelectorAll('app-agent-row').length).toBe(0);
  });

  it('resume info says when the directory is unknown', () => {
    const f = create(boardOf(session('1', { directory: null })));
    const values = [...el(f).querySelectorAll('details.resume dd')].map((d) => d.textContent?.trim());
    expect(values).toEqual(['1', 'unknown']);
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
    const text = el(f).querySelector('.grid')?.textContent ?? '';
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
    const pills = [...el(f).querySelectorAll('app-session-card .st')] as HTMLElement[];
    expect(pills.map((p) => p.getAttribute('title'))).toEqual(['paused', '']);
  });

  describe('status filters', () => {
    const KEY = 'agent-deck-map.hidden-statuses';
    const LABELS = [
      'Working', 'Waiting on you', 'Ended · resumable', 'One-shot · Running',
      'One-shot · Finished', 'One-shot · Failed', 'Running · other',
    ];
    const chips = (f: { nativeElement: unknown }) =>
      [...el(f).querySelectorAll('.filters button[aria-pressed]')] as HTMLButtonElement[];
    const chip = (f: { nativeElement: unknown }, label: string) =>
      chips(f).find((b) => b.querySelector('.label')?.textContent?.trim() === label)!;
    const shown = (f: { nativeElement: unknown }) =>
      [...el(f).querySelectorAll('app-session-card .name')].map((n) => n.textContent?.trim());
    async function click(f: { whenStable(): Promise<unknown>; detectChanges(): void }, b: HTMLElement) {
      b.click();
      await f.whenStable();
      f.detectChanges();
    }
    const mixed = () =>
      boardOf(
        session('1', { status: 'working' }),
        session('2', { status: 'waiting' }),
        session('3', { status: 'ended' }),
        session('4', { status: 'working' }),
      );

    beforeEach(() => localStorage.clear());
    afterEach(() => localStorage.clear());

    it('offers every status with its session count, all shown at first', () => {
      const f = create(mixed());
      const all = chips(f);
      expect(all.map((b) => b.querySelector('.label')?.textContent?.trim())).toEqual(LABELS);
      expect(all.map((b) => b.querySelector('.n')?.textContent?.trim())).toEqual(
        ['2', '1', '1', '0', '0', '0', '0'],
      );
      expect(all.map((b) => b.getAttribute('aria-pressed'))).toEqual(LABELS.map(() => 'true'));
      expect(shown(f)).toEqual(['name-1', 'name-2', 'name-3', 'name-4']);
    });

    it('clicking a status hides its sessions, clicking it again shows them', async () => {
      const f = create(mixed());
      await click(f, chip(f, 'Working'));
      expect(shown(f)).toEqual(['name-2', 'name-3']);
      expect(chip(f, 'Working').getAttribute('aria-pressed')).toBe('false');
      expect(chip(f, 'Waiting on you').getAttribute('aria-pressed')).toBe('true');
      await click(f, chip(f, 'Working'));
      expect(shown(f)).toEqual(['name-1', 'name-2', 'name-3', 'name-4']);
      expect(chip(f, 'Working').getAttribute('aria-pressed')).toBe('true');
    });

    it('a session that moves into a hidden status leaves the board', async () => {
      const f = create(mixed());
      await click(f, chip(f, 'Ended · resumable'));
      board.set(boardOf(
        session('1', { status: 'ended' }),
        session('2', { status: 'waiting' }),
        session('3', { status: 'working' }),
      ));
      await f.whenStable();
      f.detectChanges();
      expect(shown(f)).toEqual(['name-2', 'name-3']);
    });

    it('hidden statuses are remembered across a reload', async () => {
      const first = create(mixed());
      await click(first, chip(first, 'Ended · resumable'));
      TestBed.resetTestingModule();
      const f = create(mixed());
      expect(shown(f)).toEqual(['name-1', 'name-2', 'name-4']);
      expect(chip(f, 'Ended · resumable').getAttribute('aria-pressed')).toBe('false');
    });

    it('an unreadable saved setting shows everything', () => {
      localStorage.setItem(KEY, '{not json');
      const f = create(mixed());
      expect(shown(f)).toEqual(['name-1', 'name-2', 'name-3', 'name-4']);
    });

    it('when every session is hidden it says so, and Show all brings them back', async () => {
      const f = create(boardOf(session('1', { status: 'waiting' })));
      expect(el(f).querySelector('.filters .reset')).toBeNull();
      await click(f, chip(f, 'Waiting on you'));
      expect(shown(f)).toEqual([]);
      expect(el(f).textContent).toContain('Every session is hidden by the status filters.');
      expect(el(f).textContent).not.toContain('Nothing ran in the last 24 hours.');
      await click(f, el(f).querySelector('.filters .reset') as HTMLElement);
      expect(shown(f)).toEqual(['name-1']);
      expect(el(f).querySelector('.filters .reset')).toBeNull();
    });

    it('there are no filters before a board arrives', () => {
      const f = create(null);
      expect(el(f).querySelector('.filters')).toBeNull();
    });

    it('an empty board has no filters', () => {
      const f = create(boardOf());
      expect(el(f).querySelector('.filters')).toBeNull();
    });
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
