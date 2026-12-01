-- Vidéo propre à un exercice dans un programme (remplace la vidéo habituelle de l'exercice)
alter table public.program_exercises add column if not exists video_url text check (video_url is null or char_length(video_url) <= 600);
notify pgrst, 'reload schema';
