import { NextResponse } from 'next/server';
import { AuthServiceError, requestPasswordReset, getPublicOrigin } from '@/lib/auth';
import { isStringRecord, isValidEmail } from '@/lib/validation';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  if (!isStringRecord(body) || typeof body.email !== 'string') {
    return NextResponse.json({ form: 'Enter your email address.' }, { status: 400 });
  }

  const email = body.email.trim();
  if (!email || !isValidEmail(email)) {
    return NextResponse.json({ form: 'Enter a valid email address.' }, { status: 400 });
  }

  // Rate limiting to prevent duplicate dispatches and abuse
  const clientIp = getClientIp(request);
  const ipLimit = checkRateLimit(`forgot-pw:ip:${clientIp}`, 10, 3600, 5);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { form: `Too many password reset requests from this network. Please wait ${ipLimit.retryAfter} seconds.` },
      { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfter) } },
    );
  }

  const emailLimit = checkRateLimit(`forgot-pw:email:${email.toLowerCase()}`, 3, 3600, 45);
  if (!emailLimit.allowed) {
    return NextResponse.json(
      { form: `Please wait ${emailLimit.retryAfter} seconds before requesting another reset email.` },
      { status: 429, headers: { 'Retry-After': String(emailLimit.retryAfter) } },
    );
  }

  try {
    const origin = getPublicOrigin(request);
    const redirectTo = `${origin}/auth/callback?next=/auth/reset-password`;
    await requestPasswordReset(email, redirectTo);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof AuthServiceError) {
      return NextResponse.json(
        { form: error.message },
        { status: error.status, headers: error.status === 429 ? { 'Retry-After': '60' } : undefined },
      );
    }
    if (error instanceof Error && error.message.startsWith('Supabase is not configured.')) {
      return NextResponse.json({ form: error.message }, { status: 503 });
    }
    console.error('Unable to send password reset with Supabase.', error);
    return NextResponse.json({ form: 'Password reset is temporarily unavailable. Please try again.' }, { status: 503 });
  }
}
