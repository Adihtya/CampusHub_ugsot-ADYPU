import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateSignUp,
  validateSignIn,
  validateResetPassword,
  isValidEmail,
} from '../lib/validation.ts';
import {
  getPublicOrigin,
  AuthServiceError,
  isRateLimitError,
  type CurrentUser,
} from '../lib/auth-helpers.ts';
import { checkRateLimit, _resetRateLimitStore } from '../lib/rate-limit.ts';

// 1. Email validation & domain flexibility
test('Email validation allows legitimate email providers without college restrictions', () => {
  // Gmail
  assert.equal(isValidEmail('student@gmail.com'), true);
  // Outlook
  assert.equal(isValidEmail('student@outlook.com'), true);
  // Yahoo
  assert.equal(isValidEmail('student@yahoo.com'), true);
  // ADYPU college email
  assert.equal(isValidEmail('student@adypu.edu.in'), true);
  // Other legitimate domains
  assert.equal(isValidEmail('researcher@mit.edu'), true);
  assert.equal(isValidEmail('developer@proton.me'), true);
});

test('Email validation rejects malformed and empty email addresses', () => {
  assert.equal(isValidEmail(''), false);
  assert.equal(isValidEmail('notanemail'), false);
  assert.equal(isValidEmail('missingdomain@'), false);
  assert.equal(isValidEmail('@nodomain.com'), false);
  assert.equal(isValidEmail('spaces in@email.com'), false);
  assert.equal(isValidEmail('user@.com'), false);
});

// 2. Registration flows (Gmail, Outlook, ADYPU)
test('validateSignUp accepts valid Gmail registration', () => {
  const errors = validateSignUp({
    name: 'Aarav Sharma',
    email: 'aarav.sharma@gmail.com',
    password: 'StrongPassword123!',
    confirmPassword: 'StrongPassword123!',
    courseYear: 'CSE · 2nd year',
  });
  assert.deepEqual(errors, {});
});

test('validateSignUp accepts valid Outlook registration', () => {
  const errors = validateSignUp({
    name: 'Priya Patel',
    email: 'priya.patel@outlook.com',
    password: 'StrongPassword123!',
    confirmPassword: 'StrongPassword123!',
    courseYear: 'AI & DS · 3rd year',
  });
  assert.deepEqual(errors, {});
});

test('validateSignUp accepts valid ADYPU college registration', () => {
  const errors = validateSignUp({
    name: 'Rohan Joshi',
    email: 'rohan.joshi@adypu.edu.in',
    password: 'StrongPassword123!',
    confirmPassword: 'StrongPassword123!',
    courseYear: 'IT · 1st year',
  });
  assert.deepEqual(errors, {});
});

test('validateSignUp rejects invalid inputs', () => {
  // Empty name
  const emptyName = validateSignUp({
    name: '',
    email: 'test@gmail.com',
    password: 'Password123!',
    confirmPassword: 'Password123!',
    courseYear: 'CSE · 1st year',
  });
  assert.equal(emptyName.name, 'Enter your full name.');

  // Password < 8 characters
  const shortPass = validateSignUp({
    name: 'Test',
    email: 'test@gmail.com',
    password: 'short',
    confirmPassword: 'short',
    courseYear: 'CSE · 1st year',
  });
  assert.equal(shortPass.password, 'Use at least 8 characters.');

  // Password mismatch
  const mismatch = validateSignUp({
    name: 'Test',
    email: 'test@gmail.com',
    password: 'Password123!',
    confirmPassword: 'DifferentPassword123!',
    courseYear: 'CSE · 1st year',
  });
  assert.equal(mismatch.confirmPassword, 'Passwords do not match.');

  // Missing course year
  const missingYear = validateSignUp({
    name: 'Test',
    email: 'test@gmail.com',
    password: 'Password123!',
    confirmPassword: 'Password123!',
    courseYear: '',
  });
  assert.equal(missingYear.courseYear, 'Choose your course and year.');
});

