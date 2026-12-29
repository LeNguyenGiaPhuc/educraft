-- Abort if existing names conflict, so an administrator can resolve them explicitly.
CREATE UNIQUE INDEX profiles_username_case_insensitive_unique
  ON public.profiles (lower(username));
