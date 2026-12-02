/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Celiador. Licensed under the Apache License, Version 2.0.
 *  Ported from the celiador-ai extension of the Celiador editor.
 *--------------------------------------------------------------------------------------------*/
import * as vscode from 'vscode';
import type { Auth } from './auth';
import { friendlySignInError, type SignInError } from './signInErrors';
import { signal } from './telemetry';

// The Celiador sign-in form: one form instead of a chain of quick picks, in its
// own editor tab opened by `celiadorRemote.signIn` (status bar, Run an Agent…).
// The editor's celiador-ai extension renders the same form; keep them in sync.
//
// Steps: `form` (email + password, sign in or create account; GitHub on top
// when offered) → `code` (6-digit emailed code; the link in the same email
// works too) / `browser` (waiting for GitHub) / `confirm` (new account must
// confirm its email). Errors show inline with the one useful next step.

type SignInAction = 'password' | 'signUp' | 'sendCode' | 'verifyCode' | 'github';

interface SignInRequest {
  type: 'signIn.submit';
  id: number;
  action: SignInAction;
  email?: string;
  password?: string;
  code?: string;
}

type SignInReply =
  | { ok: true; next: 'done' | 'code' | 'browser' | 'confirm' }
  | { ok: false; error: SignInError };

/** Run one sign-in step against GoTrue. */
async function runSignIn(auth: Auth, req: SignInRequest): Promise<SignInReply> {
  const email = (req.email ?? '').trim();
  try {
    switch (req.action) {
      case 'password':
        await auth.signInWithPassword(email, req.password ?? '');
        signal({ type: 'celiador/signedIn', payload: { method: 'password' } });
        return { ok: true, next: 'done' };
      case 'signUp': {
        const active = await auth.signUp(email, req.password ?? '');
        if (active) {signal({ type: 'celiador/signedIn', payload: { method: 'password' } });}
        return { ok: true, next: active ? 'done' : 'confirm' };
      }
      case 'sendCode':
        await auth.sendEmailCode(email);
        return { ok: true, next: 'code' };
      case 'verifyCode':
        await auth.verifyEmailCode(email, (req.code ?? '').replace(/\s+/g, ''));
        signal({ type: 'celiador/signedIn', payload: { method: 'code' } });
        return { ok: true, next: 'done' };
      case 'github':
        await auth.signInWithGitHub();
        return { ok: true, next: 'browser' };
    }
  } catch (err) {
    return { ok: false, error: friendlySignInError(err) };
  }
  return { ok: false, error: { message: 'Unknown sign-in step.' } };
}

/** A CSP script nonce: 128 bits from the platform's cryptographic random source. */
function getNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
}

/**
 * Serve the sign-in form inside `webview`: answer its method query and run its
 * steps. `onDone` runs after a step that signed the user in.
 */
function attachSignInForm(webview: vscode.Webview, auth: Auth, onDone?: () => void): vscode.Disposable {
  // A successful step can close the tab before its reply is sent; a closed webview throws.
  const post = (message: object) => {
    try {
      void webview.postMessage(message);
    } catch {
      /* webview gone */
    }
  };
  return webview.onDidReceiveMessage(async (msg) => {
    if (msg?.type === 'signIn.methods') {
      post({ type: 'signIn.methods', methods: await auth.signInMethods() });
    } else if (msg?.type === 'signIn.submit' && typeof msg.id === 'number') {
      const reply = await runSignIn(auth, msg as SignInRequest);
      post({ type: 'signIn.reply', id: msg.id, ...reply });
      if (reply.ok && reply.next === 'done') {
        onDone?.();
      }
    }
  });
}

