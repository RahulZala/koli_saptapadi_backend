BEGIN;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS image_url TEXT;

CREATE TABLE IF NOT EXISTS public.birthday_notifications (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  birthday_date DATE NOT NULL,
  image_path TEXT,
  image_url TEXT,
  notification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (notification_status IN ('pending', 'processing', 'sent', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  error_message TEXT,
  notification_id INTEGER REFERENCES public.notifications(id) ON DELETE SET NULL,
  fcm_message_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  CONSTRAINT birthday_notifications_user_date_unique UNIQUE (user_id, birthday_date)
);

CREATE INDEX IF NOT EXISTS birthday_notifications_status_updated_idx
  ON public.birthday_notifications (notification_status, updated_at);

CREATE INDEX IF NOT EXISTS users_active_birthday_lookup_idx
  ON public.users ((EXTRACT(MONTH FROM dob)::int), (EXTRACT(DAY FROM dob)::int), id)
  WHERE is_active = TRUE AND dob IS NOT NULL;

COMMIT;