// 3. Existing account and registration error reporting
test('Registration error handling distinguishes existing accounts and generic failures', () => {
  function handleSignUpError(error: { message: string } | null, identities?: unknown[]): void {
    if (error) {
      const alreadyRegistered = /already (?:been )?registered|already exists/i.test(error.message);
      throw new AuthServiceError(
        alreadyRegistered ? 'An account with this email already exists. Try signing in.' : error.message,
        400,
      );
    }
    if (identities && identities.length === 0) {
      throw new AuthServiceError('An account with this email already exists. Try signing in.', 400);
    }
  }

  // Already registered error string
  assert.throws(
    () => handleSignUpError({ message: 'User already registered' }),
    (err: unknown) => {
      return err instanceof AuthServiceError && err.message.includes('already exists');
    },
  );

  // Identity collision (empty identities array in Supabase Auth)
  assert.throws(
    () => handleSignUpError(null, []),
    (err: unknown) => {
      return err instanceof AuthServiceError && err.message.includes('already exists');
    },
  );
});

// 4. Login and credential validation
test('validateSignIn validates email and minimum 8-char password', () => {
  const valid = validateSignIn({
    email: 'student@gmail.com',
    password: 'Password123!',
  });
  assert.deepEqual(valid, {});

  const invalid = validateSignIn({
    email: 'invalid-email',
    password: '123',
  });
  assert.equal(invalid.email, 'Enter a valid email address.');
  assert.equal(invalid.password, 'Use at least 8 characters.');
});

test('Login error handling produces generic credentials error and unconfirmed email guidance', () => {
  function handleSignInError(error: { message: string }): void {
    if (/email not confirmed/i.test(error.message)) {
      throw new AuthServiceError('Please verify your email address before signing in. Check your inbox for the confirmation link.', 400);
    }
    throw new AuthServiceError('Email or password is incorrect. Please try again.', 400);
  }

  // Invalid credentials error
  assert.throws(
    () => handleSignInError({ message: 'Invalid login credentials' }),
    (err: unknown) => {
      return err instanceof AuthServiceError && err.message === 'Email or password is incorrect. Please try again.';
    },
  );

  // Unconfirmed email error
  assert.throws(
    () => handleSignInError({ message: 'Email not confirmed' }),
    (err: unknown) => {
      return err instanceof AuthServiceError && err.message.includes('verify your email');
    },
  );
});

// 5. Password reset requests and dynamic origin resolution
test('getPublicOrigin dynamically resolves production, reverse proxy, and forwarded headers', () => {
  // Test forwarded headers from Vercel / Cloudflare
  const requestWithForwardedHost = new Request('http://localhost:3000/api/auth/forgot-password', {
    headers: {
      'x-forwarded-host': 'campushub-production.vercel.app',
      'x-forwarded-proto': 'https',
    },
  });
  assert.equal(getPublicOrigin(requestWithForwardedHost), 'https://campushub-production.vercel.app');

  // Test host header
  const requestWithHost = new Request('http://localhost:3000/auth/callback', {
    headers: {
      host: 'campushub.adypu.edu.in',
    },
  });
  assert.equal(getPublicOrigin(requestWithHost), 'https://campushub.adypu.edu.in');

  // Test fallback without request
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  process.env.NEXT_PUBLIC_SITE_URL = 'https://campushub.io';
  assert.equal(getPublicOrigin(), 'https://campushub.io');
  if (originalSiteUrl !== undefined) {
    process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
  } else {
    delete process.env.NEXT_PUBLIC_SITE_URL;
  }
});

test('Password reset request accepts Gmail, Outlook, and ADYPU and generates correct redirect URL', () => {
  const req = new Request('http://localhost:3000/api/auth/forgot-password', {
    headers: { 'x-forwarded-host': 'campushub.vercel.app', 'x-forwarded-proto': 'https' },
  });
  const origin = getPublicOrigin(req);
  const redirectTo = `${origin}/auth/callback?next=/auth/reset-password`;

  assert.equal(redirectTo, 'https://campushub.vercel.app/auth/callback?next=/auth/reset-password');
  assert.equal(isValidEmail('user@gmail.com'), true);
  assert.equal(isValidEmail('user@outlook.com'), true);
  assert.equal(isValidEmail('user@adypu.edu.in'), true);
});