/** Styles for the form; theme variables only. */
export const SIGN_IN_CSS = `
  .si h2 { font-size: 15px; font-weight: 600; margin: 0 0 4px; color: var(--vscode-foreground); }
  .si .si-sub { color: var(--vscode-descriptionForeground); line-height: 1.5; margin: 0 0 14px; }
  .si .si-sub b { color: var(--vscode-foreground); font-weight: 600; word-break: break-all; }
  .si label { display: block; font-weight: 600; margin: 0 0 4px; }
  .si .si-label-row { display: flex; justify-content: space-between; align-items: baseline; }
  .si input { display: block; width: 100%; box-sizing: border-box; font: inherit; padding: 5px 8px; margin: 0 0 12px; border-radius: 4px;
    color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent)); }
  .si input:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; border-color: var(--vscode-focusBorder); }
  .si input.si-code { font-family: var(--vscode-editor-font-family, monospace); font-size: 18px; letter-spacing: .35em; text-align: center; }
  .si .si-btn { display: flex; align-items: center; justify-content: center; gap: 6px; width: 100%; box-sizing: border-box; font: inherit; min-height: 28px; padding: 4px 10px; margin: 0 0 8px; border-radius: 4px; cursor: pointer;
    border: 1px solid var(--vscode-button-border, transparent); color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  .si .si-btn:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
  .si .si-btn.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); font-weight: 600; }
  .si .si-btn.primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
  .si .si-btn:disabled { opacity: .6; cursor: default; }
  .si .si-btn:focus-visible, .si .si-link:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
  .si .si-link { display: inline; width: auto; margin: 0; text-align: inherit; border-radius: 0; font: inherit; background: none; border: 0; padding: 0; cursor: pointer; color: var(--vscode-textLink-foreground); }
  .si .si-link:hover { background: none; color: var(--vscode-textLink-activeForeground); text-decoration: underline; }
  .si .si-or { display: flex; align-items: center; gap: 8px; color: var(--vscode-descriptionForeground); font-size: 11px; margin: 6px 0 12px; }
  .si .si-or::before, .si .si-or::after { content: ''; flex: 1; border-top: 1px solid var(--vscode-widget-border, rgba(128,128,128,.3)); }
  .si .si-help { font-size: 11px; color: var(--vscode-descriptionForeground); margin: -8px 0 12px; }
  .si .si-error { font-size: 12px; line-height: 1.45; padding: 6px 8px; margin: 0 0 12px; border-radius: 4px; color: var(--vscode-foreground);
    background: var(--vscode-inputValidation-errorBackground, rgba(241,76,76,.12)); border: 1px solid var(--vscode-inputValidation-errorBorder, var(--vscode-errorForeground)); }
  .si .si-info { font-size: 12px; color: var(--vscode-descriptionForeground); margin: 0 0 12px; }
  .si .si-foot { font-size: 12px; color: var(--vscode-descriptionForeground); margin-top: 6px; line-height: 1.8; }
  .si .si-spin { width: 12px; height: 12px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: si-spin .8s linear infinite; }
  @keyframes si-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .si .si-spin { animation: none; } }
  .si .hidden { display: none !important; }
`;

/** The form markup. Static: everything dynamic is set through textContent by the script. */
export const SIGN_IN_MARKUP = `
<div class="si" id="si">
  <section data-step="form">
    <h2 id="si-title">Sign in to Celiador</h2>
    <p class="si-sub" id="si-sub">Run Claude agents on this editor's repositories and review them from the Celiador app on your phone.</p>
    <button type="button" class="si-btn hidden" id="si-github">Continue with GitHub</button>
    <div class="si-or hidden" id="si-or">or</div>
    <form id="si-form" novalidate>
      <label for="si-email">Email</label>
      <input id="si-email" type="email" autocomplete="email" placeholder="you@example.com" spellcheck="false" />
      <div id="si-pw-block">
        <div class="si-label-row"><label for="si-password">Password</label><button type="button" class="si-link" id="si-showpw">Show</button></div>
        <input id="si-password" type="password" autocomplete="current-password" />
        <div class="si-help hidden" id="si-pw-help">At least 6 characters.</div>
      </div>
      <div class="si-error hidden" id="si-error" role="alert"></div>
      <button type="submit" class="si-btn primary" id="si-submit">Sign In</button>
    </form>
    <div class="si-foot">
      <div id="si-code-row"><button type="button" class="si-link" id="si-code-link">Email me a sign-in code instead</button></div>
      <div id="si-switch-row"><span id="si-switch-text">New to Celiador?</span> <button type="button" class="si-link" id="si-switch">Create an account</button></div>
    </div>
  </section>

  <section data-step="code" class="hidden">
    <h2>Check your email</h2>
    <p class="si-sub">We sent a sign-in code to <b id="si-code-email"></b>. Enter it here, or click the link in the same email.</p>
    <form id="si-code-form" novalidate>
      <label for="si-code">Code</label>
      <input id="si-code" class="si-code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456" />
      <div class="si-error hidden" id="si-code-error" role="alert"></div>
      <div class="si-info hidden" id="si-code-info" role="status"></div>
      <button type="submit" class="si-btn primary" id="si-verify">Sign In</button>
    </form>
    <div class="si-foot">
      <div>Didn't get it? Check spam, or <button type="button" class="si-link" id="si-resend">send a new code</button>.</div>
      <div><button type="button" class="si-link" data-back>Use a different email</button></div>
    </div>
  </section>

  <section data-step="browser" class="hidden">
    <h2>Finish in your browser</h2>
    <p class="si-sub">We opened GitHub in your browser. Approve Celiador there and you'll be signed in here automatically.</p>
    <button type="button" class="si-btn" id="si-github-again">Open GitHub Again</button>
    <div class="si-foot"><button type="button" class="si-link" data-back>Back to all sign-in options</button></div>
  </section>

  <section data-step="confirm" class="hidden">
    <h2>Confirm your email</h2>
    <p class="si-sub">Your account is created. We sent a confirmation link to <b id="si-confirm-email"></b>. Open it, then sign in.</p>
    <button type="button" class="si-btn primary" data-back>Back to Sign In</button>
  </section>
</div>`;

