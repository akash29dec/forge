-- Courses rebuilt as a dance academy course builder: categories, pricing plans, course settings,
-- who can see a course, chapters with PDFs, links, quizzes and live classes, fuller coupons,
-- quiz results, view limits and certificates.
-- Only adds columns and tables, so the version that is already live keeps working.
SET search_path TO forge, extensions, public;

ALTER TABLE courses
    -- [{"category": "Kathak", "subcategory": "Footwork" or null}]
    ADD COLUMN IF NOT EXISTS categories jsonb NOT NULL DEFAULT '[]',
    -- single, multiple, lifetime or expiry. NULL: a course saved before this change (price_minor and access_days say it).
    ADD COLUMN IF NOT EXISTS price_mode character varying(10) CONSTRAINT "CK_courses_price_mode" CHECK (price_mode IN ('single', 'multiple', 'lifetime', 'expiry')),
    -- [{"id", "count", "unit": day|month|year, "priceMinor", "discountMinor"}]
    ADD COLUMN IF NOT EXISTS plans jsonb NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS expires_on date,
    -- The advanced settings: tax, charges, shipping, downloads, PDFs, restrictions, certificate.
    ADD COLUMN IF NOT EXISTS options jsonb NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS featured boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS is_new boolean NOT NULL DEFAULT false,
    -- public: every student. selected: only those in audience. private: only students given it.
    ADD COLUMN IF NOT EXISTS visibility character varying(10) NOT NULL DEFAULT 'public'
        CONSTRAINT "CK_courses_visibility" CHECK (visibility IN ('public', 'selected', 'private')),
    -- {"batches": [batch ids], "members": [student ids]}
    ADD COLUMN IF NOT EXISTS audience jsonb NOT NULL DEFAULT '{}',
    -- Instructor ids shown on the course.
    ADD COLUMN IF NOT EXISTS faculty jsonb NOT NULL DEFAULT '[]';

-- What staff have typed once, offered again. An empty subcategory is the category itself.
CREATE TABLE IF NOT EXISTS course_categories (
    branch_id text NOT NULL,
    category character varying(60) NOT NULL,
    subcategory character varying(60) NOT NULL DEFAULT '',
    CONSTRAINT "PK_course_categories" PRIMARY KEY (branch_id, category, subcategory),
    CONSTRAINT "FK_course_categories_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

-- PDFs, zip files and pictures are cut and encrypted like videos, and kept in the same table.
ALTER TABLE course_videos
    ADD COLUMN IF NOT EXISTS kind character varying(8) NOT NULL DEFAULT 'video' CONSTRAINT "CK_course_videos_kind" CHECK (kind IN ('video', 'file'));

-- A subchapter's other content: notes, links, PDFs, zip files, quizzes, tests, live classes.
ALTER TABLE course_lessons
    ADD COLUMN IF NOT EXISTS items jsonb NOT NULL DEFAULT '[]';

ALTER TABLE course_coupons
    ADD COLUMN IF NOT EXISTS name character varying(80),
    -- Shown to students as an offer. Coupons made before this were never shown.
    ADD COLUMN IF NOT EXISTS visible boolean NOT NULL DEFAULT false,
    -- all, or specific (the courses in course_ids; course_id is how older coupons named one).
    ADD COLUMN IF NOT EXISTS scope character varying(8) NOT NULL DEFAULT 'all' CONSTRAINT "CK_course_coupons_scope" CHECK (scope IN ('all', 'specific')),
    ADD COLUMN IF NOT EXISTS course_ids jsonb NOT NULL DEFAULT '[]',
    -- Empty: every student.
    ADD COLUMN IF NOT EXISTS batch_ids jsonb NOT NULL DEFAULT '[]',
    -- Prices below this cannot use the coupon.
    ADD COLUMN IF NOT EXISTS min_price_minor bigint NOT NULL DEFAULT 0 CONSTRAINT "CK_course_coupons_min_price" CHECK (min_price_minor >= 0),
    ADD COLUMN IF NOT EXISTS per_student integer NOT NULL DEFAULT 1 CONSTRAINT "CK_course_coupons_per_student" CHECK (per_student > 0);

-- What was sold: list_minor is the plan's price, base_minor what is left after the coupon,
-- and amount_minor (what is paid) adds tax and the handling charge.
ALTER TABLE course_orders
    ADD COLUMN IF NOT EXISTS plan_id character varying(40),
    -- {"count", "unit"}, {"until": "YYYY-MM-DD"} or {} for good. NULL: an older order.
    ADD COLUMN IF NOT EXISTS validity jsonb,
    ADD COLUMN IF NOT EXISTS base_minor bigint,
    ADD COLUMN IF NOT EXISTS tax_minor bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tax_percent numeric(5,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS fee_minor bigint NOT NULL DEFAULT 0,
    -- Where to send the printed material, when the course has some.
    ADD COLUMN IF NOT EXISTS address jsonb,
    ADD COLUMN IF NOT EXISTS shipped_at timestamp with time zone;
-- With tax or a handling charge the student pays more than the price.
ALTER TABLE course_orders DROP CONSTRAINT IF EXISTS "CK_course_orders_amount";
ALTER TABLE course_orders ADD CONSTRAINT "CK_course_orders_amount" CHECK (amount_minor >= 0 AND list_minor >= 0);

CREATE TABLE IF NOT EXISTS course_attempts (
    id text NOT NULL,
    branch_id text NOT NULL,
    course_id text NOT NULL,
    lesson_id text NOT NULL,
    item_id character varying(40) NOT NULL,
    member_id text NOT NULL,
    started_at timestamp with time zone NOT NULL DEFAULT now(),
    submitted_at timestamp with time zone,
    score integer,
    total integer,
    passed boolean,
    CONSTRAINT "PK_course_attempts" PRIMARY KEY (id),
    CONSTRAINT "FK_course_attempts_course_lessons_lesson_id" FOREIGN KEY (lesson_id) REFERENCES course_lessons (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_attempts_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_course_attempts_lesson" ON course_attempts (lesson_id, member_id, item_id);
CREATE INDEX IF NOT EXISTS "IX_course_attempts_course" ON course_attempts (course_id);
CREATE INDEX IF NOT EXISTS "IX_course_attempts_member" ON course_attempts (member_id);

-- Counted only for courses with view limits.
CREATE TABLE IF NOT EXISTS course_views (
    lesson_id text NOT NULL,
    member_id text NOT NULL,
    branch_id text NOT NULL,
    views integer NOT NULL DEFAULT 0,
    seconds integer NOT NULL DEFAULT 0,
    CONSTRAINT "PK_course_views" PRIMARY KEY (lesson_id, member_id),
    CONSTRAINT "FK_course_views_course_lessons_lesson_id" FOREIGN KEY (lesson_id) REFERENCES course_lessons (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_views_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_course_views_member" ON course_views (member_id);

CREATE TABLE IF NOT EXISTS course_certificates (
    id text NOT NULL,
    branch_id text NOT NULL,
    course_id text NOT NULL,
    member_id text NOT NULL,
    issued_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_course_certificates" PRIMARY KEY (id),
    CONSTRAINT "FK_course_certificates_courses_course_id" FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE,
    CONSTRAINT "FK_course_certificates_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_course_certificates_one" ON course_certificates (course_id, member_id);
CREATE INDEX IF NOT EXISTS "IX_course_certificates_member" ON course_certificates (member_id);

REVOKE ALL ON course_categories, course_attempts, course_views, course_certificates FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON course_categories, course_attempts, course_views, course_certificates TO forge_runtime;

RESET search_path;
