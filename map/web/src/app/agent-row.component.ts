import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { AgentRow, AgentStatus } from '../../../shared/board';
import { agentLabel, relativeTime } from './board-text';

const PILL: Record<AgentStatus, string> = { working: 'work', done: 'done', stopped: 'stop' };

@Component({
  selector: 'app-agent-row',
  templateUrl: './agent-row.component.html',
  styleUrl: './agent-row.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentRowComponent {
  readonly agent = input.required<AgentRow>();
  readonly now = input.required<number>();

  protected readonly label = computed(() => agentLabel(this.agent().status));
  protected readonly pill = computed(() => PILL[this.agent().status]);
  protected readonly when = computed(() => {
    const a = this.agent();
    const t = relativeTime(a.lastActivityAt, this.now());
    return a.status === 'working' ? t : `finished ${t}`;
  });
}