/**
 * The form script. Runs inside a page script where `vscode` (the webview API)
 * is already in scope. Owns `state.signIn` in the webview state only.
 */
export const SIGN_IN_SCRIPT = `
(() => {
  const $ = (id) => document.getElementById(id);
  const root = $('si');
  if (!root) { return; }
  const loadState = () => { try { return (vscode.getState() || {}).signIn || {}; } catch { return {}; } };
  const saved = loadState();
  const st = { step: saved.step || 'form', mode: saved.mode === 'signUp' ? 'signUp' : 'signIn', email: saved.email || '' };
  let methods = { password: true, magicLink: true, github: false };
  let seq = 0;
  const pending = new Map();
  let resendAt = 0;

  const save = () => {
    try { vscode.setState(Object.assign({}, vscode.getState() || {}, { signIn: { step: st.step, mode: st.mode, email: st.email } })); } catch { /* ignore */ }
  };
  const call = (action, fields) => new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    vscode.postMessage(Object.assign({ type: 'signIn.submit', id, action }, fields));
  });

  const email = $('si-email'), password = $('si-password'), code = $('si-code');
  const submit = $('si-submit'), verify = $('si-verify');

  function busy(button, on, label) {
    button.disabled = on;
    if (on) {
      button.dataset.label = button.dataset.label || button.textContent;
      button.textContent = '';
      const s = document.createElement('span'); s.className = 'si-spin'; s.setAttribute('aria-hidden', 'true');
      button.append(s, document.createTextNode(label));
    } else if (button.dataset.label) {
      button.textContent = button.dataset.label;
      delete button.dataset.label;
    }
  }

  function showError(box, err) {
    box.textContent = '';
    // The error's own "Email me a code instead" replaces the footer's while it shows.
    if (box.id === 'si-error') { $('si-code-row').style.visibility = err && err.hint === 'code' ? 'hidden' : ''; }
    if (!err) { box.classList.add('hidden'); return; }
    box.append(document.createTextNode(err.message + ' '));
    const offers = {
      code: methods.magicLink ? ['Email me a code instead', () => sendCode()] : null,
      signIn: ['Sign in instead', () => setMode('signIn')],
      signUp: methods.password ? ['Create an account', () => setMode('signUp')] : null,
    };
    const offer = err.hint && offers[err.hint];
    if (offer) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'si-link'; b.textContent = offer[0];
      b.addEventListener('click', offer[1]);
      box.append(b);
    }
    box.classList.remove('hidden');
  }

  function go(step, noFocus) {
    st.step = step;
    for (const s of root.querySelectorAll('section[data-step]')) { s.classList.toggle('hidden', s.dataset.step !== step); }
    $('si-code-email').textContent = st.email;
    $('si-confirm-email').textContent = st.email;
    save();
    const focus = step === 'form' ? (email.value ? (methods.password ? password : submit) : email) : step === 'code' ? code : null;
    if (focus && !noFocus) { setTimeout(() => focus.focus(), 0); }
  }

  function setMode(mode) {
    st.mode = mode;
    const up = mode === 'signUp';
    $('si-title').textContent = up ? 'Create your Celiador account' : 'Sign in to Celiador';
    $('si-sub').textContent = up
      ? 'Free to start. The same account works in the Celiador app on your phone.'
      : 'Run Claude agents on this editor\\'s repositories and review them from the Celiador app on your phone.';
    submit.textContent = !methods.password ? 'Email Me a Sign-In Code' : up ? 'Create Account' : 'Sign In';
    password.setAttribute('autocomplete', up ? 'new-password' : 'current-password');
    $('si-pw-help').classList.toggle('hidden', !up);
    $('si-switch-text').textContent = up ? 'Already have an account?' : 'New to Celiador?';
    $('si-switch').textContent = up ? 'Sign in' : 'Create an account';
    $('si-switch-row').classList.toggle('hidden', !methods.password);
    $('si-code-row').classList.toggle('hidden', !methods.password || !methods.magicLink || up);
    showError($('si-error'), null);
    save();
  }

  function applyMethods() {
    $('si-github').classList.toggle('hidden', !methods.github);
    $('si-or').classList.toggle('hidden', !methods.github);
    $('si-pw-block').classList.toggle('hidden', !methods.password);
    setMode(methods.password ? st.mode : 'signIn');
  }

  function readEmail() {
    const v = email.value.trim();
    if (!v || v.indexOf('@') < 1 || v.indexOf('@') === v.length - 1) {
      showError($('si-error'), { message: v ? 'That doesn\\'t look like a valid email address.' : 'Enter your email address.' });
      email.focus();
      return null;
    }
    st.email = v;
    save();
    return v;
  }

  async function sendCode(isResend) {
    const v = isResend ? st.email : readEmail();
    if (!v) { return; }
    const button = isResend ? $('si-resend') : submit;
    if (!isResend) { busy(submit, true, 'Sending code…'); }
    button.disabled = true;
    const r = await call('sendCode', { email: v });
    if (!isResend) { busy(submit, false); }
    button.disabled = false;
    if (!r.ok) {
      if (isResend) { showError($('si-code-error'), r.error); } else { showError($('si-error'), r.error); }
      return;
    }
    resendAt = Date.now() + 60000;
    code.value = '';
    showError($('si-code-error'), null);
    const info = $('si-code-info');
    info.textContent = isResend ? 'New code sent.' : '';
    info.classList.toggle('hidden', !isResend);
    go('code');
  }

  $('si-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError($('si-error'), null);
    if (!methods.password) { return sendCode(); }
    const v = readEmail();
    if (!v) { return; }
    if (!password.value) {
      showError($('si-error'), { message: st.mode === 'signUp' ? 'Choose a password.' : 'Enter your password.' });
      password.focus();
      return;
    }
    const up = st.mode === 'signUp';
    busy(submit, true, up ? 'Creating account…' : 'Signing in…');
    const r = await call(up ? 'signUp' : 'password', { email: v, password: password.value });
    busy(submit, false);
    if (!r.ok) { showError($('si-error'), r.error); return; }
    password.value = '';
    if (r.next === 'confirm') { setMode('signIn'); go('confirm'); }
    else if (r.next === 'done') { go('form'); }
  });

  $('si-code-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const digits = code.value.replace(/[^0-9]/g, '');
    if (digits.length < 6) {
      showError($('si-code-error'), { message: 'Enter the code from the email (at least 6 digits).' });
      code.focus();
      return;
    }
    showError($('si-code-error'), null);
    $('si-code-info').classList.add('hidden');
    busy(verify, true, 'Checking…');
    const r = await call('verifyCode', { email: st.email, code: digits });
    busy(verify, false);
    if (!r.ok) { showError($('si-code-error'), r.error); code.select(); return; }
    code.value = '';
    go('form');
  });

  // Submit as soon as a full 6-digit code is typed or pasted.
  code.addEventListener('input', () => {
    const digits = code.value.replace(/[^0-9]/g, '');
    if (digits !== code.value) { code.value = digits; }
    if (digits.length === 6 && !verify.disabled) { $('si-code-form').requestSubmit(); }
  });

  async function github() {
    showError($('si-error'), null);
    const r = await call('github', {});
    if (!r.ok) { go('form'); showError($('si-error'), r.error); return; }
    go('browser');
  }

  $('si-github').addEventListener('click', github);
  $('si-github-again').addEventListener('click', github);
  $('si-code-link').addEventListener('click', () => sendCode());
  $('si-resend').addEventListener('click', () => {
    const wait = Math.ceil((resendAt - Date.now()) / 1000);
    if (wait > 0) {
      const info = $('si-code-info');
      info.textContent = 'You can send a new code in ' + wait + 's.';
      info.classList.remove('hidden');
      return;
    }
    sendCode(true);
  });
  $('si-switch').addEventListener('click', () => setMode(st.mode === 'signUp' ? 'signIn' : 'signUp'));
  $('si-showpw').addEventListener('click', () => {
    const show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    $('si-showpw').textContent = show ? 'Hide' : 'Show';
    password.focus();
  });
  for (const b of root.querySelectorAll('[data-back]')) { b.addEventListener('click', () => go('form')); }
  email.addEventListener('input', () => { st.email = email.value.trim(); save(); });

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (m && m.type === 'signIn.methods' && m.methods) {
      methods = m.methods;
      applyMethods();
    } else if (m && m.type === 'signIn.reply' && pending.has(m.id)) {
      const resolve = pending.get(m.id);
      pending.delete(m.id);
      resolve(m);
    }
  });

  email.value = st.email;
  applyMethods();
  // Only the tab takes focus on open; the sidebar pane must not steal it from the editor.
  go(st.step === 'browser' ? 'form' : st.step, !root.closest('[data-autofocus]'));
  vscode.postMessage({ type: 'signIn.methods' });
})();
`;

