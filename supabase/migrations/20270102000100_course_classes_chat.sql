-- Live classes that belong to a course, and one offer name per coupon.
-- The version that is already live keeps working.
SET search_path TO forge, extensions, public;

-- A live class planned inside a course has the target 'course:<id>', so everyone who has
-- the course is invited and reminded, also those who buy it later.
CREATE OR REPLACE FUNCTION forge.targets_reach(p_targets text[], p_member_id text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $fn$
  SELECT 'all' = ANY (p_targets) OR ('student:' || p_member_id) = ANY (p_targets) OR EXISTS (
    SELECT 1 FROM forge.batch_members bm JOIN forge.batches b ON b.id = bm.batch_id
    WHERE bm.member_id = p_member_id AND bm.left_on IS NULL AND b.status <> 'archived'
      AND (('batch:' || b.id) = ANY (p_targets) OR ('style:' || b.style_id) = ANY (p_targets))
  ) OR EXISTS (
    SELECT 1 FROM forge.course_access x
    WHERE x.member_id = p_member_id AND (x.ends_at IS NULL OR x.ends_at > now()) AND ('course:' || x.course_id) = ANY (p_targets)
  );
$fn$;

-- Coupons that share an offer name get a number, then the name becomes unique in a branch.
UPDATE course_coupons k SET name = left(k.name, 74) || ' (' || d.n || ')'
  FROM (SELECT id, row_number() OVER (PARTITION BY branch_id, lower(name) ORDER BY created_at, id) AS n FROM course_coupons WHERE name IS NOT NULL) d
  WHERE d.id = k.id AND d.n > 1;
CREATE UNIQUE INDEX IF NOT EXISTS "IX_course_coupons_name" ON course_coupons (branch_id, lower(name));

RESET search_path;
