import { ChangeDetectionStrategy, Component } from '@angular/core';
import { BoardComponent } from './board.component';

@Component({
  selector: 'app-root',
  imports: [BoardComponent],
  template: '<app-board />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {}
