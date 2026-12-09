import { useCallback, useEffect, useState } from 'react';
import type { Course } from '@audioworld/shared';
import { getAuthor, getCourses } from '../api';

interface CoursePickerProps {
  onPick: (course: Course) => void;
  /** Shown above the list, e.g. when a short address didn't match any walk. */
  notice?: string;
  /** Show only this author's walks (their page at `/<username>`). */
  author?: string;
  onAllWalks?: () => void;
}

export function CoursePicker({ onPick, notice, author, onAllWalks }: CoursePickerProps) {
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setCourses(author ? (await getAuthor(author)).courses : await getCourses());
    } catch {
      setFailed(true);
    }
  }, [author]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="screen screen--picker">
      {author ? (
        <div className="brand">
          <button type="button" className="gate-back picker__back" onClick={onAllWalks}>
            &#8592; All walks
          </button>
          <h1>{author}</h1>
          <p>Sound walks by {author} on AudioWorld.</p>
        </div>
      ) : (
        <div className="brand">
          <h1>AudioWorld</h1>
          <p>Walk into a soundscape and hear where every source is.</p>
        </div>
      )}

      {notice && <div className="notice notice--error">{notice}</div>}

      {failed && (
        <div className="notice notice--error">
          <p>Couldn’t load the walks — check your connection.</p>
          <button type="button" className="btn-test" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {!courses && !failed && <div className="notice">Loading walks…</div>}
      {courses && courses.length === 0 && !failed && (
        <div className="notice">{author ? `${author} has no published walks yet.` : 'No walks published yet.'}</div>
      )}

      <ul className="course-list">
        {courses?.map((course) => (
          <li key={course.id}>
            <button className="course-card" onClick={() => onPick(course)}>
              <span className="course-card__name">{course.name}</span>
              {course.description && (
                <span className="course-card__desc">{course.description}</span>
              )}
              {!author && course.ownerUsername && <span className="course-card__by">by {course.ownerUsername}</span>}
            </button>
          </li>
        ))}
      </ul>

      <p className="picker__footer">
        <a href="/terms">Terms of use</a>
      </p>
    </div>
  );
}
