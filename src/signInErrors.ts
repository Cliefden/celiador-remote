/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Celiador. Licensed under the Apache License, Version 2.0.
 *  Ported from the celiador-ai extension of the Celiador editor.
 *--------------------------------------------------------------------------------------------*/

// Turns GoTrue's terse error answers into something a person can act on, plus
// the one next step the sign-in form should offer next to it. Kept free of the
// `vscode` module so it can be unit tested.

/** A follow-up the form offers beside an error. */
export type SignInHint = 'code' | 'signIn' | 'signUp';

export interface SignInError {
  message: string;
  hint?: SignInHint;
}

/** The parts of a thrown error this cares about (a GoTrue error, a fetch failure, anything else). */
interface ErrorLike {
  message?: unknown;
  status?: unknown;
  code?: unknown;
}

const has = (text: string, ...needles: string[]) => needles.some(n => text.includes(n));

/** A plain-language message for a failed sign-in step, with the follow-up to offer. */
export function friendlySignInError(err: unknown): SignInError {
  const e: ErrorLike = typeof err === 'object' && err !== null ? err as ErrorLike : { message: err };
  const raw = typeof e.message === 'string' ? e.message : String(e.message ?? '');
  const text = raw.toLowerCase();
  const status = typeof e.status === 'number' ? e.status : undefined;
  const code = typeof e.code === 'string' ? e.code : '';

  if (status === undefined && has(text, 'fetch failed', 'econnrefused', 'enotfound', 'network', 'etimedout')) {
    return { message: 'Can\'t reach Celiador. Check your internet connection and try again.' };
  }
  if (code === 'invalid_credentials' || has(text, 'invalid login credentials')) {
    return { message: 'That email and password don\'t match.', hint: 'code' };
  }
  if (code === 'email_not_confirmed' || has(text, 'email not confirmed')) {
    return { message: 'Your email isn\'t confirmed yet. Open the link we sent when you signed up, or sign in with a code instead.', hint: 'code' };
  }
  if (code === 'user_already_exists' || code === 'email_exists' || has(text, 'already registered', 'already exists')) {
    return { message: 'There\'s already an account with this email.', hint: 'signIn' };
  }
  if (code === 'otp_expired' || has(text, 'token has expired', 'otp has expired', 'invalid otp')) {
    return { message: 'That code is wrong or has expired. Check the latest email, or send a new code.' };
  }
  if (code === 'weak_password' || has(text, 'password should be', 'password is too')) {
    return { message: raw.endsWith('.') ? raw : `${raw}.` };
  }
  if (code === 'validation_failed' || has(text, 'invalid format', 'unable to validate email')) {
    return { message: 'That doesn\'t look like a valid email address.' };
  }
  if (code === 'signup_disabled' || code === 'otp_disabled' || has(text, 'signups not allowed')) {
    return { message: 'New accounts can\'t be created on this server. Sign in with an existing account.', hint: 'signIn' };
  }
  if (status === 429 || code.startsWith('over_') || has(text, 'rate limit', 'security purposes')) {
    return { message: 'Too many attempts. Wait a minute, then try again.' };
  }
  if (code === 'user_not_found' || has(text, 'user not found')) {
    return { message: 'No account uses this email.', hint: 'signUp' };
  }
  return { message: raw ? `Sign-in failed: ${raw}` : 'Sign-in failed. Try again.' };
}