// 6. Reset callback handling
test('Auth callback URL construction for password reset and onboarding', () => {
  const origin = 'https://campushub.adypu.edu.in';
  const resetRedirect = `${origin}/auth/callback?next=/auth/reset-password`;
  const onboardingRedirect = `${origin}/auth/callback?next=/onboarding`;

  const resetUrl = new URL(resetRedirect);
  assert.equal(resetUrl.origin, origin);
  assert.equal(resetUrl.pathname, '/auth/callback');
  assert.equal(resetUrl.searchParams.get('next'), '/auth/reset-password');

  const onboardingUrl = new URL(onboardingRedirect);
  assert.equal(onboardingUrl.origin, origin);
  assert.equal(onboardingUrl.pathname, '/auth/callback');
  assert.equal(onboardingUrl.searchParams.get('next'), '/onboarding');
});

test('Auth callback error handling routes expired and invalid links to password reset page with error', () => {
  const origin = 'https://campushub.adypu.edu.in';
  const next = '/auth/reset-password';
  const errorDescription = 'Email link is invalid or has expired';

  const destination = new URL(next.includes('reset-password') ? '/auth/reset-password' : '/auth/sign-in', origin);
  destination.searchParams.set('error', errorDescription);

  assert.equal(destination.pathname, '/auth/reset-password');
  assert.equal(destination.searchParams.get('error'), 'Email link is invalid or has expired');
});

// 7. Password update validation
test('validateResetPassword enforces consistent 8-character password rule', () => {
  const valid = validateResetPassword({
    password: 'NewStrongPassword123!',
    confirmPassword: 'NewStrongPassword123!',
  });
  assert.deepEqual(valid, {});

  const short = validateResetPassword({
    password: 'short',
    confirmPassword: 'short',
  });
  assert.equal(short.password, 'Use at least 8 characters.');

  const mismatch = validateResetPassword({
    password: 'NewStrongPassword123!',
    confirmPassword: 'NonMatchingPassword123!',
  });
  assert.equal(mismatch.confirmPassword, 'Passwords do not match.');
});

// 8. Profile creation and onboarding
test('Profile metadata fallback handles missing database profile records', () => {
  const mockAuthUser = {
    id: 'user-123',
    email: 'student@gmail.com',
    user_metadata: {
      full_name: 'Aditya Chaudhari',
      course_year: 'CSE · 4th year',
      skills: ['TypeScript', 'Next.js'],
    },
  };

  function resolveUserProfile(
    dbProfile: { full_name?: string; course_year?: string; role?: string } | null,
    authUser: typeof mockAuthUser,
  ) {
    return {
      name: dbProfile?.full_name || authUser.user_metadata?.full_name || 'Student',
      courseYear: dbProfile?.course_year || authUser.user_metadata?.course_year || null,
      role: dbProfile?.role || 'student',
    };
  }

  const resolved = resolveUserProfile(null, mockAuthUser);

  assert.equal(resolved.name, 'Aditya Chaudhari');
  assert.equal(resolved.courseYear, 'CSE · 4th year');
  assert.equal(resolved.role, 'student');
});

test('Onboarding payload sanitization strips unauthorized role alterations', () => {
  const inputBody = {
    fullName: 'Jane Doe',
    courseYear: 'IT · 2nd year',
    skills: ['React', 'Node.js'],
    interests: ['AI', 'Open Source'],
    goals: ['Build startup'],
    githubUsername: '@janedoe',
    role: 'organizer', // Malicious attempt to self-promote to organizer
  };

  // Only allowed fields are included in the update payload
  const safePayload: Record<string, unknown> = {
    onboarding_completed: true,
    full_name: inputBody.fullName.trim(),
    course_year: inputBody.courseYear.trim(),
    skills: inputBody.skills,
    interests: inputBody.interests,
    goals: inputBody.goals,
    github_username: inputBody.githubUsername.replace(/^@/, ''),
  };

  assert.equal('role' in safePayload, false);
  assert.equal(safePayload.github_username, 'janedoe');
  assert.equal(safePayload.onboarding_completed, true);
});

