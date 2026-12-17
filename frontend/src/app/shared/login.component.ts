import { Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { AuthService } from '../core/auth.service';
import { describeError } from '../core/errors';

/** Sign in with an emailed code: first ask for the address, then for the code. */
@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  styleUrl: './login.component.css',
})
export class LoginComponent {
  readonly auth = inject(AuthService);

  readonly step = signal<'email' | 'code'>('email');
  /** After an expired session the address is already known. */
  readonly email = signal(this.auth.email() ?? '');
  readonly code = signal('');
  readonly error = signal('');
  readonly busy = signal(false);

  private field = viewChild<ElementRef<HTMLInputElement>>('field');

  constructor() {
    effect(() => this.field()?.nativeElement.focus());
  }

  async sendCode(event: Event) {
    event.preventDefault();
    await this.attempt(async () => {
      await this.auth.requestCode(this.email());
      this.code.set('');
      this.step.set('code');
    });
  }

  async signIn(event: Event) {
    event.preventDefault();
    await this.attempt(() => this.auth.verify(this.email(), this.code()));
  }

  back() {
    this.error.set('');
    this.step.set('email');
  }

  private async attempt(work: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await work();
    } catch (err) {
      this.error.set(await describeError(err));
    } finally {
      this.busy.set(false);
    }
  }
}