/** The sign-in form as its own editor tab, so it can open from anywhere (one at a time). */
export class SignInPanel {
  private static current: SignInPanel | undefined;

  static show(auth: Auth): void {
    if (SignInPanel.current) {
      SignInPanel.current.panel.reveal();
      return;
    }
    SignInPanel.current = new SignInPanel(auth);
  }

  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];

  private constructor(auth: Auth) {
    this.panel = vscode.window.createWebviewPanel('celiadorRemote.signIn', 'Sign In to Celiador', vscode.ViewColumn.Active, { enableScripts: true });
    const n = getNonce();
    this.panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${n}';" />
<title>Sign In to Celiador</title>
<style>
  body { margin: 0; display: flex; justify-content: center; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size, 13px); color: var(--vscode-foreground); background: transparent; }
  .si-shell { width: 100%; max-width: 340px; padding: 56px 20px 32px; }
  .si-brand { font-family: Georgia, "Times New Roman", serif; font-style: italic; font-size: 26px; color: var(--vscode-textLink-foreground); margin-bottom: 18px; }
  ${SIGN_IN_CSS}
  .si h2 { font-size: 18px; }
</style>
</head>
<body>
<div class="si-shell" data-autofocus><div class="si-brand">Celiador</div>${SIGN_IN_MARKUP}</div>
<script nonce="${n}">
const vscode = acquireVsCodeApi();
${SIGN_IN_SCRIPT}
</script>
</body>
</html>`;
    this.disposables.push(
      attachSignInForm(this.panel.webview, auth, () => this.signedIn(auth)),
      // Also close when the sign-in finishes elsewhere: the emailed link, GitHub, another window.
      auth.onDidChange(async () => {
        if (await auth.isSignedIn()) {
          this.panel.dispose();
        }
      }),
      this.panel.onDidDispose(() => this.dispose()),
    );
  }

  private async signedIn(auth: Auth): Promise<void> {
    void vscode.window.showInformationMessage(`Signed in to Celiador as ${(await auth.currentEmail()) ?? 'your account'}.`);
    this.panel.dispose();
  }

  private dispose(): void {
    SignInPanel.current = undefined;
    for (const d of this.disposables.splice(0)) {
      d.dispose();
    }
  }
}