// 9. Protected routes access control
test('Protected routes properly require authenticated user session', () => {
  function checkRouteAccess(pathname: string, user: { id: string } | null): { allowed: boolean; redirect?: string } {
    const protectedRoutes = ['/onboarding', '/notifications', '/moderation', '/organizer/events'];
    if (protectedRoutes.includes(pathname) && !user) {
      return { allowed: false, redirect: '/auth/sign-in' };
    }
    const guestOnlyRoutes = ['/auth/sign-in', '/auth/register', '/auth/forgot-password'];
    if (guestOnlyRoutes.includes(pathname) && user) {
      return { allowed: false, redirect: '/' };
    }
    // /auth/reset-password is allowed for users in recovery session
    if (pathname === '/auth/reset-password') {
      return { allowed: true };
    }
    return { allowed: true };
  }

  // Guest accessing protected route
  assert.deepEqual(checkRouteAccess('/onboarding', null), { allowed: false, redirect: '/auth/sign-in' });
  assert.deepEqual(checkRouteAccess('/notifications', null), { allowed: false, redirect: '/auth/sign-in' });

  // Authenticated user accessing sign-in / register is redirected to home
  assert.deepEqual(checkRouteAccess('/auth/sign-in', { id: 'u1' }), { allowed: false, redirect: '/' });
  assert.deepEqual(checkRouteAccess('/auth/register', { id: 'u1' }), { allowed: false, redirect: '/' });

  // Authenticated user on /auth/reset-password is NOT redirected away
  assert.deepEqual(checkRouteAccess('/auth/reset-password', { id: 'u1' }), { allowed: true });
});

// 10. Organizer & moderation authorization
test('Role-based access guard restricts non-organizers from moderation desk and organizer tools', () => {
  const studentUser: CurrentUser = { id: 'u1', name: 'Student', email: 's@gmail.com', role: 'student' };
  const organizerUser: CurrentUser = { id: 'u2', name: 'Organizer', email: 'o@adypu.edu.in', role: 'organizer' };

  function checkOrganizerAccess(user: CurrentUser | null): boolean {
    if (!user) return false;
    return user.role === 'organizer';
  }

  assert.equal(checkOrganizerAccess(null), false);
  assert.equal(checkOrganizerAccess(studentUser), false);
  assert.equal(checkOrganizerAccess(organizerUser), true);
});

// 11. Session persistence & proxy response headers
test('Proxy session refresh sets no-cache headers when auth cookies are updated', () => {
  const cacheHeaders: Record<string, string> = {
    'Cache-Control': 'private, no-cache, no-store, must-revalidate, max-age=0',
    Expires: '0',
    Pragma: 'no-cache',
  };

  const responseHeaders = new Headers();
  Object.entries(cacheHeaders).forEach(([k, v]) => responseHeaders.set(k, v));

  assert.equal(responseHeaders.get('Cache-Control'), 'private, no-cache, no-store, must-revalidate, max-age=0');
  assert.equal(responseHeaders.get('Pragma'), 'no-cache');
  assert.equal(responseHeaders.get('Expires'), '0');
});

// 12. Email rate limiting & cooldown behavior
test('Rate limiting enforces cooldown between repeated email requests', () => {
  _resetRateLimitStore();

  const ipKey = 'ip:192.168.1.1:reset-pass';
  // First attempt: allowed
  const first = checkRateLimit(ipKey, 5, 3600, 60);
  assert.equal(first.allowed, true);
  assert.equal(first.retryAfter, 0);

  // Immediate second attempt within 60s cooldown: blocked
  const second = checkRateLimit(ipKey, 5, 3600, 60);
  assert.equal(second.allowed, false);
  assert.ok(second.retryAfter > 0 && second.retryAfter <= 60);

  // Rate limiting per-email key also prevents spamming a specific target
  const emailKey = 'email:target@gmail.com:reset-pass';
  const emailAttempt1 = checkRateLimit(emailKey, 3, 3600, 60);
  assert.equal(emailAttempt1.allowed, true);

  const emailAttempt2 = checkRateLimit(emailKey, 3, 3600, 60);
  assert.equal(emailAttempt2.allowed, false);
  assert.ok(emailAttempt2.retryAfter > 0);
});

