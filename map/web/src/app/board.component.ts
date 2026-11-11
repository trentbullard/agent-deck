import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { SessionStatus } from '../../../shared/board';
import { SESSION_PILL, SESSION_STATUSES, sessionLabel } from './board-text';
import { BoardService } from './board.service';
import { SessionCardComponent } from './session-card.component';

const HIDDEN_KEY = 'agent-deck-map.hidden-statuses';

/** The statuses the viewer hid last time; nothing hidden when the saved value is missing or unreadable. */
function loadHidden(): ReadonlySet<SessionStatus> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
    if (!Array.isArray(saved)) return new Set();
    return new Set(SESSION_STATUSES.filter((s) => saved.includes(s)));
  } catch {
    return new Set();
  }
}

function saveHidden(hidden: ReadonlySet<SessionStatus>): void {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden]));
  } catch {
    // storage blocked (private window, cleared site data): the filter still works for this visit
  }
}

@Component({
  selector: 'app-board',
  imports: [SessionCardComponent],
  templateUrl: './board.component.html',
  styleUrl: './board.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BoardComponent {
  private readonly service = inject(BoardService);
  protected readonly sessions = computed(() => this.service.board()?.sessions ?? []);
  protected readonly loaded = computed(() => this.service.board() !== null);
  protected readonly disconnected = computed(() => this.loaded() && !this.service.connected());
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  protected readonly hidden = signal<ReadonlySet<SessionStatus>>(loadHidden());
  protected readonly visible = computed(() =>
    this.sessions().filter((card) => !this.hidden().has(card.status)),
  );
  protected readonly filters = computed(() => {
    const sessions = this.sessions();
    const hidden = this.hidden();
    return SESSION_STATUSES.map((status) => ({
      status,
      label: sessionLabel(status, null),
      pill: SESSION_PILL[status],
      count: sessions.filter((card) => card.status === status).length,
      shown: !hidden.has(status),
    }));
  });
  protected readonly now = signal(Date.now());

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected toggle(id: string): void {
    this.expanded.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected toggleStatus(status: SessionStatus): void {
    const next = new Set(this.hidden());
    if (!next.delete(status)) next.add(status);
    this.hidden.set(next);
    saveHidden(next);
  }

  protected showAll(): void {
    this.hidden.set(new Set());
    saveHidden(new Set());
  }
}
