import { NextResponse } from 'next/server';
import { resendEmailConfirmation, AuthServiceError, getPublicOrigin } from '@/lib/auth';
import { isValidEmail } from '@/lib/validation';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const email = body?.email;

    if (typeof email !== 'string' || !email.trim() || !isValidEmail(email)) {
      return NextResponse.json({ error: 'Please provide a valid email address.' }, { status: 400 });
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Rate limiting to prevent duplicate dispatches and email quota exhaustion
    const clientIp = getClientIp(request);
    const ipLimit = checkRateLimit(`resend:ip:${clientIp}`, 10, 3600, 10);
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: `Too many requests from this network. Please wait ${ipLimit.retryAfter} seconds.` },
        { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfter) } },
      );
    }

    const emailLimit = checkRateLimit(`resend:email:${normalizedEmail}`, 3, 3600, 60);
    if (!emailLimit.allowed) {
      return NextResponse.json(
        { error: `Please wait ${emailLimit.retryAfter} seconds before requesting another confirmation email.` },
        { status: 429, headers: { 'Retry-After': String(emailLimit.retryAfter) } },
      );
    }

    const origin = getPublicOrigin(request);
    const emailRedirectTo = `${origin}/auth/callback?next=/onboarding`;
    await resendEmailConfirmation(normalizedEmail, emailRedirectTo);
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof AuthServiceError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: err.status === 429 ? { 'Retry-After': '60' } : undefined },
      );
    }
    const message = err instanceof Error ? err.message : 'Failed to resend confirmation.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