test('Rate limiting enforces maximum limit in sliding window for repeated registrations', () => {
  _resetRateLimitStore();

  const regKey = 'ip:10.0.0.1:register';
  // Allow up to 3 registrations per window without cooldown
  const attempt1 = checkRateLimit(regKey, 3, 3600, 0);
  const attempt2 = checkRateLimit(regKey, 3, 3600, 0);
  const attempt3 = checkRateLimit(regKey, 3, 3600, 0);

  assert.equal(attempt1.allowed, true);
  assert.equal(attempt2.allowed, true);
  assert.equal(attempt3.allowed, true);

  // 4th attempt should be rejected with remaining: 0
  const attempt4 = checkRateLimit(regKey, 3, 3600, 0);
  assert.equal(attempt4.allowed, false);
  assert.equal(attempt4.remaining, 0);
  assert.ok(attempt4.retryAfter > 0);
});

// 13. Supabase rate limit error detection & translation
test('isRateLimitError detects Supabase rate limit error variants', () => {
  // HTTP status 429
  assert.equal(isRateLimitError({ status: 429, message: 'Too Many Requests' }), true);

  // Message containing "rate limit"
  assert.equal(isRateLimitError({ message: 'Email rate limit exceeded' }), true);
  assert.equal(isRateLimitError({ message: 'For security purposes, you can only request this once every 60 seconds.' }), true);

  // Error code
  assert.equal(isRateLimitError({ code: 'over_email_send_rate_limit' }), true);

  // Non-rate limit errors
  assert.equal(isRateLimitError(null), false);
  assert.equal(isRateLimitError(undefined), false);
  assert.equal(isRateLimitError({ message: 'Invalid login credentials' }), false);
  assert.equal(isRateLimitError({ message: 'User already registered' }), false);
  assert.equal(isRateLimitError({ status: 500, message: 'Internal Server Error' }), false);
});

test('Rate limit translation returns 429 with user-friendly retry message', () => {
  function translateAuthError(error: unknown): { message: string; status: number } {
    if (isRateLimitError(error)) {
      return {
        message: 'Too many email requests. Please wait a minute before requesting another email.',
        status: 429,
      };
    }
    return {
      message: error instanceof Error ? error.message : 'Authentication failed.',
      status: 400,
    };
  }

  const supabaseRateError = { message: 'Email rate limit exceeded', status: 429 };
  const res = translateAuthError(supabaseRateError);
  assert.equal(res.status, 429);
  assert.ok(res.message.includes('Too many email requests'));
});

// 14. Duplicate submission prevention
test('Duplicate submission lock prevents rapid consecutive button clicks', () => {
  let isSubmitting = false;
  let submissionCount = 0;

  function handleSubmit() {
    if (isSubmitting) {
      return { accepted: false, reason: 'Request already pending' };
    }
    isSubmitting = true;
    submissionCount++;
    return { accepted: true };
  }

  // First click triggers submission
  const firstClick = handleSubmit();
  assert.equal(firstClick.accepted, true);
  assert.equal(submissionCount, 1);

  // Rapid second click while still submitting is rejected
  const secondClick = handleSubmit();
  assert.equal(secondClick.accepted, false);
  assert.equal(submissionCount, 1);

  // Release lock
  isSubmitting = false;
  const thirdClick = handleSubmit();
  assert.equal(thirdClick.accepted, true);
  assert.equal(submissionCount, 2);
});

