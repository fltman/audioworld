import type { CourseReport, ReportReason } from '@audioworld/shared';
import { coursePath } from '@audioworld/shared';
import { pool } from '../db/pool';

export const REPORT_REASONS: ReportReason[] = ['copyright', 'offensive', 'dangerous', 'privacy', 'other'];

export async function createReport(
  courseId: string,
  r: { reason: ReportReason; details: string | null; contact: string | null }
): Promise<void> {
  await pool.query('INSERT INTO reports (course_id, reason, details, contact) VALUES ($1, $2, $3, $4)', [
    courseId,
    r.reason,
    r.details,
    r.contact,
  ]);
}

/** Reports for the admin list: open ones first, then the latest resolved. */
export async function listReports(): Promise<CourseReport[]> {
  const { rows } = await pool.query<{
    id: string;
    course_id: string | null;
    name: string | null;
    slug: string | null;
    legacy_slug: string | null;
    published: boolean | null;
    username: string | null;
    reason: ReportReason;
    details: string | null;
    contact: string | null;
    created_at: Date;
    resolved_at: Date | null;
  }>(
    `SELECT r.id, r.course_id, c.name, c.slug, c.legacy_slug, (c.published IS NOT NULL) AS published,
            u.username, r.reason, r.details, r.contact, r.created_at, r.resolved_at
     FROM reports r
     LEFT JOIN courses c ON c.id = r.course_id
     LEFT JOIN users u ON u.id = c.owner_id
     ORDER BY (r.resolved_at IS NULL) DESC, r.created_at DESC
     LIMIT 200`
  );
  return rows.map((r) => ({
    id: r.id,
    courseId: r.course_id,
    courseName: r.name,
    coursePath: coursePath({ slug: r.slug ?? undefined, ownerUsername: r.username, legacySlug: r.legacy_slug }),
    coursePublished: !!r.published,
    ownerUsername: r.username,
    reason: r.reason,
    details: r.details,
    contact: r.contact,
    createdAt: r.created_at.toISOString(),
    resolvedAt: r.resolved_at?.toISOString() ?? null,
  }));
}

export async function resolveReport(id: string, by: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    'UPDATE reports SET resolved_at = COALESCE(resolved_at, now()), resolved_by = $2 WHERE id = $1',
    [id, by]
  );
  return (rowCount ?? 0) > 0;
}

/** Admin email addresses, for report alerts. */
export async function adminEmails(): Promise<string[]> {
  const { rows } = await pool.query<{ email: string }>(
    "SELECT email FROM users WHERE role = 'admin' AND disabled_at IS NULL"
  );
  return rows.map((r) => r.email);
}
