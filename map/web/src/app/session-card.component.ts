import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { SessionCard, SessionStatus } from '../../../shared/board';
import { agentCountText, relativeTime, sessionLabel } from './board-text';
import { AgentRowComponent } from './agent-row.component';

const PILL: Record<SessionStatus, string> = {
  working: 'busy',
  waiting: 'idle',
  ended: 'resum',
  'oneshot-running': 'busy',
  'oneshot-finished': 'done',
  'oneshot-failed': 'stop',
  'running-other': 'other',
};

@Component({
  selector: 'app-session-card',
  imports: [AgentRowComponent],
  templateUrl: './session-card.component.html',
  styleUrl: './session-card.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionCardComponent {
  readonly card = input.required<SessionCard>();
  readonly open = input(false);
  readonly now = input.required<number>();
  readonly toggled = output<void>();

  protected readonly label = computed(() => sessionLabel(this.card().status, this.card().rawStatus));
  protected readonly pill = computed(() => PILL[this.card().status]);
  protected readonly counts = computed(() => agentCountText(this.card()));
  protected readonly hasAgents = computed(() => this.card().agents.length > 0);
  protected readonly sub = computed(() => {
    const { folder, lastPromptAt } = this.card();
    return lastPromptAt === null ? folder : `${folder} · you: ${relativeTime(lastPromptAt, this.now())}`;
  });
}