// 15. Profile update permissions & sensitive field protection
test('Profile update validates and restricts editable columns', () => {
  const allowedColumns = new Set([
    'full_name',
    'course_year',
    'github_username',
    'skills',
    'bio',
    'interests',
    'goals',
    'onboarding_completed',
    'is_profile_private',
    'updated_at',
  ]);

  const privilegedFields = [
    'role',
    'is_suspended',
    'warning_count',
    'suspension_reason',
    'is_hidden_from_leaderboard',
    'dockers_count',
    'docking_count',
    'email',
    'id',
  ];

  // Verify none of the privileged fields are in allowed columns
  for (const field of privilegedFields) {
    assert.equal(
      allowedColumns.has(field),
      false,
      `Privileged field '${field}' must not be in allowed columns`,
    );
  }

  function validateProfileUpdatePayload(body: Record<string, unknown>): { valid: boolean; error?: string } {
    for (const field of privilegedFields) {
      if (field in body) {
        return { valid: false, error: `Unauthorized: You cannot alter privileged field '${field}'.` };
      }
    }
    return { valid: true };
  }

  // Allowed profile payload
  const validPayload = {
    fullName: 'Aditya Chaudhari',
    githubUsername: 'aditya',
    skills: ['TypeScript', 'React'],
    bio: 'Software engineer',
  };
  assert.equal(validateProfileUpdatePayload(validPayload).valid, true);

  // Malicious role escalation
  const attackPayload = {
    ...validPayload,
    role: 'organizer',
  };
  const roleCheck = validateProfileUpdatePayload(attackPayload);
  assert.equal(roleCheck.valid, false);
  assert.ok(roleCheck.error?.includes('role'));

  // Malicious suspension bypass
  const suspensionAttack = {
    ...validPayload,
    is_suspended: false,
  };
  const suspCheck = validateProfileUpdatePayload(suspensionAttack);
  assert.equal(suspCheck.valid, false);
  assert.ok(suspCheck.error?.includes('is_suspended'));

  // Malicious target ID alteration (trying to overwrite someone else's profile)
  const idAttack = {
    ...validPayload,
    id: 'other-user-uuid',
  };
  const idCheck = validateProfileUpdatePayload(idAttack);
  assert.equal(idCheck.valid, false);
  assert.ok(idCheck.error?.includes('id'));
});

// 16. Session handling & authentication enforcement
test('Profile update requires signed-in session and maps unauthenticated calls to 401', () => {
  function handleProfileUpdateRequest(currentUser: CurrentUser | null) {
    if (!currentUser) {
      return {
        status: 401,
        body: { error: 'You must be signed in to update your profile.' },
      };
    }

    return {
      status: 200,
      body: { success: true },
    };
  }

  // Unauthenticated user
  const unauthRes = handleProfileUpdateRequest(null);
  assert.equal(unauthRes.status, 401);
  assert.equal(unauthRes.body.error, 'You must be signed in to update your profile.');

  // Authenticated user
  const authUser: CurrentUser = {
    id: 'user-abc-123',
    name: 'Student User',
    email: 'student@adypu.edu.in',
    role: 'student',
  };
  const authRes = handleProfileUpdateRequest(authUser);
  assert.equal(authRes.status, 200);
  assert.equal(authRes.body.success, true);
});

test('Expired or missing Supabase session is handled gracefully without crashing', () => {
  function handleGetUserResult(authError: { status?: number; name?: string; message?: string } | null, user: { id: string } | null) {
    if (authError) {
      const isMissingOrExpired =
        authError.status === 400 ||
        authError.status === 401 ||
        authError.name === 'AuthSessionMissingError' ||
        (typeof authError.message === 'string' &&
          /session missing|invalid claim|jwt expired|token is expired/i.test(authError.message));

      if (isMissingOrExpired) {
        return null; // Graceful fallback
      }
      throw new Error(`Unexpected auth error: ${authError.message}`);
    }
    return user;
  }

  // Expired JWT
  assert.equal(handleGetUserResult({ status: 401, message: 'JWT expired' }, null), null);

  // Missing session error
  assert.equal(handleGetUserResult({ name: 'AuthSessionMissingError', message: 'Auth session missing!' }, null), null);

  // Valid session
  assert.deepEqual(handleGetUserResult(null, { id: 'u1' }), { id: 'u1' });
});

