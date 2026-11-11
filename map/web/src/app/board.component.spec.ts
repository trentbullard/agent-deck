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

  function create(initial: Board | null) {
    board = signal(initial);
    TestBed.configureTestingModule({
      providers: [{ provide: BoardService, useValue: { board } }],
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
});
