import { NextResponse } from 'next/server';
import { updateUserProfile } from '@/lib/db/dashboard';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { fullName, githubUsername, skills, bio } = body;

    // Reject if any attempt to alter privileged or administrative fields
    const privilegedFields = ['role', 'is_suspended', 'warning_count', 'suspension_reason', 'is_hidden_from_leaderboard', 'dockers_count', 'docking_count', 'email', 'id'];
    for (const field of privilegedFields) {
      if (field in body) {
        return NextResponse.json(
          { error: `Unauthorized: You cannot alter privileged field '${field}'.` },
          { status: 403 },
        );
      }
    }

    await updateUserProfile({
      fullName,
      githubUsername,
      skills,
      bio,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update profile.';
    const isAuthError = message.includes('You must be signed in') || message.includes('Unauthorized') || message.includes('verify the signed-in user');
    return NextResponse.json({ error: message }, { status: isAuthError ? 401 : 400 });
  }
}