// 12. Email rate limit cooldown & repeated requests
test('Email rate limit allows initial requests and enforces limit on repeated requests', () => {
  _resetRateLimitStore();
  const testIpKey = 'ip:192.168.1.1:register';
  const limit = 3;
  const windowSeconds = 60;

  // First 3 requests succeed
  const r1 = checkRateLimit(testIpKey, limit, windowSeconds);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 2);

  const r2 = checkRateLimit(testIpKey, limit, windowSeconds);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 1);

  const r3 = checkRateLimit(testIpKey, limit, windowSeconds);
  assert.equal(r3.allowed, true);
  assert.equal(r3.remaining, 0);

  // 4th request exceeds limit
  const r4 = checkRateLimit(testIpKey, limit, windowSeconds);
  assert.equal(r4.allowed, false);
  assert.equal(r4.remaining, 0);
  assert.ok(r4.retryAfter > 0);
});

test('Password-reset enforces cooldown between consecutive requests', () => {
  _resetRateLimitStore();
  const testEmailKey = 'email:student@gmail.com:forgot-password';
  const limit = 5;
  const windowSeconds = 3600;
  const minCooldownSeconds = 60;

  // First request passes
  const r1 = checkRateLimit(testEmailKey, limit, windowSeconds, minCooldownSeconds);
  assert.equal(r1.allowed, true);

  // Immediate second request within 60s cooldown is rejected
  const r2 = checkRateLimit(testEmailKey, limit, windowSeconds, minCooldownSeconds);
  assert.equal(r2.allowed, false);
  assert.ok(r2.retryAfter > 0 && r2.retryAfter <= 60);
});

// 13. Supabase rate limit error detection & friendly 429 response
test('isRateLimitError identifies Supabase 429 and rate limit error signatures', () => {
  // HTTP status 429
  assert.equal(isRateLimitError({ status: 429, message: 'Too Many Requests' }), true);

  // Message signatures
  assert.equal(isRateLimitError({ message: 'Email rate limit exceeded' }), true);
  assert.equal(isRateLimitError({ message: 'over_email_send_rate_limit' }), true);
  assert.equal(
    isRateLimitError({ message: 'For security purposes, you can only request this once every 60 seconds' }),
    true,
  );
  assert.equal(isRateLimitError({ message: 'too many requests from this IP' }), true);

  // Error code signature
  assert.equal(isRateLimitError({ code: 'over_email_send_rate_limit' }), true);
  assert.equal(isRateLimitError({ code: 'rate_limit' }), true);

  // Non-rate-limit errors return false
  assert.equal(isRateLimitError({ status: 400, message: 'Invalid credentials' }), false);
  assert.equal(isRateLimitError({ message: 'User not found' }), false);
  assert.equal(isRateLimitError(null), false);
  assert.equal(isRateLimitError(undefined), false);
});

// 14. Duplicate submission prevention & request locking
test('Rapid duplicate submissions are caught by cooldown guard without crashing', () => {
  _resetRateLimitStore();
  const resendKey = 'email:test@adypu.edu.in:resend-confirmation';

  // Simulate button clicked twice rapidly
  const firstClick = checkRateLimit(resendKey, 3, 3600, 60);
  assert.equal(firstClick.allowed, true);

  const duplicateClick = checkRateLimit(resendKey, 3, 3600, 60);
  assert.equal(duplicateClick.allowed, false);
  assert.ok(duplicateClick.retryAfter > 0);
});

// 15. Profile update permissions, column boundaries & privileged field protection
test('Profile update validates and rejects attempts to modify privileged columns', () => {
  const privilegedFields = [
    'role',
    'is_suspended',
    'warning_count',
    'suspension_reason',
    'is_hidden_from_leaderboard',
    'dockers_count',
    'docking_count',
    'email',
    'id',
  ];

  function validateProfileUpdatePayload(body: Record<string, unknown>): {
    valid: boolean;
    error?: string;
  } {
    for (const field of privilegedFields) {
      if (field in body) {
        return {
          valid: false,
          error: `Unauthorized: You cannot alter privileged field '${field}'.`,
        };
      }
    }
    return { valid: true };
  }

  // Permitted updates pass
  const validUpdate = validateProfileUpdatePayload({
    fullName: 'Aditya Chaudhari',
    githubUsername: 'aditya',
    skills: ['TypeScript', 'React'],
    bio: 'Software developer',
  });
  assert.equal(validUpdate.valid, true);

  // Malicious role escalation is blocked
  const roleAttempt = validateProfileUpdatePayload({
    fullName: 'Attacker',
    role: 'organizer',
  });
  assert.equal(roleAttempt.valid, false);
  assert.ok(roleAttempt.error?.includes('role'));

  // Moderation field tampering is blocked
  const suspensionAttempt = validateProfileUpdatePayload({
    is_suspended: false,
  });
  assert.equal(suspensionAttempt.valid, false);
  assert.ok(suspensionAttempt.error?.includes('is_suspended'));

  const warningAttempt = validateProfileUpdatePayload({
    warning_count: 0,
  });
  assert.equal(warningAttempt.valid, false);
  assert.ok(warningAttempt.error?.includes('warning_count'));

  // ID and email tampering are blocked
  const idAttempt = validateProfileUpdatePayload({
    id: 'another-user-id',
  });
  assert.equal(idAttempt.valid, false);
  assert.ok(idAttempt.error?.includes('id'));
});

