import { NextResponse } from 'next/server';
import { AuthServiceError, signUp, getPublicOrigin } from '@/lib/auth';
import { isStringRecord, validateSignUp } from '@/lib/validation';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  if (!isStringRecord(body)) {
    return NextResponse.json({ form: 'Check the details and try again.' }, { status: 400 });
  }
  const { name, email, password, confirmPassword, courseYear } = body;
  if (!name || !email || !password || !confirmPassword || !courseYear) {
    return NextResponse.json({ form: 'Complete each field to create your account.' }, { status: 400 });
  }

  const errors = validateSignUp({ name, email, password, confirmPassword, courseYear });
  if (Object.keys(errors).length) return NextResponse.json({ errors }, { status: 400 });

  // Rate limiting to prevent duplicate submissions and email quota exhaustion
  const clientIp = getClientIp(request);
  const ipLimit = checkRateLimit(`register:ip:${clientIp}`, 15, 3600, 3);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { form: `Too many registration attempts. Please wait ${ipLimit.retryAfter} seconds before trying again.` },
      { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfter) } },
    );
  }

  const emailLimit = checkRateLimit(`register:email:${email.trim().toLowerCase()}`, 3, 3600, 30);
  if (!emailLimit.allowed) {
    return NextResponse.json(
      { form: `Please wait ${emailLimit.retryAfter} seconds before trying to register again with this email.` },
      { status: 429, headers: { 'Retry-After': String(emailLimit.retryAfter) } },
    );
  }

  try {
    const origin = getPublicOrigin(request);
    const emailRedirectTo = `${origin}/auth/callback?next=/onboarding`;
    const result = await signUp(name, email, password, courseYear, emailRedirectTo);
    return NextResponse.json({ success: true, ...result });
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
    console.error('Unable to register with Supabase.', error);
    return NextResponse.json({ form: 'Registration is temporarily unavailable. Please try again.' }, { status: 503 });
  }
}
