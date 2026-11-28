'use client';

import { useState, useEffect, type FormEvent } from 'react';

export default function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || cooldown > 0) return;

    setFormError('');
    setSubmitting(true);

    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = (await response.json().catch(() => null)) as { form?: string } | null;

      if (!response.ok) {
        if (response.status === 429) {
          setCooldown(60);
        }
        setFormError(data?.form || 'Unable to send reset instructions. Please try again.');
        return;
      }

      setSubmitted(true);
      setCooldown(60);
    } catch {
      setFormError('Network error. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} style={{ gap: 16 }}>
      <div className="field">
        <label className="field__label" htmlFor="reset-email">Email address</label>
        <input
          id="reset-email"
          type="email"
          className="input"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setFormError('');
          }}
          disabled={submitting || cooldown > 0}
          required
        />
      </div>

      {formError && (
        <p className="form-error" role="alert">
          {formError}
        </p>
      )}

      {submitted && (
        <p className="form-success" role="status">
          If an account exists for that email, we’ve sent instructions to reset your password.
        </p>
      )}

      <button
        type="submit"
        className="btn btn--primary auth-form__submit"
        disabled={submitting || cooldown > 0}
      >
        {submitting
          ? 'Sending instructions…'
          : cooldown > 0
            ? `Resend available in ${cooldown}s`
            : 'Send reset instructions'}
      </button>
    </form>
  );
}