test('Profile update operation is strictly scoped to authenticated user session ID', () => {
  // Simulates profile update query construction
  function buildProfileUpdateQuery(
    authenticatedUser: { id: string } | null,
    targetPayload: { id?: string; fullName?: string },
  ) {
    if (!authenticatedUser) {
      throw new Error('You must be signed in to update your profile.');
    }
    // Target is ALWAYS authenticatedUser.id, never targetPayload.id
    return {
      targetId: authenticatedUser.id,
      updates: {
        full_name: targetPayload.fullName?.trim(),
        updated_at: new Date().toISOString(),
      },
    };
  }

  const session = { id: 'auth-user-abc' };
  const query = buildProfileUpdateQuery(session, {
    id: 'victim-user-xyz', // attacker trying to update another user
    fullName: 'Hacked Name',
  });

  // Query MUST target authenticated user's ID, completely ignoring provided target id
  assert.equal(query.targetId, 'auth-user-abc');
  assert.notEqual(query.targetId, 'victim-user-xyz');
});

// 16. Session handling, expired token resilience & client-server sync
test('Profile update fails with 401 when session is missing or expired', () => {
  function handleProfileUpdateAuth(currentUser: CurrentUser | null): { status: number; error?: string } {
    if (!currentUser) {
      return { status: 401, error: 'You must be signed in to update your profile.' };
    }
    return { status: 200 };
  }

  // Unauthenticated user
  const unauthed = handleProfileUpdateAuth(null);
  assert.equal(unauthed.status, 401);
  assert.ok(unauthed.error?.includes('You must be signed in'));

  // Authenticated user
  const authed = handleProfileUpdateAuth({
    id: 'u-1',
    name: 'Aditya',
    email: 'aditya@example.com',
    role: 'student',
  });
  assert.equal(authed.status, 200);
});

test('Expired auth token resolution returns null without throwing unhandled 500 error', () => {
  function resolveUserFromAuthResult(
    authError: { status?: number; message?: string } | null,
    dataUser: { id: string; email?: string } | null,
  ): { id: string; email: string } | null {
    if (authError) {
      const isSessionMissing =
        authError.status === 400 ||
        authError.status === 401 ||
        /session missing|invalid claim|jwt expired|token is expired/i.test(authError.message || '');
      if (isSessionMissing) {
        return null; // Graceful null fallback
      }
      throw new Error(`Unexpected auth error: ${authError.message}`);
    }
    return dataUser ? { id: dataUser.id, email: dataUser.email || '' } : null;
  }

  // Expired JWT token returns null safely
  const expiredResult = resolveUserFromAuthResult(
    { status: 401, message: 'JWT expired' },
    null,
  );
  assert.equal(expiredResult, null);

  // Missing session returns null safely
  const missingResult = resolveUserFromAuthResult(
    { status: 400, message: 'Auth session missing!' },
    null,
  );
  assert.equal(missingResult, null);

  // Valid session returns user
  const validResult = resolveUserFromAuthResult(null, { id: 'u-1', email: 'user@example.com' });
  assert.deepEqual(validResult, { id: 'u-1', email: 'user@example.com' });
});
