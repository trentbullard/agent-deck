import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { BoardService } from './board.service';
import { SessionCardComponent } from './session-card.component';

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
}
